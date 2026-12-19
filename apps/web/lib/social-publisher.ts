import { prisma, type SocialPost } from "@zenite-mkt/db";
import { readExtras, spParts } from "@/lib/social-post-extras";
import { postFirstComment } from "@/lib/social-first-comment";
import { raiseSystemAlert } from "@/lib/system-alerts";
import { activatePendingPostRules } from "@/lib/instagram-post-rules";
import { decryptSecret } from "@/lib/crypto-secrets";
import { MetaApiError } from "@/lib/meta-ads";
import {
  RetryableSocialError,
  finishInstagramContainer,
  findPublishedFacebookPost,
  publishFacebookReel, publishFacebookStory,
  publishToFacebookPage,
  publishToInstagram,
  type PublishResult,
} from "@/lib/meta-social";
import { LinkedInApiError, publishToLinkedInOrganization } from "@/lib/linkedin-social";
import { TikTokApiError, fetchTikTokCreatorInfo, fetchTikTokPublishStatus, getTikTokAccessToken, publishTikTokPhotos, tiktokPermalink, uploadTikTokVideo } from "@/lib/tiktok-social";
import { YT_DEFAULT_CATEGORY, tagsFromHashtags } from "@/lib/youtube-categories";
import { YouTubeApiError, addVideoToPlaylist, publishToYouTube, refreshYouTubeAccessToken, setYouTubeThumbnail } from "@/lib/youtube-social";
import { signContentMediaRead } from "@/lib/content-media-server";
import { withAgencyDrive } from "@/lib/drive-auth";
import { deleteTempCopies, driveIdOfKey, moveSocialDriveFiles, publicUrlForDriveFile } from "@/lib/social-drive";
import { moveClientDriveFiles } from "@/lib/client-drive";
import { googleBusinessLocationParent, publishGoogleBusinessLocalPost, refreshGoogleBusinessAccessToken } from "@/lib/google-business";

/**
 * Motor do agendador de redes (2026-10-20). Roda pelo cron externo
 * (/api/cron/social-publish, a cada minuto) e pelo "Publicar agora".
 *
 * Garantias:
 * - nunca publica duas vezes: cada post é "reivindicado" com um UPDATE
 *   condicionado ao status (SCHEDULED/PROCESSING → PUBLISHING); só quem
 *   conseguiu a troca publica;
 * - falha temporária volta para a fila com espera crescente; depois de
 *   MAX_ATTEMPTS vira FAILED com o erro em português, para reenviar à mão;
 * - vídeo do Instagram que não terminou de processar fica PROCESSING com o
 *   container salvo, e o próximo ciclo só confere e publica.
 */
const MAX_ATTEMPTS = 3;
const RETRY_DELAYS_MIN = [5, 15];
const PROCESSING_RECHECK_MS = 60_000;
/** PUBLISHING parado além disso = função caiu no meio; marca falha (pode ter publicado — conferir na rede). */
const STALE_PUBLISHING_MS = 15 * 60_000;
const INTERRUPTED_ERROR = "A publicação foi interrompida. Confira na rede se o post saiu antes de reenviar.";
/** Tempo que a Meta tem para baixar a mídia do R2. */
const MEDIA_URL_TTL_SECONDS = 2 * 60 * 60;

export interface PublishRunSummary {
  published: number;
  processing: number;
  retried: number;
  failed: number;
  skipped: number;
}

async function claim(postId: string): Promise<boolean> {
  const result = await prisma.socialPost.updateMany({
    // Sem peça (excluída) não publica: a exclusão já cancela, isto é a rede de segurança.
    where: { id: postId, contentItemId: { not: null }, status: { in: ["SCHEDULED", "PROCESSING"] } },
    data: { status: "PUBLISHING", attempts: { increment: 1 } },
  });
  return result.count === 1;
}

/** Peça publicada em todas as redes agendadas → Concluído (Publicado). */
async function markContentPublishedIfDone(contentItemId: string | null) {
  if (!contentItemId) return;
  const pending = await prisma.socialPost.count({
    where: { contentItemId, status: { in: ["SCHEDULED", "PUBLISHING", "PROCESSING", "FAILED"] } },
  });
  if (pending > 0) return;
  const item = await prisma.contentItem.findUnique({ where: { id: contentItemId }, select: { status: true } });
  if (!item || item.status === "PUBLICADO" || item.status === "ARQUIVADO") return;
  await prisma.$transaction([
    prisma.contentItem.update({ where: { id: contentItemId }, data: { status: "PUBLICADO" } }),
    prisma.contentStatusHistory.create({
      data: { contentItemId, fromStatus: item.status, toStatus: "PUBLICADO", reason: "Publicado automaticamente nas redes" },
    }),
  ]);
}

