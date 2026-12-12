import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { createSignedLink } from "@/lib/oauth-state";

async function team() {
  const session = await getServerSession();
  if (!session) return null;
  const membership = await getCurrentMembership(session.user.id);
  return membership && !isClientRole(membership.role) ? membership : null;
}

/** Perfis do LinkedIn salvos pra marcar nos posts + link de convite pra adicionar mais um. */
export async function GET(request: Request) {
  const membership = await team();
  if (!membership) return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  const members = await prisma.linkedInMemberTag.findMany({ where: { agencyId: membership.agencyId }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const invite = createSignedLink(membership.agencyId, "linkedin-member", 7 * 86_400_000);
  return NextResponse.json({ members, inviteUrl: `${new URL(request.url).origin}/api/social/linkedin/member/start?invite=${invite}` });
}

export async function DELETE(request: Request) {
  const membership = await team();
  if (!membership) return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  const id = new URL(request.url).searchParams.get("id") ?? "";
  await prisma.linkedInMemberTag.deleteMany({ where: { id, agencyId: membership.agencyId } });
  return NextResponse.json({ ok: true });
}
