import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { getCurrentMembership, getServerSession } from "@/lib/session";
import { canManageTeam } from "@/lib/rbac";

/** Recusa um autocadastro (só admin). Aprovar acontece pelo POST /api/clients com signupId. */
export async function DELETE(_: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || !canManageTeam(membership.role)) return NextResponse.json({ error: "Só um admin pode recusar o cadastro." }, { status: 403 });
  const r = await prisma.clientSignup.updateMany({
    where: { id: params.id, agencyId: membership.agencyId, status: { in: ["open", "submitted"] } },
    data: { status: "rejected", reviewedAt: new Date(), reviewedById: session.user.id },
  });
  if (!r.count) return NextResponse.json({ error: "Cadastro não encontrado ou já analisado." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