function friendlyError(error: unknown): string {
  if (error instanceof MetaApiError) return `Meta: ${error.message}`;
  if (error instanceof LinkedInApiError) return `LinkedIn: ${error.message}`;
  if (error instanceof TikTokApiError) return `TikTok: ${error.message}`;
  if (error instanceof Error) return error.message;
  return "Erro desconhecido.";
}

function isTokenError(error: unknown): boolean {
  if (error instanceof LinkedInApiError) return error.status === 401 || error.status === 403;
  if (!(error instanceof MetaApiError)) return false;
  const code = (error.body as { error?: { code?: number } } | null)?.error?.code;
  return code === 190 || code === 10 || code === 200;
}

/** Depois de publicar ou falhar de vez: apaga as cópias temporárias e move os arquivos no Drive. */
async function settleDriveFiles(post: { id: string; agencyId: string; clientId: string; coverKey: string | null; version: { media: { driveFileId: string | null }[] } | null }, to: "published" | "failed") {
  const ids = [...(post.version?.media ?? []).map((m) => m.driveFileId), driveIdOfKey(post.coverKey)].filter((x): x is string => Boolean(x));
  if (!ids.length) return;
  await deleteTempCopies(post.id, ids);
  await withAgencyDrive(post.agencyId, () => moveSocialDriveFiles(post.agencyId, ids, to)).catch((error) => console.error("social_drive_settle_failed", post.id, error));
  // Pasta do cliente: publicado vai para "4 - Publicados"; falha continua onde estava.
  if (to === "published") await withAgencyDrive(post.agencyId, () => moveClientDriveFiles(post.clientId, ids, "published")).catch((error) => console.error("client_drive_settle_failed", post.id, error));
}

/** Efeitos de uma publicação bem-sucedida (de verdade ou confirmada à mão) — sempre os mesmos, publique o agendador ou um admin confirmando que já saiu no ar. */
async function markPublished(
  full: { id: string; agencyId: string; clientId: string; platform: string; contentItemId: string | null; coverKey: string | null; version: { media: { driveFileId: string | null }[] } | null },
  result: { externalPostId: string | null; permalink: string | null },
  actor: { type: "system" } | { type: "user"; userId: string },
) {
  await prisma.socialPost.update({
    where: { id: full.id },
    data: { status: "PUBLISHED", externalPostId: result.externalPostId, permalink: result.permalink, publishedAt: new Date(), lastError: null, externalContainerId: null, nextAttemptAt: null },
  });
  if (full.platform === "INSTAGRAM") await activatePendingPostRules(full.id, result.externalPostId ?? null, result.permalink ?? null);
  await settleDriveFiles(full, "published");
  await prisma.auditLog.create({
    data: {
      agencyId: full.agencyId,
      actorType: actor.type,
      actorUserId: actor.type === "user" ? actor.userId : undefined,
      action: actor.type === "user" ? "social_post.confirmed_published_manually" : "social_post.published",
      resourceType: "social_post",
      resourceId: full.id,
      metadata: { platform: full.platform, permalink: result.permalink },
    },
  });
  await markContentPublishedIfDone(full.contentItemId);
  if (actor.type === "system") await postFirstComment(full.id);
}

/**
 * Corrige um post marcado FAILED que, na real, já saiu no ar (a função caiu no meio depois de
 * publicar de verdade — mensagem "A publicação foi interrompida..."). Nunca fala com a Meta: só um
 * admin confirmando o que já viu com os próprios olhos na rede, por isso exige FAILED (nunca
 * reescreve um post que ainda está na fila ou já publicado por outro caminho).
 */
export async function confirmSocialPostPublishedManually(postId: string, permalink: string | null, actorUserId: string) {
  const full = await prisma.socialPost.findUniqueOrThrow({
    where: { id: postId },
    include: { version: { include: { media: { select: { driveFileId: true } } } } },
  });
  if (full.status !== "FAILED") throw new Error("Só dá para confirmar publicações marcadas como falha.");
  await markPublished(full, { externalPostId: full.externalPostId, permalink: permalink ?? full.permalink }, { type: "user", userId: actorUserId });
}

