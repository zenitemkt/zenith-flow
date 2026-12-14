import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { canManageTeam } from "@/lib/rbac";
import { parseFreelancer, teamMembership } from "../shared";

/** Edita o cadastro. Body `{ quick: { active?, favorite? } }` só liga/desliga status ou destaque. */
export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const membership = await teamMembership();
  if (!membership) return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  const body = await request.json().catch(() => null);
  let data: Record<string, unknown>;
  if (body?.quick && typeof body.quick === "object") {
    data = {};
    if (typeof body.quick.active === "boolean") data.active = body.quick.active;
    if (typeof body.quick.favorite === "boolean") data.favorite = body.quick.favorite;
  } else {
    const parsed = parseFreelancer(body);
    if (!parsed.name) return NextResponse.json({ error: "Informe o nome." }, { status: 400 });
    if (!parsed.city) return NextResponse.json({ error: "Informe a cidade." }, { status: 400 });
    data = parsed;
  }
  const r = await prisma.freelancer.updateMany({ where: { id: params.id, agencyId: membership.agencyId }, data });
  if (!r.count) return NextResponse.json({ error: "Freelancer não encontrado." }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_request: Request, { params }: { params: { id: string } }) {
  const membership = await teamMembership();
  if (!membership || !canManageTeam(membership.role)) return NextResponse.json({ error: "Só admin pode excluir." }, { status: 403 });
  await prisma.freelancer.deleteMany({ where: { id: params.id, agencyId: membership.agencyId } });
  return NextResponse.json({ ok: true });
}
