import { prisma, type SocialPlatform, type SocialPostFormat } from "@zenite-mkt/db";

/**
 * Regras de agendamento de publicações (2026-10-20). Usado pela API do
 * cartão (Agendar / Publicar agora) e pelo agendamento automático quando o
 * cliente aprova no portal.
 */
export const SCHEDULABLE_PLATFORMS: SocialPlatform[] = ["INSTAGRAM", "FACEBOOK", "LINKEDIN", "YOUTUBE", "TIKTOK", "GOOGLE_BUSINESS"];
export const CAPTION_MAX = 2200;

export const PLATFORM_LABELS: Record<SocialPlatform, string> = {
  INSTAGRAM: "Instagram",
  FACEBOOK: "Facebook",
  LINKEDIN: "LinkedIn",
  YOUTUBE: "YouTube",
  GOOGLE_BUSINESS: "Google Meu Negócio",
  TIKTOK: "TikTok",
};

/** Canal da peça → rede usada no agendamento automático. */
export function platformForChannel(channel: string): SocialPlatform | null {
  if (channel === "INSTAGRAM") return "INSTAGRAM";
  if (channel === "FACEBOOK") return "FACEBOOK";
  if (channel === "LINKEDIN") return "LINKEDIN";
  if (channel === "YOUTUBE") return "YOUTUBE";
  return null;
}

/** Formato da peça (texto livre do cadastro) → formato da publicação. */
export function postFormatFor(format: string | null): SocialPostFormat {
  const f = (format ?? "").toLowerCase();
  if (f.includes("reel")) return "REEL";
  if (f.includes("stor")) return "STORY";
  return "FEED";
}

