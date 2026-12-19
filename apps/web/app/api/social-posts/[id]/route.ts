import { NextResponse } from "next/server";
import { Prisma } from "@zenite-mkt/db";
import { ExtrasError, extrasFor, parseExtras } from "@/lib/social-post-extras";
import { FIRST_COMMENT_PLATFORMS, parseFirstComment } from "@/lib/social-first-comment";
import { prisma } from "@zenite-mkt/db";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { canManageIntegrations, isClientRole } from "@/lib/rbac";
import { confirmSocialPostPublishedManually, publishSocialPostNow } from "@/lib/social-publisher";
import { canSeeClient } from "@/lib/client-access";

export const maxDuration = 300;

interface RouteParams {
  params: { id: string };
}

/**
 * Depois de reagendar: a peça vai para o dia da próxima publicação pendente
 * (assim o cartão também muda de dia no Calendário) e volta a "Agendado" se
 * tinha ficado em "Aprovado" (ex.: todas as redes canceladas antes).
 */
async function syncContentDate(contentItemId: string, userId: string) {
  const next = await prisma.socialPost.findFirst({
    where: { contentItemId, status: { in: ["SCHEDULED", "PUBLISHING", "PROCESSING"] } },
    orderBy: { publishAt: "asc" },
    select: { publishAt: true },
  });
  if (!next) return;
  // scheduledDate é a data (meia-noite UTC) do dia em São Paulo.
  const spDay = new Date(next.publishAt.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
  const item = await prisma.contentItem.findUnique({ where: { id: contentItemId }, select: { status: true } });
  if (!item) return;
  await prisma.contentItem.update({
    where: { id: contentItemId },
    data: { scheduledDate: new Date(`${spDay}T00:00:00.000Z`), ...(item.status === "APROVADO" ? { status: "AGENDADO" } : {}) },
  });
  if (item.status === "APROVADO") {
    await prisma.contentStatusHistory.create({
      data: { contentItemId, fromStatus: "APROVADO", toStatus: "AGENDADO", reason: "Publicação reagendada", actorUserId: userId },
    });
  }
}

/**
 * Ações num post: `cancel` (agendado → cancelado), `retry` (falhou → publica
 * agora) e `reschedule` (nova data, com `publishAt`).
 */
export async function PATCH(request: Request, { params }: RouteParams) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || isClientRole(membership.role)) {
    return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  }
  const post = await prisma.socialPost.findUnique({ where: { id: params.id } });
  if (!post || post.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, post.clientId))) {
    return NextResponse.json({ error: "Publicação não encontrada." }, { status: 404 });
  }

  const body = await request.json().catch(() => null);
  const action = body?.action;
  const audit = (name: string, metadata: Record<string, unknown> = {}) =>
    prisma.auditLog.create({
      data: {
        agencyId: post.agencyId,
        actorUserId: session.user.id,
        actorType: "user",
        action: `social_post.${name}`,
        resourceType: "social_post",
        resourceId: post.id,
        metadata: { platform: post.platform, ...metadata },
      },
    });

  if (action === "cancel") {
    const result = await prisma.socialPost.updateMany({
      where: { id: post.id, status: { in: ["SCHEDULED", "FAILED"] } },
      data: { status: "CANCELED" },
    });
    if (result.count === 0) return NextResponse.json({ error: "Esta publicação não pode mais ser cancelada." }, { status: 409 });
    await audit("canceled");
    return NextResponse.json({ ok: true });
  }

  if (action === "update") {
    const publishAt = new Date(typeof body?.publishAt === "string" ? body.publishAt : "");
    if (Number.isNaN(publishAt.getTime()) || publishAt.getTime() < Date.now() - 60_000) {
      return NextResponse.json({ error: "Escolha uma data e hora no futuro." }, { status: 400 });
    }
    const format = ["FEED", "REEL", "STORY"].includes(body?.format) ? (body.format as "FEED" | "REEL" | "STORY") : post.format;
    const caption = typeof body?.caption === "string" ? body.caption.trim() : post.caption;
    const ig = post.platform === "INSTAGRAM";
    const title = typeof body?.title === "string" ? body.title.trim().slice(0, 100) : post.title;
    if (post.platform === "YOUTUBE" && !title) return NextResponse.json({ error: "Dê um título para o vídeo do YouTube." }, { status: 400 });
    const collaborators = (Array.isArray(body?.collaborators) ? body.collaborators : [])
      .map((x: unknown) => String(x).replace(/^@/, "").trim())
      .filter((x: string) => /^[A-Za-z0-9._]{1,30}$/.test(x))
      .slice(0, 3);
    const coverOffsetMs = body?.coverOffsetMs != null && body.coverOffsetMs !== "" && Number.isFinite(Number(body.coverOffsetMs)) ? Math.max(0, Math.round(Number(body.coverOffsetMs))) : null;
    const coverKey = typeof body?.coverKey === "string" && /^(drive:[A-Za-z0-9_-]{10,80}|[\w\/.-]{10,300})$/.test(body.coverKey) ? body.coverKey : null;
    let extrasValue: ReturnType<typeof extrasFor> | undefined;
    if (body && "extras" in body) {
      try {
        extrasValue = format === "STORY" && post.platform === "INSTAGRAM" ? null : extrasFor(post.platform, parseExtras(body.extras));
      } catch (error) {
        if (error instanceof ExtrasError) return NextResponse.json({ error: error.message }, { status: 400 });
        throw error;
      }
    }
    const result = await prisma.socialPost.updateMany({
      where: { id: post.id, status: "SCHEDULED" },
      data: {
        publishAt,
        format,
        caption: format === "STORY" ? "" : caption,
        ...(post.platform === "YOUTUBE" ? { title, ...("coverKey" in (body ?? {}) ? { coverKey } : {}) } : {}),
        ...(extrasValue !== undefined ? { extras: extrasValue ?? Prisma.DbNull } : {}),
        ...(post.platform === "INSTAGRAM" || post.platform === "FACEBOOK" ? { aiGenerated: body?.aiGenerated === true } : {}),
        ...(post.platform === "TIKTOK" && "coverOffsetMs" in (body ?? {}) ? { coverOffsetMs } : {}),
        ...((FIRST_COMMENT_PLATFORMS as readonly string[]).includes(post.platform) && "firstComment" in (body ?? {}) ? { firstComment: format === "STORY" ? null : parseFirstComment(post.platform === "LINKEDIN" && body.firstCommentLinkedIn !== undefined ? body.firstCommentLinkedIn : body.firstComment), firstCommentId: null, firstCommentError: null } : {}),
        ...(ig ? { collaborators, coverOffsetMs, coverKey, trialStrategy: format === "REEL" && (body?.trialStrategy === "MANUAL" || body?.trialStrategy === "SS_PERFORMANCE") ? body.trialStrategy : null } : {}),
        attempts: 0,
        nextAttemptAt: null,
        lastError: null,
        externalContainerId: null,
      },
    });
    if (result.count === 0) return NextResponse.json({ error: "Esta publicação não está mais agendada." }, { status: 409 });
    await audit("updated", { publishAt: publishAt.toISOString(), format, collaborators: ig ? collaborators : undefined });
    if (post.contentItemId) await syncContentDate(post.contentItemId, session.user.id);
    return NextResponse.json({ ok: true });
  }

  if (action === "reschedule") {
    const publishAt = new Date(typeof body?.publishAt === "string" ? body.publishAt : "");
    if (Number.isNaN(publishAt.getTime()) || publishAt.getTime() < Date.now() - 60_000) {
      return NextResponse.json({ error: "Escolha uma data e hora no futuro." }, { status: 400 });
    }
    const result = await prisma.socialPost.updateMany({
      where: { id: post.id, status: { in: ["SCHEDULED", "FAILED", "CANCELED"] } },
      // O container do Instagram expira em 24h: reagendado, recria a mídia na hora de publicar.
      data: { status: "SCHEDULED", publishAt, attempts: 0, nextAttemptAt: null, lastError: null, externalContainerId: null },
    });
    if (result.count === 0) return NextResponse.json({ error: "Esta publicação não pode ser reagendada." }, { status: 409 });
    await audit("rescheduled", { publishAt: publishAt.toISOString(), from: post.publishAt.toISOString() });
    if (post.contentItemId) await syncContentDate(post.contentItemId, session.user.id);
    return NextResponse.json({ ok: true });
  }

  if (action === "confirm_published") {
    if (!canManageIntegrations(membership.role)) return NextResponse.json({ error: "Apenas administradores podem confirmar isso." }, { status: 403 });
    if (post.status !== "FAILED") return NextResponse.json({ error: "Só dá para confirmar publicações marcadas como falha." }, { status: 409 });
    const permalink = typeof body?.permalink === "string" && body.permalink.trim() ? body.permalink.trim() : null;
    try {
      await confirmSocialPostPublishedManually(post.id, permalink, session.user.id);
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Não foi possível confirmar." }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  }

  if (action === "retry") {
    const result = await prisma.socialPost.updateMany({
      where: { id: post.id, status: "FAILED" },
      data: { status: "SCHEDULED", attempts: 0, nextAttemptAt: null, lastError: null, publishAt: new Date() },
    });
    if (result.count === 0) return NextResponse.json({ error: "Só dá para reenviar publicações que falharam." }, { status: 409 });
    await audit("retried");
    const outcome = await publishSocialPostNow(post.id, 240_000);
    return NextResponse.json({ ok: true, outcome });
  }

  return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
}
