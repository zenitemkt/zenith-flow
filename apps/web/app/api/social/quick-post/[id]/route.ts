import { NextResponse } from "next/server";
import { parseExtraDates, shiftToDate } from "@/lib/story-repeat";
import { applyExtras, ExtrasError } from "@/lib/social-post-extras";
import { applyFirstComment } from "@/lib/social-first-comment";
import { Prisma, prisma, type SocialPlatform, type SocialPostFormat } from "@zenite-mkt/db";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { ScheduleError, parsePublishAtByPlatform, scheduleContentPosts } from "@/lib/social-scheduling";
import { publishPostsNow } from "@/lib/social-publisher";
import { QUICK_POST_AUDIT_ACTION } from "@/lib/social-quick-post";
import { createPendingPostRule, parseMiniChatInput } from "@/lib/instagram-post-rules";
import { canSeeClient } from "@/lib/client-access";
import { rememberCollabHandles } from "@/lib/client-collab";

// Publicar agora inclui upload pro YouTube, que passa fácil de 60 s.
export const maxDuration = 300;

interface RouteParams {
  params: { id: string };
}

const FORMATS: SocialPostFormat[] = ["FEED", "REEL", "STORY"];

async function loadQuickPostItem(id: string) {
  const session = await getServerSession();
  if (!session) return { error: NextResponse.json({ error: "Não autenticado." }, { status: 401 }) } as const;
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || isClientRole(membership.role)) {
    return { error: NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 }) } as const;
  }
  const item = await prisma.contentItem.findUnique({
    where: { id },
    select: { id: true, agencyId: true, clientId: true, status: true, _count: { select: { versions: true, socialPosts: true } } },
  });
  if (!item || item.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, item.clientId))) {
    return { error: NextResponse.json({ error: "Conteúdo não encontrado." }, { status: 404 }) } as const;
  }
  // Só peças criadas pela publicação direta podem pular a aprovação do cliente.
  const createdByQuickPost = await prisma.auditLog.findFirst({
    where: { agencyId: item.agencyId, resourceType: "content_item", resourceId: item.id, action: QUICK_POST_AUDIT_ACTION },
    select: { id: true },
  });
  if (!createdByQuickPost) {
    return { error: NextResponse.json({ error: "Esta peça não foi criada pelo Calendário." }, { status: 400 }) } as const;
  }
  return { session, item } as const;
}

/**
 * Publicação direta pelo Calendário — passo final: com a arte já na versão,
 * aprova a peça (quem agenda é a própria equipe) e agenda ou publica agora.
 * Body: { platforms, format, caption, publishAt (ISO), publishAtByPlatform? (ISO por rede) }
 * ou { ..., now: true }.
 */