/** Post do Facebook interrompido no meio: se já está na Página, marca publicado (com o link). */
async function findInterruptedFacebookPost(postId: string): Promise<boolean> {
  const full = await prisma.socialPost.findUniqueOrThrow({
    where: { id: postId },
    include: { connection: true, contentItem: { select: { caption: true } }, version: { include: { media: { select: { driveFileId: true } } } } },
  });
  if (!full.connection?.accessTokenEnc) return false;
  const since = new Date((full.publishAt ?? full.updatedAt).getTime() - 30 * 60_000);
  const result = await findPublishedFacebookPost({ pageId: full.connection.externalId, token: decryptSecret(full.connection.accessTokenEnc), caption: full.caption ?? full.contentItem?.caption ?? "", since });
  if (!result) return false;
  await markPublished(full, result, { type: "system" });
  return true;
}

async function runPublish(post: SocialPost, budgetMs: number): Promise<"published" | "processing" | "retried" | "failed"> {
  const full = await prisma.socialPost.findUniqueOrThrow({
    where: { id: post.id },
    include: {
      connection: true,
      contentItem: { select: { title: true } },
      googleBusinessLocation: { include: { connection: true } },
      version: { include: { media: { orderBy: { position: "asc" } } } },
    },
  });

  try {
    if (full.platform !== "GOOGLE_BUSINESS" && (!full.connection || full.connection.status === "REVOKED" || !full.connection.accessTokenEnc)) {
      throw new Error("A conta foi desconectada. Conecte de novo no perfil do cliente.");
    }
    // Arquivo no Drive: cópia temporária no R2 só para a Meta baixar (apagada depois de publicar ou falhar).
    const finishingContainer = (full.platform === "INSTAGRAM" || full.platform === "LINKEDIN" || full.platform === "TIKTOK") && Boolean(full.externalContainerId);
    const media = finishingContainer
      ? []
      : await Promise.all(
          (full.version?.media ?? []).map(async (m) => ({
            url: m.driveFileId
              ? await withAgencyDrive(full.agencyId, () => publicUrlForDriveFile(full.id, m.driveFileId!, m.contentType))
              : await signContentMediaRead(m.key, MEDIA_URL_TTL_SECONDS),
            isVideo: m.contentType.startsWith("video/"),
          })),
        );
    const coverDriveId = driveIdOfKey(full.coverKey);
    const coverUrl =
      finishingContainer || !full.coverKey
        ? null
        : coverDriveId
          ? await withAgencyDrive(full.agencyId, () => publicUrlForDriveFile(full.id, coverDriveId, "image/jpeg"))
          : await signContentMediaRead(full.coverKey, MEDIA_URL_TTL_SECONDS);
    const caption = full.caption ?? "";

    let result: PublishResult;
    if (full.platform === "INSTAGRAM") {
      const connection = full.connection!;
      const token = decryptSecret(connection.accessTokenEnc!);
      result = full.externalContainerId
        ? await finishInstagramContainer({ igUserId: connection.externalId, token, containerId: full.externalContainerId, budgetMs })
        : await publishToInstagram({
            igUserId: connection.externalId,
            token,
            caption,
            media,
            format: full.format,
            budgetMs,
            collaborators: full.collaborators,
            coverUrl,
            thumbOffsetMs: full.coverOffsetMs,
            trialStrategy: full.trialStrategy,
            aiGenerated: full.aiGenerated,
            extras: readExtras(full.extras).instagram ?? null,
            onContainerCreated: async (containerId) => {
              await prisma.socialPost.update({ where: { id: full.id }, data: { externalContainerId: containerId } });
            },
          });
    } else if (full.platform === "FACEBOOK") {
      const connection = full.connection!;
      const token = decryptSecret(connection.accessTokenEnc!);
      result =
        full.format === "STORY"
          ? await publishFacebookStory({ pageId: connection.externalId, token, media })
          : full.format === "REEL" && !readExtras(full.extras).facebook?.asVideo
            ? await publishFacebookReel({ pageId: connection.externalId, token, caption, media })
            : await publishToFacebookPage({ pageId: connection.externalId, token, caption, media, aiGenerated: full.aiGenerated });
    } else if (full.platform === "LINKEDIN") {
      const connection = full.connection!;
      const token = decryptSecret(connection.accessTokenEnc!);
      result = await publishToLinkedInOrganization({
        organizationUrn: connection.externalId,
        token,
        caption,
        media,
        videoUrn: full.externalContainerId,
        documentTitle: readExtras(full.extras).linkedin?.documentTitle ?? full.title,
        poll: readExtras(full.extras).linkedin?.poll ?? null,
        budgetMs,
        onVideoUploaded: async (videoUrn) => {
          await prisma.socialPost.update({ where: { id: full.id }, data: { externalContainerId: videoUrn } });
        },
      });
    } else if (full.platform === "TIKTOK") {
      const connection = full.connection!;
      const token = await getTikTokAccessToken(connection.id);
      let publishId = full.externalContainerId;
      if (!publishId) {
        const video = media.length === 1 && media[0]!.isVideo ? media[0]! : null;
        const photos = media.length >= 1 && media.length <= 35 && media.every((m) => !m.isVideo) ? media : null;
        if (!video && !photos) throw new Error("O TikTok aceita um vídeo ou de 1 a 35 fotos.");
        const settings = readExtras(full.extras).tiktok;
        if (!settings) throw new Error("Faltou escolher quem pode ver o vídeo no TikTok. Edite a publicação e escolha.");
        const creator = await fetchTikTokCreatorInfo(token);
        if (!creator.privacyOptions.includes(settings.privacy)) throw new Error("A privacidade escolhida não está mais disponível nesta conta do TikTok. Edite a publicação e escolha de novo.");
        publishId = photos
          ? await publishTikTokPhotos({ token, imageUrls: photos.map((m) => m.url), caption, settings: { ...settings, allowComment: settings.allowComment && !creator.commentDisabled } })
          : await uploadTikTokVideo({
          token,
          videoUrl: video!.url,
          caption,
          settings: {
            ...settings,
            allowComment: settings.allowComment && !creator.commentDisabled,
            allowDuet: settings.allowDuet && !creator.duetDisabled,
            allowStitch: settings.allowStitch && !creator.stitchDisabled,
          },
          coverOffsetMs: full.coverOffsetMs,
        });
        await prisma.socialPost.update({ where: { id: full.id }, data: { externalContainerId: publishId } });
      }
      // O TikTok processa o vídeo depois do envio: confere até o fim do tempo e, se não acabou, volta no próximo ciclo.
      const deadline = Date.now() + Math.max(5_000, budgetMs - 20_000);
      for (;;) {
        const st = await fetchTikTokPublishStatus(token, publishId);
        if (st.status === "SEND_TO_USER_INBOX") {
          // Rascunho entregue: termina no app do TikTok, sem link até a pessoa publicar lá.
          result = { externalPostId: publishId, permalink: null };
          break;
        }
        if (st.status === "PUBLISH_COMPLETE") {
          const postId = st.publicaly_available_post_id?.[0] != null ? String(st.publicaly_available_post_id[0]) : null;
          result = { externalPostId: postId ?? publishId, permalink: tiktokPermalink(connection.username, postId) };
          break;
        }
        if (st.status === "FAILED") throw new TikTokApiError(`o TikTok recusou o vídeo (${st.fail_reason ?? "sem motivo informado"}).`);
        if (Date.now() > deadline) throw new RetryableSocialError("O TikTok ainda está processando o vídeo.", publishId);
        await new Promise((r) => setTimeout(r, 5_000));
      }
    } else if (full.platform === "YOUTUBE") {
      const video = media.length === 1 && media[0]!.isVideo ? media[0]! : null;
      if (!video) throw new Error("O YouTube precisa de exatamente um vídeo.");
      const token = await refreshYouTubeAccessToken(decryptSecret(full.connection!.accessTokenEnc!));
      const ytExtras = readExtras(full.extras).youtube;
      result = await publishToYouTube({
        token,
        title: full.title ?? full.contentItem?.title ?? null,
        caption,
        videoUrl: video.url,
        short: full.format === "REEL",
        privacy: ytExtras?.privacy,
        synthetic: ytExtras?.synthetic,
        categoryId: ytExtras?.categoryId ?? full.connection?.youtubeCategoryId ?? YT_DEFAULT_CATEGORY,
        tags: ytExtras?.tags?.length ? ytExtras.tags : tagsFromHashtags(caption),
        notify: ytExtras?.notify,
      });
      // Capa e playlist depois do envio: se falharem, o vídeo continua no ar e abre um alerta.
      const problems: string[] = [];
      if (coverUrl && full.coverKey) await setYouTubeThumbnail(token, result.externalPostId!, coverUrl).catch((e: unknown) => problems.push(e instanceof Error ? e.message : "Capa falhou."));
      if (ytExtras?.playlistId) await addVideoToPlaylist(token, ytExtras.playlistId, result.externalPostId!).catch((e: unknown) => problems.push(e instanceof Error ? e.message : "Playlist falhou."));
      if (problems.length) {
        await raiseSystemAlert({ agencyId: full.agencyId, key: `social:extra:${full.id}`, category: "SOCIAL", severity: "WARNING", title: "Vídeo no YouTube saiu, mas um ajuste falhou", detail: problems.join(" "), href: "/operacao" });
      }
    } else {
      const location = full.googleBusinessLocation;
      if (!location || location.connection.status !== "ACTIVE") throw new Error("O Google Meu Negócio deste cliente não está conectado.");
      const token = await refreshGoogleBusinessAccessToken(decryptSecret(location.connection.refreshTokenEnc));
      const published = await publishGoogleBusinessLocalPost(token, {
        parent: googleBusinessLocationParent(location.accountId, location.locationId),
        summary: caption,
        mediaUrl: media[0]?.url ?? null,
        mediaIsVideo: media[0]?.isVideo ?? false,
        callToAction: full.googleCallToAction,
        callToActionUrl: full.googleCallToActionUrl,
        special: (() => {
          const g = readExtras(full.extras).google;
          if (!g || g.type === "STANDARD" || !g.title || !g.startAt || !g.endAt) return null;
          return { type: g.type, title: g.title, start: spParts(g.startAt), end: spParts(g.endAt), couponCode: g.couponCode, redeemUrl: g.redeemUrl, terms: g.terms };
        })(),
      });
      if (!published.name) throw new Error("O Google publicou, mas não devolveu o identificador da atualização.");
      result = { externalPostId: published.name, permalink: published.searchUrl ?? null };
    }

    await markPublished(full, result, { type: "system" });
    return "published";
  } catch (error) {
    // Vídeo ainda processando: guarda o container e confere no próximo ciclo (não conta tentativa).
    if (error instanceof RetryableSocialError && error.containerId) {
      await prisma.socialPost.update({
        where: { id: full.id },
        data: {
          status: "PROCESSING",
          externalContainerId: error.containerId,
          nextAttemptAt: new Date(Date.now() + PROCESSING_RECHECK_MS),
          attempts: { decrement: 1 },
          lastError: null,
        },
      });
      return "processing";
    }

    const message = friendlyError(error);
    if (isTokenError(error) && full.connectionId) {
      await prisma.socialConnection.update({
        where: { id: full.connectionId },
        data: { status: "ERROR", lastError: "Acesso expirado ou removido. Reconecte no perfil do cliente." },
      });
      await raiseSystemAlert({
        agencyId: full.agencyId,
        key: `social:connection:${full.connectionId}`,
        category: "INTEGRATION",
        severity: "CRITICAL",
        title: "Conexão com rede social expirou",
        detail: "O acesso ao perfil expirou ou foi removido. Publicações agendadas desse perfil não saem até reconectar no perfil do cliente.",
        href: "/clientes",
      });
    }
    // Erros de validação nossos (Error comum) não adiantam repetir; erros da Meta/rede sim.
    const retryable = (error instanceof MetaApiError || error instanceof RetryableSocialError || error instanceof LinkedInApiError || (error instanceof YouTubeApiError && error.status >= 500)) && !isTokenError(error);
    if (retryable && full.attempts < MAX_ATTEMPTS) {
      const delay = RETRY_DELAYS_MIN[Math.min(full.attempts - 1, RETRY_DELAYS_MIN.length - 1)] ?? 15;
      await prisma.socialPost.update({
        where: { id: full.id },
        data: { status: "SCHEDULED", nextAttemptAt: new Date(Date.now() + delay * 60_000), lastError: message },
      });
      return "retried";
    }

    await prisma.socialPost.update({
      where: { id: full.id },
      data: { status: "FAILED", lastError: message, nextAttemptAt: null },
    });
    await settleDriveFiles(full, "failed");
    await raiseSystemAlert({
      agencyId: full.agencyId,
      key: `social:post:${full.id}`,
      category: "SOCIAL",
      severity: "CRITICAL",
      title: "Publicação agendada falhou",
      detail: message,
      href: "/conteudo",
    });
    await prisma.auditLog.create({
      data: {
        agencyId: full.agencyId,
        actorType: "system",
        action: "social_post.failed",
        resourceType: "social_post",
        resourceId: full.id,
        metadata: { platform: full.platform, error: message },
      },
    });
    return "failed";
  }
}

