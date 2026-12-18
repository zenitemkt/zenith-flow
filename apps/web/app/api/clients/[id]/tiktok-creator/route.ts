import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { canSeeClient } from "@/lib/client-access";
import { fetchTikTokCreatorInfo, getTikTokAccessToken } from "@/lib/tiktok-social";

/** GET → dados da conta do TikTok que o formulário precisa mostrar antes de postar (exigência do TikTok). */
export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  const client = await prisma.client.findUnique({ where: { id: params.id }, select: { agencyId: true } });
  if (!client || client.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, params.id))) {
    return NextResponse.json({ error: "Cliente não encontrado." }, { status: 404 });
  }
  const connection = await prisma.socialConnection.findUnique({ where: { clientId_platform: { clientId: params.id, platform: "TIKTOK" } }, select: { id: true, status: true } });
  if (!connection || connection.status === "REVOKED") return NextResponse.json({ error: "O TikTok deste cliente não está conectado." }, { status: 404 });
  try {
    const token = await getTikTokAccessToken(connection.id);
    return NextResponse.json(await fetchTikTokCreatorInfo(token));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Não foi possível falar com o TikTok." }, { status: 502 });
  }
}
