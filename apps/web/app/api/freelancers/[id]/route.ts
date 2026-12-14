import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { canManageTeam } from "@/lib/rbac";
import { parseFreelancer, teamMembership } from "../shared";

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const membership = await teamMembership();
  if (!membership) return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  const data = parseFreelancer(await request.json().catch(() => null));
  if (!data.name) return NextResponse.json({ error: "Informe o nome." }, { status: 400 });
  const r = await prisma.freelancer.updateMany({ where: { id: params.id, agencyId: membership.agencyId }, data: { ...data, name: data.name } });
  if (!r.count) return NextResponse.json({ error: "Freelancer não encontrado." }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_request: Request, { params }: { params: { id: string } }) {
  const membership = await teamMembership();
  if (!membership || !canManageTeam(membership.role)) return NextResponse.json({ error: "Só admin pode excluir." }, { status: 403 });
  await prisma.freelancer.deleteMany({ where: { id: params.id, agencyId: membership.agencyId } });
  return NextResponse.json({ ok: true });
}
