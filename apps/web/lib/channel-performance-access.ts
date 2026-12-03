import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { canSeeClient } from "@/lib/client-access";

/** Equipe da agência com acesso ao cliente (aba Desempenho). */
export async function staffClientAccess(clientId: string) {
  const session = await getServerSession();
  if (!session) return { error: NextResponse.json({ error: "Não autenticado." }, { status: 401 }) } as const;
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || isClientRole(membership.role)) return { error: NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 }) } as const;
  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true, agencyId: true } });
  if (!client || client.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, client.id))) {
    return { error: NextResponse.json({ error: "Cliente não encontrado." }, { status: 404 }) } as const;
  }
  return { agencyId: client.agencyId, clientId: client.id } as const;
}
