import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { canManageTeam } from "@/lib/rbac";

/** Nome da agência (só admin). */
export async function PATCH(request: Request) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || !canManageTeam(membership.role)) return NextResponse.json({ error: "Só admin pode alterar a agência." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name.trim().replace(/\s+/g, " ").slice(0, 80) : "";
  if (name.length < 2) return NextResponse.json({ error: "Informe o nome da agência." }, { status: 400 });
  await prisma.agency.update({ where: { id: membership.agencyId }, data: { name } });
  await prisma.auditLog.create({ data: { agencyId: membership.agencyId, actorUserId: session.user.id, actorType: "user", action: "agency.renamed", resourceType: "agency", resourceId: membership.agencyId, metadata: { name } } });
  return NextResponse.json({ ok: true });
}
