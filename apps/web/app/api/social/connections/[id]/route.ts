import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { canSeeClient } from "@/lib/client-access";
import { revokeTikTokToken } from "@/lib/tiktok-social";
import { isYouTubeCategory } from "@/lib/youtube-categories";

interface RouteParams {
  params: { id: string };
}

/**
 * Desconectar: apaga o token e marca como revogada, mantendo o histórico de
 * publicações. Agendamentos pendentes nessa conta são cancelados.
 */
export async function DELETE(_request: Request, { params }: RouteParams) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || isClientRole(membership.role)) {
    return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  }

  const connection = await prisma.socialConnection.findUnique({ where: { id: params.id } });
  if (!connection || connection.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, connection.clientId))) {
    return NextResponse.json({ error: "Conexão não encontrada." }, { status: 404 });
  }

  if (connection.platform === "TIKTOK") await revokeTikTokToken(connection.accessTokenEnc);
  await prisma.$transaction([
    prisma.socialConnection.update({
      where: { id: connection.id },
      data: { status: "REVOKED", accessTokenEnc: "", lastError: null },
    }),
    prisma.socialPost.updateMany({
      where: { connectionId: connection.id, status: { in: ["SCHEDULED", "PROCESSING"] } },
      data: { status: "CANCELED", lastError: "Conta desconectada." },
    }),
    prisma.auditLog.create({
      data: {
        agencyId: membership.agencyId,
        actorUserId: session.user.id,
        actorType: "user",
        action: "social.disconnected",
        resourceType: "social_connection",
        resourceId: connection.id,
        metadata: { platform: connection.platform, name: connection.name },
      },
    }),
  ]);
  return NextResponse.json({ ok: true });
}

/** Categoria padrão do canal do YouTube (usada nos vídeos quando o post não escolhe outra). */
export async function PATCH(request: Request, { params }: RouteParams) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || isClientRole(membership.role)) {
    return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  }
  const connection = await prisma.socialConnection.findUnique({ where: { id: params.id }, select: { agencyId: true, clientId: true, platform: true } });
  if (!connection || connection.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, connection.clientId))) {
    return NextResponse.json({ error: "Conexão não encontrada." }, { status: 404 });
  }
  const body = (await request.json().catch(() => null)) as { youtubeCategoryId?: unknown } | null;
  if (connection.platform !== "YOUTUBE" || !isYouTubeCategory(body?.youtubeCategoryId)) {
    return NextResponse.json({ error: "Categoria inválida." }, { status: 400 });
  }
  await prisma.socialConnection.update({ where: { id: params.id }, data: { youtubeCategoryId: body!.youtubeCategoryId as string } });
  return NextResponse.json({ ok: true });
}