/** Publica um post agora (botão "Publicar agora" / reenviar). Devolve o status final. */
export async function publishSocialPostNow(postId: string, budgetMs: number) {
  if (!(await claim(postId))) return null;
  const post = await prisma.socialPost.findUniqueOrThrow({ where: { id: postId } });
  return runPublish(post, budgetMs);
}

/**
 * "Publicar agora" de vários posts dentro do tempo de uma requisição (~55s):
 * uma rede por vez; o que não couber fica na fila e o cron publica.
 */
export async function publishPostsNow(ids: string[], budgetMs = 55_000): Promise<Record<string, string | null>> {
  const started = Date.now();
  const outcomes: Record<string, string | null> = {};
  for (const id of ids) {
    const remaining = budgetMs - (Date.now() - started);
    if (remaining < 10_000) {
      outcomes[id] = "queued";
      continue;
    }
    outcomes[id] = await publishSocialPostNow(id, remaining - 5_000);
  }
  return outcomes;
}

/**
 * Agendado que nunca foi tentado e passou disto do horário (agendador parado)
 * não sai sozinho: publicar um post velho de surpresa é pior do que pedir um
 * clique, então vira FAILED com aviso. Novas tentativas e vídeo em
 * processamento seguem a fila normal.
 */
export const MAX_LATE_MS = 6 * 60 * 60_000;
export const MISSED_SCHEDULE_ERROR =
  "Não saiu no horário porque o agendador estava parado. Use Reenviar para publicar agora ou Reagendar para outra data.";