/** Data `AAAA-MM-DD` + hora `HH:MM` no fuso de São Paulo. */
export function spDateTime(date: string, time: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const d = new Date(`${date}T${time}:00-03:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export type PublishAtByPlatform = Partial<Record<SocialPlatform, Date>>;

/**
 * Lê `{ INSTAGRAM: "<ISO>", FACEBOOK: "<ISO>" }` do corpo da requisição (horário
 * próprio por rede). Ignora redes não agendáveis e valores inválidos.
 */
export function parsePublishAtByPlatform(raw: unknown): PublishAtByPlatform {
  const out: PublishAtByPlatform = {};
  if (!raw || typeof raw !== "object") return out;
  for (const platform of SCHEDULABLE_PLATFORMS) {
    const value = (raw as Record<string, unknown>)[platform];
    if (typeof value !== "string") continue;
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) out[platform] = date;
  }
  return out;
}

export class ScheduleError extends Error {}

/**
 * Cria (ou atualiza, se já houver um pendente na mesma rede) os posts da
 * peça. Valida conexão ativa, arte anexada e limites de cada rede. Peça
 * aprovada passa a "Agendado".
 */
export async function scheduleContentPosts(input: {
  contentItemId: string;
  platforms: SocialPlatform[];
  format: SocialPostFormat;
  caption: string;
  /** Legenda própria por rede (opção "legendas individuais"). Rede sem entrada usa `caption`. */
  captionByPlatform?: Partial<Record<SocialPlatform, string>>;
  publishAt: Date;
  /** Horário próprio de cada rede (mesma data); a rede que não aparece usa `publishAt`. */
  publishAtByPlatform?: PublishAtByPlatform;
  userId: string | null;
  autoScheduled?: boolean;
  googleCallToAction?: unknown;
  googleCallToActionUrl?: unknown;
  /** Título do vídeo no YouTube (obrigatório quando o YouTube está entre as redes). */
  youtubeTitle?: unknown;
}): Promise<string[]> {
  const item = await prisma.contentItem.findUnique({
    where: { id: input.contentItemId },
    include: {
      versions: {
        orderBy: { versionNumber: "desc" },
        take: 1,
        include: { media: { select: { contentType: true } } },
      },
    },
  });
  if (!item) throw new ScheduleError("Conteúdo não encontrado.");
  const platforms = [...new Set(input.platforms)].filter((p) => SCHEDULABLE_PLATFORMS.includes(p));
  if (platforms.length === 0) throw new ScheduleError("Escolha pelo menos uma rede.");
  const captionOf = (platform: SocialPlatform) => (input.captionByPlatform?.[platform] ?? input.caption).trim();
  if (input.caption.length > CAPTION_MAX) throw new ScheduleError(`A legenda passa de ${CAPTION_MAX} caracteres.`);
  for (const platform of platforms) {
    if (captionOf(platform).length > CAPTION_MAX) throw new ScheduleError(`A legenda do ${PLATFORM_LABELS[platform]} passa de ${CAPTION_MAX} caracteres.`);
  }
  const publishAtOf = (platform: SocialPlatform) => input.publishAtByPlatform?.[platform] ?? input.publishAt;
  for (const platform of platforms) {
    if (publishAtOf(platform).getTime() < Date.now() - 60_000) {
      throw new ScheduleError(`Escolha uma data e hora no futuro (${PLATFORM_LABELS[platform]}).`);
    }
  }

  const version = item.versions[0] ?? null;
  const media = version?.media ?? [];
  const hasVideo = media.some((m) => m.contentType.startsWith("video/"));

  if (platforms.includes("INSTAGRAM") && media.length === 0) {
    throw new ScheduleError("O Instagram precisa da arte em arquivo. Envie os arquivos numa nova versão.");
  }
  if (input.format === "STORY" && media.length !== 1) throw new ScheduleError("Story aceita exatamente um arquivo.");
  if (input.format === "REEL" && (media.length !== 1 || !hasVideo)) throw new ScheduleError("Reels precisa de um único vídeo.");
  if (platforms.includes("FACEBOOK") && media.length > 1 && hasVideo) {
    throw new ScheduleError("O Facebook não aceita carrossel com vídeo.");
  }
  if (platforms.includes("YOUTUBE") && (media.length !== 1 || !hasVideo)) throw new ScheduleError("O YouTube precisa de exatamente um vídeo.");
  if (platforms.includes("TIKTOK") && hasVideo && media.length !== 1) throw new ScheduleError("O TikTok não mistura vídeo com fotos: envie um vídeo ou só fotos.");
  if (platforms.includes("TIKTOK") && media.length > 35) throw new ScheduleError("O TikTok aceita no máximo 35 fotos.");
  if (platforms.includes("TIKTOK") && media.length === 0) throw new ScheduleError("O TikTok precisa de um vídeo ou de fotos.");
  if (platforms.includes("TIKTOK") && !hasVideo && media.some((m) => !/^image\/(jpeg|webp)$/.test(m.contentType))) throw new ScheduleError("Fotos no TikTok precisam ser JPG ou WEBP (PNG não é aceito).");
  if (platforms.includes("TIKTOK") && input.format === "STORY") throw new ScheduleError("O TikTok não publica Stories pela API. Use Feed ou Reels.");
  const typedTitle = typeof input.youtubeTitle === "string" ? input.youtubeTitle.trim().slice(0, 100) : "";
  // Aprovação no portal agenda sozinha: sem título digitado, usa o da peça (dá pra trocar no cartão).
  const youtubeTitle = typedTitle || (input.autoScheduled ? item.title.slice(0, 100) : "");
  if (platforms.includes("YOUTUBE") && !youtubeTitle) throw new ScheduleError("Dê um título para o vídeo do YouTube.");
  if (platforms.includes("YOUTUBE") && input.format === "STORY") throw new ScheduleError("O YouTube não tem Stories. Use Feed (vídeo horizontal) ou Reels (Shorts).");
  if (platforms.includes("GOOGLE_BUSINESS") && input.format === "STORY") {
    throw new ScheduleError("O Google não aceita publicação em Stories.");
  }
  if (platforms.includes("GOOGLE_BUSINESS") && media.length > 1) {
    throw new ScheduleError("O Google aceita no máximo um arquivo (imagem ou vídeo) nesta publicação.");
  }
  const googleCallToAction = ["BOOK", "ORDER", "SHOP", "LEARN_MORE", "SIGN_UP", "CALL"].includes(String(input.googleCallToAction)) ? String(input.googleCallToAction) : null;
  const googleCallToActionUrl = typeof input.googleCallToActionUrl === "string" && /^https:\/\//i.test(input.googleCallToActionUrl) ? input.googleCallToActionUrl.slice(0, 2000) : null;
  if (googleCallToAction && googleCallToAction !== "CALL" && !googleCallToActionUrl) throw new ScheduleError("Informe um link HTTPS para o botão do Google.");

  const socialPlatforms = platforms.filter((platform) => platform !== "GOOGLE_BUSINESS");
  const connections = await prisma.socialConnection.findMany({
    where: { clientId: item.clientId, platform: { in: socialPlatforms }, status: "ACTIVE" },
  });
  const googleLocation = platforms.includes("GOOGLE_BUSINESS") ? await prisma.googleBusinessLocation.findFirst({ where: { clientId: item.clientId, agencyId: item.agencyId, connection: { status: "ACTIVE" } } }) : null;
  const missing = platforms.filter((p) => p === "GOOGLE_BUSINESS" ? !googleLocation : !connections.some((c) => c.platform === p));
  if (missing.length > 0) {
    throw new ScheduleError(`Conecte ${missing.map((p) => PLATFORM_LABELS[p]).join(" e ")} no perfil do cliente antes de agendar.`);
  }

  const ids: string[] = [];
  await prisma.$transaction(async (tx) => {
    for (const connection of connections) {
      const data = {
        versionId: version?.id ?? null,
        connectionId: connection.id,
        format: input.format,
        caption: captionOf(connection.platform) || null,
        publishAt: publishAtOf(connection.platform),
        status: "SCHEDULED" as const,
        attempts: 0,
        nextAttemptAt: null,
        lastError: null,
        externalContainerId: null,
        autoScheduled: input.autoScheduled ?? false,
        title: connection.platform === "YOUTUBE" ? youtubeTitle : null,
      };
      // Já existe um pendente nesta rede para esta peça? Reagenda em vez de duplicar.
      const existing = await tx.socialPost.findFirst({
        where: { contentItemId: item.id, platform: connection.platform, status: { in: ["SCHEDULED", "FAILED"] } },
        select: { id: true },
      });
      const post = existing
        ? await tx.socialPost.update({ where: { id: existing.id }, data })
        : await tx.socialPost.create({
            data: {
              ...data,
              agencyId: item.agencyId,
              clientId: item.clientId,
              contentItemId: item.id,
              platform: connection.platform,
              createdByUserId: input.userId,
            },
          });
      ids.push(post.id);
    }
    if (googleLocation) {
      const data = { versionId: version?.id ?? null, connectionId: null, googleBusinessLocationId: googleLocation.id, format: "FEED" as const, caption: captionOf("GOOGLE_BUSINESS") || null, googleCallToAction, googleCallToActionUrl, publishAt: publishAtOf("GOOGLE_BUSINESS"), status: "SCHEDULED" as const, attempts: 0, nextAttemptAt: null, lastError: null, externalContainerId: null, autoScheduled: input.autoScheduled ?? false };
      const existing = await tx.socialPost.findFirst({ where: { contentItemId: item.id, platform: "GOOGLE_BUSINESS", status: { in: ["SCHEDULED", "FAILED"] } }, select: { id: true } });
      const post = existing ? await tx.socialPost.update({ where: { id: existing.id }, data }) : await tx.socialPost.create({ data: { ...data, agencyId: item.agencyId, clientId: item.clientId, contentItemId: item.id, platform: "GOOGLE_BUSINESS", createdByUserId: input.userId } });
      ids.push(post.id);
    }

    if (item.status === "APROVADO") {
      await tx.contentItem.update({ where: { id: item.id }, data: { status: "AGENDADO" } });
      await tx.contentStatusHistory.create({
        data: {
          contentItemId: item.id,
          fromStatus: item.status,
          toStatus: "AGENDADO",
          reason: input.autoScheduled ? "Agendado automaticamente após aprovação do cliente" : "Agendado nas redes",
          actorUserId: input.userId,
        },
      });
    }
    await tx.auditLog.create({
      data: {
        agencyId: item.agencyId,
        actorUserId: input.userId,
        actorType: input.userId ? "user" : "system",
        action: input.autoScheduled ? "social_post.auto_scheduled" : "social_post.scheduled",
        resourceType: "content_item",
        resourceId: item.id,
        metadata: {
          platforms,
          publishAt: input.publishAt.toISOString(),
          publishAtByPlatform: Object.fromEntries(platforms.map((platform) => [platform, publishAtOf(platform).toISOString()])),
          format: input.format,
        },
      },
    });
  });
  return ids;
}

/**
 * Depois que o cliente aprova: se o cliente tem o automático ligado, a peça
 * tem data de publicação, arte em arquivo e a rede do canal está conectada,
 * agenda sozinho no horário padrão. Qualquer falta só registra o motivo —
 * nunca quebra a aprovação.
 */
export async function autoScheduleAfterApproval(contentItemId: string): Promise<void> {
  const item = await prisma.contentItem.findUnique({
    where: { id: contentItemId },
    include: { client: { select: { autoScheduleOnApproval: true, defaultPublishTime: true } } },
  });
  if (!item || !item.client.autoScheduleOnApproval || !item.scheduledDate) return;
  const platform = platformForChannel(item.channel);
  if (!platform) return;

  // scheduledDate é guardada como data (meia-noite UTC do dia escolhido).
  const date = item.scheduledDate.toISOString().slice(0, 10);
  let publishAt = spDateTime(date, item.client.defaultPublishTime);
  if (!publishAt) return;
  if (publishAt.getTime() < Date.now()) publishAt = new Date(Date.now() + 5 * 60_000);

  try {
    await scheduleContentPosts({
      contentItemId,
      platforms: [platform],
      format: postFormatFor(item.format),
      caption: item.caption ?? "",
      publishAt,
      userId: null,
      autoScheduled: true,
    });
  } catch (error) {
    await prisma.auditLog.create({
      data: {
        agencyId: item.agencyId,
        actorType: "system",
        action: "social_post.auto_schedule_skipped",
        resourceType: "content_item",
        resourceId: item.id,
        metadata: { reason: error instanceof Error ? error.message : "Erro desconhecido." },
      },
    });
  }
}
