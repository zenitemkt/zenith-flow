import { readPaymentDay } from "@/lib/client-signup";
import { syncClientDriveAccess } from "@/lib/client-drive";
import { agencyHasDriveUser, withAgencyDrive } from "@/lib/drive-auth";
import { NextResponse } from "next/server";
import { ShareError } from "@/lib/finance-shares";
import { readClientShares, replaceClientShares } from "@/lib/finance-partners";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { canManageTeam, isClientRole } from "@/lib/rbac";
import { readDriveUrl, readSocialLinks, resolveSegmentId } from "@/lib/clients-server";
import { prisma } from "@zenite-mkt/db";
import { canSeeClient } from "@/lib/client-access";

function optionalString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

interface RouteParams {
  params: { id: string };
}

export async function PATCH(request: Request, { params }: RouteParams) {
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

  const client = await prisma.client.findUnique({ where: { id: params.id } });
  if (!client || client.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, client.id))) {
    return NextResponse.json({ error: "Cliente não encontrado." }, { status: 404 });
  }

  const body = await request.json().catch(() => null);
  const name = optionalString(body?.name);
  if (!name) {
    return NextResponse.json({ error: "Informe o nome do cliente." }, { status: 400 });
  }

  const driveUrl = readDriveUrl(body?.driveUrl);
  if (driveUrl === false) {
    return NextResponse.json({ error: "Link da pasta do Drive inválido. Cole o link completo, começando com https://" }, { status: 400 });
  }

  const segmentId = await resolveSegmentId(membership.agencyId, body?.segmentName);

  // Divisão padrão entre os sócios: só mexe se o campo veio no corpo.
  let partnerShares;
  try {
    partnerShares = await readClientShares(prisma, membership.agencyId, body?.partnerShares);
  } catch (error) {
    if (error instanceof ShareError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  if (partnerShares) await replaceClientShares(prisma, client.id, partnerShares);

  await prisma.client.update({
    where: { id: client.id },
    data: {
      name,
      document: optionalString(body?.document),
      email: optionalString(body?.email),
      phone: optionalString(body?.phone),
      whatsapp: optionalString(body?.whatsapp),
      ...(body && "paymentDay" in body ? { preferredPaymentDay: readPaymentDay(body.paymentDay) } : {}),
      segmentId,
      socialLinks: readSocialLinks(body?.socialLinks),
      ...(driveUrl !== undefined ? { driveUrl } : {}),
    },
  });

  await prisma.auditLog.create({
    data: {
      agencyId: membership.agencyId,
      actorUserId: session.user.id,
      actorType: "user",
      action: "client.updated",
      resourceType: "client",
      resourceId: client.id,
    },
  });

  // Pasta do cliente no Drive: cria se faltar e dá acesso de editor aos e-mails do cliente.
  if (await agencyHasDriveUser(membership.agencyId).catch(() => false)) {
    await withAgencyDrive(membership.agencyId, () => syncClientDriveAccess(membership.agencyId, client.id)).catch((error) => console.error("client_drive_sync_failed", error));
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(_request: Request, { params }: RouteParams) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const membership = await getCurrentMembership(session.user.id);
  if (!membership) return NextResponse.json({ error: "Você não pertence a uma agência." }, { status: 403 });
  if (!canManageTeam(membership.role)) return NextResponse.json({ error: "Apenas administradores podem excluir clientes." }, { status: 403 });
  const client = await prisma.client.findUnique({ where: { id: params.id }, select: { id: true, agencyId: true, name: true, workspaceId: true } });
  if (!client || client.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, client.id))) return NextResponse.json({ error: "Cliente não encontrado." }, { status: 404 });

  await prisma.$transaction(async (tx) => {
    await tx.client.delete({ where: { id: client.id } });
    if (client.workspaceId) await tx.workspace.deleteMany({ where: { id: client.workspaceId, agencyId: membership.agencyId, kind: "CLIENT" } });
    await tx.auditLog.create({ data: { agencyId: membership.agencyId, actorUserId: session.user.id, actorType: "user", action: "client.deleted", resourceType: "client", resourceId: client.id, metadata: { name: client.name, portalWorkspaceRemoved: Boolean(client.workspaceId) } } });
  });
  return NextResponse.json({ ok: true });
}