/**
 * Um ciclo do agendador: publica o que venceu e confere vídeos em
 * processamento, dentro do tempo disponível. Chamado pelo cron externo (todas
 * as agências) e pelo sistema aberto no navegador (`agencyId` da sessão).
 */
/**
 * Quando o cron precisa rodar de novo por causa dos posts (lib/cron-wake.ts):
 * primeiro horário/nova tentativa pendente ou PUBLISHING que ficará "travado".
 * Pode devolver um horário já passado (sobrou trabalho) — então roda no próximo minuto.
 */
export async function nextSocialPostWorkAt(): Promise<Date[]> {
  const [firstPublish, firstRetry, oldestPublishing] = await Promise.all([
    prisma.socialPost.aggregate({ where: { status: "SCHEDULED", nextAttemptAt: null }, _min: { publishAt: true } }),
    prisma.socialPost.aggregate({ where: { status: { in: ["SCHEDULED", "PROCESSING"] }, nextAttemptAt: { not: null } }, _min: { nextAttemptAt: true } }),
    prisma.socialPost.aggregate({ where: { status: "PUBLISHING" }, _min: { updatedAt: true } }),
  ]);
  const candidates: Date[] = [];
  if (firstPublish._min.publishAt) candidates.push(firstPublish._min.publishAt);
  if (firstRetry._min.nextAttemptAt) candidates.push(firstRetry._min.nextAttemptAt);
  if (oldestPublishing._min.updatedAt) candidates.push(new Date(oldestPublishing._min.updatedAt.getTime() + STALE_PUBLISHING_MS));
  return candidates;
}

