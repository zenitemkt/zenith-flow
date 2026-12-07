import { NextResponse } from "next/server";
import { getCurrentMembership, getServerSession } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { createClientSignup } from "@/lib/client-signup";

/** Gera um link novo de autocadastro (qualquer pessoa da equipe). */
export async function POST() {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  return NextResponse.json(await createClientSignup(membership.agencyId, session.user.id), { status: 201 });
}
