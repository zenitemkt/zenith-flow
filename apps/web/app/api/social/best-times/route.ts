import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { canSeeClient } from "@/lib/client-access";
import { getBestTimes } from "@/lib/best-posting-times";

/** GET ?clientId=&platform=INSTAGRAM|FACEBOOK[&atualizar=1]: mapa de melhores horários do cliente. */
export async function GET(request: Request) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  const url = new URL(request.url);
  const clientId = url.searchParams.get("clientId") ?? "";
  const platform = url.searchParams.get("platform") === "FACEBOOK" ? "FACEBOOK" : "INSTAGRAM";
  const client = clientId ? await prisma.client.findUnique({ where: { id: clientId }, select: { agencyId: true } }) : null;
  if (!client || client.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, clientId))) return NextResponse.json({ error: "Cliente não encontrado." }, { status: 404 });
  const result = await getBestTimes(clientId, platform, url.searchParams.get("atualizar") === "1");
  if (!result) return NextResponse.json({ error: "Rede não conectada para este cliente." }, { status: 404 });
  return NextResponse.json(result);
}
