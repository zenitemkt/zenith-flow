import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@zenite-mkt/db";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { encryptSecret } from "@/lib/crypto-secrets";
import { fetchLinkedInOrganizations } from "@/lib/linkedin-social";
import { LINKEDIN_OAUTH_PENDING_COOKIE, decodeLinkedInOAuthPending } from "@/lib/linkedin-oauth-pending";

/** Liga a Organization (Página de empresa) escolhida ao cliente. */
export async function POST(request: Request) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || isClientRole(membership.role)) {
    return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  }

  const pending = decodeLinkedInOAuthPending(cookies().get(LINKEDIN_OAUTH_PENDING_COOKIE)?.value);
  const body = await request.json().catch(() => null);
  const organizationUrn = typeof body?.organizationUrn === "string" ? body.organizationUrn : "";
  const clientId = typeof body?.clientId === "string" ? body.clientId : "";

  if (!pending || pending.agencyId !== membership.agencyId || pending.userId !== session.user.id || pending.clientId !== clientId) {
    return NextResponse.json({ error: "A autorização expirou. Clique em Conectar de novo." }, { status: 400 });
  }

  const organizations = await fetchLinkedInOrganizations(pending.userAccessToken);
  const org = organizations.find((o) => o.urn === organizationUrn);
  if (!org) return NextResponse.json({ error: "Organização não encontrada nesta autorização." }, { status: 400 });

  await prisma.$transaction([
    prisma.socialConnection.upsert({
      where: { clientId_platform: { clientId, platform: "LINKEDIN" } },
      create: {
        agencyId: membership.agencyId,
        clientId,
        platform: "LINKEDIN",
        externalId: org.urn,
        name: org.name,
        pictureUrl: org.pictureUrl,
        accessTokenEnc: encryptSecret(pending.userAccessToken),
        tokenExpiresAt: new Date(pending.tokenExpiresAt),
        status: "ACTIVE",
        lastError: null,
        connectedByUserId: session.user.id,
      },
      update: {
        externalId: org.urn,
        name: org.name,
        pictureUrl: org.pictureUrl,
        accessTokenEnc: encryptSecret(pending.userAccessToken),
        tokenExpiresAt: new Date(pending.tokenExpiresAt),
        status: "ACTIVE",
        lastError: null,
        connectedByUserId: session.user.id,
      },
    }),
    prisma.auditLog.create({
      data: {
        agencyId: membership.agencyId,
        actorUserId: session.user.id,
        actorType: "user",
        action: "social.connected",
        resourceType: "client",
        resourceId: clientId,
        metadata: { platform: "LINKEDIN", organization: org.name },
      },
    }),
  ]);

  const response = NextResponse.json({ ok: true });
  response.cookies.delete(LINKEDIN_OAUTH_PENDING_COOKIE);
  return response;
}