export async function publishDueSocialPosts(
  budgetMs: number,
  now = new Date(),
  options: { agencyId?: string } = {},
): Promise<PublishRunSummary> {
  const started = Date.now();
  const summary: PublishRunSummary = { published: 0, processing: 0, retried: 0, failed: 0, skipped: 0 };
  const scope = options.agencyId ? { agencyId: options.agencyId } : {};

  // PUBLISHING parado: a função pode ter caído no meio (timeout/queda da plataforma). Se já existe
  // um container do Instagram salvo, o vídeo pode ter terminado de processar sozinho enquanto a
  // função estava fora do ar — tenta de verdade (reaproveitando o MESMO container, nunca criando
  // outro) antes de desistir, pra não marcar como falha um post que na real já saiu no ar.
  const stalePosts = await prisma.socialPost.findMany({
    where: { ...scope, status: "PUBLISHING", updatedAt: { lt: new Date(now.getTime() - STALE_PUBLISHING_MS) } },
    select: { id: true, platform: true, externalContainerId: true, updatedAt: true },
  });
  // Facebook já marcado como interrompido (antes desta conferência existir): confere uma vez na Página.
  const interruptedFb = await prisma.socialPost.findMany({
    where: { ...scope, platform: "FACEBOOK", status: "FAILED", lastError: INTERRUPTED_ERROR, updatedAt: { gt: new Date(now.getTime() - 3 * 86_400_000) } },
    select: { id: true },
    take: 5,
  });
  for (const fb of interruptedFb) {
    if (budgetMs - (Date.now() - started) < 10_000) break;
    const found = await findInterruptedFacebookPost(fb.id).catch(() => false);
    if (found) summary.published++;
    else await prisma.socialPost.updateMany({ where: { id: fb.id, status: "FAILED" }, data: { lastError: "A publicação foi interrompida e não apareceu na Página. Confira no Facebook antes de reenviar." } });
  }
  for (const stale of stalePosts) {
    const remaining = budgetMs - (Date.now() - started);
    if ((stale.platform === "INSTAGRAM" || stale.platform === "LINKEDIN" || stale.platform === "TIKTOK") && stale.externalContainerId && remaining > 15_000) {
      // Trava otimista (mesmo espírito de `claim()`): só quem conseguir tocar o updatedAt tenta.
      const claimed = await prisma.socialPost.updateMany({ where: { id: stale.id, status: "PUBLISHING", updatedAt: stale.updatedAt }, data: { updatedAt: new Date() } });
      if (claimed.count === 1) {
        const fresh = await prisma.socialPost.findUniqueOrThrow({ where: { id: stale.id } });
        summary[await runPublish(fresh, Math.min(remaining - 5_000, 40_000))]++;
        continue;
      }
    }
    if (stale.platform === "FACEBOOK" && remaining > 10_000) {
      // Facebook não tem container: confere na Página se o post saiu antes de marcar falha.
      const found = await findInterruptedFacebookPost(stale.id).catch(() => false);
      if (found) {
        summary.published++;
        continue;
      }
    }
    const failed = await prisma.socialPost.updateMany({
      where: { id: stale.id, status: "PUBLISHING" },
      data: { status: "FAILED", lastError: INTERRUPTED_ERROR },
    });
    summary.failed += failed.count;
  }

  // Publicações cuja peça foi excluída (de antes da exclusão cancelar junto) viram canceladas.
  await prisma.socialPost.updateMany({
    where: { ...scope, contentItemId: null, status: { in: ["SCHEDULED", "PROCESSING", "FAILED"] } },
    data: { status: "CANCELED", nextAttemptAt: null, lastError: "A peça foi excluída." },
  });

  // Perdeu o horário por mais de MAX_LATE_MS: falha com aviso em vez de publicar atrasado.
  const missed = await prisma.socialPost.findMany({
    where: {
      ...scope,
      status: "SCHEDULED",
      attempts: 0,
      nextAttemptAt: null,
      publishAt: { lt: new Date(now.getTime() - MAX_LATE_MS) },
    },
    select: { id: true, agencyId: true, platform: true, publishAt: true },
    take: 50,
  });
  for (const post of missed) {
    const flagged = await prisma.socialPost.updateMany({
      where: { id: post.id, status: "SCHEDULED", attempts: 0 },
      data: { status: "FAILED", lastError: MISSED_SCHEDULE_ERROR },
    });
    if (flagged.count === 0) continue;
    summary.failed++;
    await prisma.auditLog.create({
      data: {
        agencyId: post.agencyId,
        actorType: "system",
        action: "social_post.missed_schedule",
        resourceType: "social_post",
        resourceId: post.id,
        metadata: { platform: post.platform, publishAt: post.publishAt.toISOString() },
      },
    });
  }

  const due = await prisma.socialPost.findMany({
    where: {
      ...scope,
      OR: [
        { status: "SCHEDULED", publishAt: { lte: now }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
        { status: "PROCESSING", nextAttemptAt: { lte: now } },
      ],
    },
    orderBy: { publishAt: "asc" },
    take: 10,
  });

  for (const post of due) {
    const remaining = budgetMs - (Date.now() - started);
    if (remaining < 15_000) break;
    if (!(await claim(post.id))) {
      summary.skipped++;
      continue;
    }
    const fresh = await prisma.socialPost.findUniqueOrThrow({ where: { id: post.id } });
    const outcome = await runPublish(fresh, Math.min(remaining - 5_000, 40_000));
    summary[outcome]++;
  }
  return summary;
}