export async function POST(request: Request, { params }: RouteParams) {
  const loaded = await loadQuickPostItem(params.id);
  if ("error" in loaded) return loaded.error;
  const { session, item } = loaded;
  if (item.status !== "PRODUCAO") {
    return NextResponse.json({ error: "Esta publicação já foi agendada." }, { status: 409 });
  }

  const body = await request.json().catch(() => null);
  const platforms = (Array.isArray(body?.platforms) ? body.platforms : []).filter(
    (p: unknown): p is SocialPlatform => p === "INSTAGRAM" || p === "FACEBOOK" || p === "LINKEDIN" || p === "YOUTUBE" || p === "TIKTOK" || p === "GOOGLE_BUSINESS",
  );
  const format = FORMATS.includes(body?.format) ? (body.format as SocialPostFormat) : "FEED";
  const caption = typeof body?.caption === "string" ? body.caption.trim() : "";
  const now = body?.now === true;
  const publishAt = now ? new Date() : new Date(typeof body?.publishAt === "string" ? body.publishAt : "");
  if (Number.isNaN(publishAt.getTime())) {
    return NextResponse.json({ error: "Escolha data e hora da publicação." }, { status: 400 });
  }
  // Mini-chat do post (palavra-chave nos comentários): só Instagram, fora de Story.
  const miniChat = platforms.includes("INSTAGRAM") && format !== "STORY" ? parseMiniChatInput(body?.miniChat) : null;
  if (typeof miniChat === "string") return NextResponse.json({ error: miniChat }, { status: 400 });

  // Aprova antes de agendar: scheduleContentPosts move Aprovado → Agendado.
  await prisma.$transaction([
    prisma.contentItem.update({ where: { id: item.id }, data: { status: "APROVADO" } }),
    prisma.contentStatusHistory.create({
      data: {
        contentItemId: item.id,
        fromStatus: "PRODUCAO",
        toStatus: "APROVADO",
        reason: "Publicação direta pelo Calendário (sem aprovação do cliente)",
        actorUserId: session.user.id,
      },
    }),
  ]);

  let ids: string[];
  try {
    ids = await scheduleContentPosts({
      contentItemId: item.id,
      platforms,
      format,
      caption,
      captionByPlatform: parseCaptionByPlatform(body?.captionByPlatform, platforms),
      publishAt,
      publishAtByPlatform: now ? undefined : parsePublishAtByPlatform(body?.publishAtByPlatform),
      userId: session.user.id,
      googleCallToAction: body?.googleCallToAction,
      googleCallToActionUrl: body?.googleCallToActionUrl,
      youtubeTitle: body?.youtubeTitle,
    });
  } catch (error) {
    await prisma.contentItem.update({ where: { id: item.id }, data: { status: "PRODUCAO" } });
    if (error instanceof ScheduleError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }

  // Collab e capa do vídeo (só Instagram).
  const collaborators = (Array.isArray(body?.collaborators) ? body.collaborators : [])
    .map((c: unknown) => (typeof c === "string" ? c.trim().replace(/^@/, "") : ""))
    .filter((c: string) => /^[A-Za-z0-9._]{1,30}$/.test(c))
    .slice(0, 3);
  const coverOffsetMs = Number.isFinite(Number(body?.coverOffsetMs)) && body?.coverOffsetMs !== null && body?.coverOffsetMs !== "" ? Math.max(0, Math.round(Number(body.coverOffsetMs))) : null;
  const coverKey = typeof body?.coverKey === "string" && /^(drive:[A-Za-z0-9_-]{10,80}|[\w\/.-]{10,300})$/.test(body.coverKey) ? body.coverKey : null;
  const trialStrategy = body?.trialStrategy === "MANUAL" || body?.trialStrategy === "SS_PERFORMANCE" ? (body.trialStrategy as string) : null;
  if (collaborators.length || coverOffsetMs !== null || coverKey || trialStrategy) {
    await prisma.socialPost.updateMany({ where: { id: { in: ids }, platform: "INSTAGRAM", format: "REEL" }, data: { trialStrategy } });
    await prisma.socialPost.updateMany({ where: { id: { in: ids }, platform: "INSTAGRAM" }, data: { collaborators, coverOffsetMs, coverKey } });
  }
  if (body?.aiGenerated === true) await prisma.socialPost.updateMany({ where: { id: { in: ids }, platform: { in: ["INSTAGRAM", "FACEBOOK"] } }, data: { aiGenerated: true } });
  if (collaborators.length) await rememberCollabHandles(item.clientId, collaborators);
  await applyFirstComment(ids, body?.firstComment, body?.firstCommentLinkedIn);
  // Capa enviada como imagem também vale para o YouTube (capa personalizada).
  if (coverKey) await prisma.socialPost.updateMany({ where: { id: { in: ids }, platform: "YOUTUBE" }, data: { coverKey } });
  // TikTok só aceita capa por momento do vídeo.
  if (coverOffsetMs !== null) await prisma.socialPost.updateMany({ where: { id: { in: ids }, platform: "TIKTOK" }, data: { coverOffsetMs } });
  try {
    await applyExtras(ids, body?.extras);
  } catch (error) {
    if (error instanceof ExtrasError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }

  if (miniChat) {
    const igPost = await prisma.socialPost.findFirst({ where: { id: { in: ids }, platform: "INSTAGRAM" }, select: { id: true, clientId: true, caption: true } });
    if (igPost) await createPendingPostRule({ agencyId: item.agencyId, clientId: igPost.clientId, socialPostId: igPost.id, caption: igPost.caption ?? caption, miniChat });
  }

  // Story recorrente: o mesmo Story nas datas extras, na mesma hora de cada rede.
  let repeated = 0;
  if (!now && format === "STORY") {
    const base = new Date(publishAt.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
    const extraDates = parseExtraDates(body?.repeatDates, base);
    if (extraDates.length) {
      const posts = await prisma.socialPost.findMany({ where: { id: { in: ids } } });
      const copies = posts.flatMap((p) =>
        extraDates.map((d) => ({
          agencyId: p.agencyId,
          clientId: p.clientId,
          contentItemId: p.contentItemId,
          versionId: p.versionId,
          connectionId: p.connectionId,
          googleBusinessLocationId: p.googleBusinessLocationId,
          platform: p.platform,
          format: p.format,
          caption: p.caption,
          title: p.title,
          aiGenerated: p.aiGenerated,
          firstComment: p.firstComment,
          extras: p.extras === null ? Prisma.DbNull : (p.extras as Prisma.InputJsonValue),
          collaborators: p.collaborators,
          coverOffsetMs: p.coverOffsetMs,
          coverKey: p.coverKey,
          autoScheduled: p.autoScheduled,
          createdByUserId: p.createdByUserId,
          publishAt: shiftToDate(p.publishAt, base, d),
          status: "SCHEDULED" as const,
        })),
      );
      repeated = (await prisma.socialPost.createMany({ data: copies })).count;
    }
  }

  if (!now) return NextResponse.json({ ok: true, scheduled: ids.length + repeated }, { status: 201 });
  return NextResponse.json({ ok: true, outcomes: await publishPostsNow(ids, 240_000) });
}

/**
 * Desfaz o passo 1 quando o envio da arte falha no meio — só enquanto a peça
 * ainda não tem nenhuma publicação. Sem permissão de admin: é o mesmo
 * usuário limpando o rascunho que acabou de criar.
 */
export async function DELETE(_request: Request, { params }: RouteParams) {
  const loaded = await loadQuickPostItem(params.id);
  if ("error" in loaded) return loaded.error;
  const { item } = loaded;
  if (item.status !== "PRODUCAO" || item._count.socialPosts > 0) {
    return NextResponse.json({ error: "Esta publicação já foi agendada." }, { status: 409 });
  }
  await prisma.contentItem.delete({ where: { id: item.id } });
  return NextResponse.json({ ok: true });
}

/** { INSTAGRAM: "...", YOUTUBE: "..." } vindo do formulário → só redes escolhidas, texto limpo. */
function parseCaptionByPlatform(value: unknown, platforms: SocialPlatform[]): Partial<Record<SocialPlatform, string>> | undefined {
  if (!value || typeof value !== "object") return undefined;
  const out: Partial<Record<SocialPlatform, string>> = {};
  for (const platform of platforms) {
    const text = (value as Record<string, unknown>)[platform];
    if (typeof text === "string") out[platform] = text.trim();
  }
  return Object.keys(out).length ? out : undefined;
}
