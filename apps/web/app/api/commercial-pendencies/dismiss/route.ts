import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";

/** Limpa uma pendência da lista. Body: { key } (id@data, de pendingItemKey). */
export async function POST(request: Request) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const key = typeof body?.key === "string" ? body.key.slice(0, 200) : "";
  if (!key.includes("@")) return NextResponse.json({ error: "Pendência inválida." }, { status: 400 });
  await prisma.commercialPendingDismissal.upsert({
    where: { agencyId_itemKey: { agencyId: membership.agencyId, itemKey: key } },
    create: { agencyId: membership.agencyId, itemKey: key, userId: session.user.id },
    update: {},
  });
  return NextResponse.json({ ok: true });
}
