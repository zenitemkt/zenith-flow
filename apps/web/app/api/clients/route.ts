import { NextResponse } from "next/server";
import { ShareError } from "@/lib/finance-shares";
import { readClientShares, replaceClientShares } from "@/lib/finance-partners";
import { auth } from "@/lib/auth";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { canManageTeam, isClientRole } from "@/lib/rbac";
import { readPaymentDay } from "@/lib/client-signup";
import { readDriveUrl, readSocialLinks, resolveSegmentId } from "@/lib/clients-server";
import { prisma, type MembershipRole } from "@zenite-mkt/db";
import { syncClientDriveAccess } from "@/lib/client-drive";
import { agencyHasDriveUser, withAgencyDrive } from "@/lib/drive-auth";

const PORTAL_ROLES: MembershipRole[] = ["CLIENT_ADMIN", "CLIENT_VIEWER"];

function optionalString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export async function POST(request: Request) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }
  const membership = await getCurrentMembership(session.user.id);
  if (!membership) {
    return NextResponse.json({ error: "Você não pertence a uma agência." }, { status: 403 });
  }
  if (isClientRole(membership.role)) {
    return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const name = optionalString(body?.name);
  if (!name) {
    return NextResponse.json({ error: "Informe o nome do cliente." }, { status: 400 });
  }

  const document = optionalString(body?.document);
  const email = optionalString(body?.email);
  const phone = optionalString(body?.phone);
  const whatsapp = optionalString(body?.whatsapp);
  const preferredPaymentDay = readPaymentDay(body?.paymentDay);
  const responsavelNome = optionalString(body?.responsavelNome);
  const responsavelEmail = optionalString(body?.responsavelEmail);
  const responsavelTelefone = optionalString(body?.responsavelTelefone);

  const portalEmail = optionalString(body?.portalEmail)?.toLowerCase() ?? null;
  const portalPassword = typeof body?.portalPassword === "string" ? body.portalPassword : "";
  const portalRole = (body?.portalRole as MembershipRole | undefined) ?? "CLIENT_VIEWER";

  if (portalEmail) {
    if (!portalEmail.includes("@")) {
      return NextResponse.json({ error: "Informe um e-mail de acesso válido." }, { status: 400 });
    }
    if (portalPassword.length < 10) {
      return NextResponse.json(
        { error: "A senha de acesso do cliente precisa ter pelo menos 10 caracteres." },
        { status: 400 },
      );
    }
    if (!PORTAL_ROLES.includes(portalRole)) {
      return NextResponse.json({ error: "Papel de portal inválido." }, { status: 400 });
    }
  }

  // `auth.api.signUpEmail` grava em tabelas próprias (User/Account) fora da
  // transação principal — precisa rodar antes, nunca dentro do `$transaction`.
  let portalUserId: string | null = null;
  if (portalEmail) {
    const existingUser = await prisma.user.findUnique({ where: { email: portalEmail } });
    if (existingUser) {
      portalUserId = existingUser.id;
    } else {
      const signUpResult = await auth.api.signUpEmail({
        body: { name: responsavelNome || name, email: portalEmail, password: portalPassword },
      });
      portalUserId = signUpResult.user.id;
    }
  }

  const driveUrl = readDriveUrl(body?.driveUrl);
  if (driveUrl === false) {
    return NextResponse.json({ error: "Link da pasta do Drive inválido. Cole o link completo, começando com https://" }, { status: 400 });
  }

  const segmentId = await resolveSegmentId(membership.agencyId, body?.segmentName);
  const socialLinks = readSocialLinks(body?.socialLinks);

  // Quem recebe deste cliente (um sócio ou a divisão padrão) — opcional.
  let partnerShares;
  try {
    partnerShares = await readClientShares(prisma, membership.agencyId, body?.partnerShares);
  } catch (error) {
    if (error instanceof ShareError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }

  // Aprovação de autocadastro: só admin, e só cadastro enviado e ainda não analisado.
  const signupId = optionalString(body?.signupId);
  if (signupId) {
    if (!canManageTeam(membership.role)) return NextResponse.json({ error: "Só um admin pode aprovar o autocadastro." }, { status: 403 });
    const signup = await prisma.clientSignup.findFirst({ where: { id: signupId, agencyId: membership.agencyId, status: "submitted" } });
    if (!signup) return NextResponse.json({ error: "Este autocadastro já foi analisado." }, { status: 409 });
  }

  const client = await prisma.$transaction(async (tx) => {
    // Idempotência: reenvio do mesmo cadastro em poucos segundos devolve o cliente já criado.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`client:${membership.agencyId}:${name}`}))`;
    const recentDuplicate = await tx.client.findFirst({
      where: { agencyId: membership.agencyId, name, createdAt: { gte: new Date(Date.now() - 15_000) } },
    });
    if (recentDuplicate) return recentDuplicate;

    const created = await tx.client.create({
      data: { agencyId: membership.agencyId, name, document, email, phone, whatsapp, preferredPaymentDay, segmentId, socialLinks, driveUrl: driveUrl ?? null },
    });
    if (partnerShares && partnerShares.length > 0) await replaceClientShares(tx, created.id, partnerShares);
    if (signupId) {
      await tx.clientSignup.update({ where: { id: signupId }, data: { status: "approved", clientId: created.id, reviewedAt: new Date(), reviewedById: session.user.id } });
    }
    await tx.clientStatusHistory.create({
      data: { clientId: created.id, toStatus: "PROSPECT", actorUserId: session.user.id },
    });
    if (responsavelNome) {
      await tx.clientContact.create({
        data: {
          clientId: created.id,
          name: responsavelNome,
          email: responsavelEmail,
          phone: responsavelTelefone,
          role: "Responsável",
          isPrimary: true,
        },
      });
    }
    await tx.auditLog.create({
      data: {
        agencyId: membership.agencyId,
        actorUserId: session.user.id,
        actorType: "user",
        action: "client.created",
        resourceType: "client",
        resourceId: created.id,
      },
    });

    if (portalEmail && portalUserId) {
      const workspace = await tx.workspace.create({
        data: { agencyId: membership.agencyId, name: created.name, kind: "CLIENT" },
      });
      await tx.client.update({ where: { id: created.id }, data: { workspaceId: workspace.id } });
      await tx.membership.create({
        data: {
          userId: portalUserId,
          email: portalEmail,
          agencyId: membership.agencyId,
          workspaceId: workspace.id,
          role: portalRole,
          status: "ACTIVE",
          invitedByUserId: session.user.id,
        },
      });
      await tx.auditLog.create({
        data: {
          agencyId: membership.agencyId,
          actorUserId: session.user.id,
          actorType: "user",
          action: "portal.created_direct",
          resourceType: "client",
          resourceId: created.id,
          metadata: { email: portalEmail, role: portalRole },
        },
      });
    }

    return created;
  });

  // Pasta do cliente no Drive (com as etapas). Sem Drive conectado, é criada no primeiro envio de arquivo.
  if (await agencyHasDriveUser(membership.agencyId).catch(() => false)) {
    await withAgencyDrive(membership.agencyId, () => syncClientDriveAccess(membership.agencyId, client.id)).catch((error) => console.error("client_drive_create_failed", error));
  }
  return NextResponse.json({ id: client.id }, { status: 201 });
}
