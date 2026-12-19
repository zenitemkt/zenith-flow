import { prisma, Prisma } from "@zenite-mkt/db";

/**
 * Extras de publicação por rede, guardados em SocialPost.extras. Cada post recebe só a parte da
 * sua rede. Tudo é validado aqui (as rotas nunca gravam o corpo cru).
 */
export interface IgUserTag {
  username: string;
  /** Posição na foto (0 a 1). Reels ignora a posição. */
  x: number;
  y: number;
}
export interface IgExtras {
  userTags?: IgUserTag[];
  locationId?: string;
  locationName?: string;
  /** Reels: aparece também no feed (padrão true). */
  shareToFeed?: boolean;
}
export type GooglePostType = "STANDARD" | "OFFER" | "EVENT";
export interface GoogleExtras {
  type: GooglePostType;
  title?: string;
  /** ISO, horário de Brasília convertido no envio. */
  startAt?: string;
  endAt?: string;
  couponCode?: string;
  redeemUrl?: string;
  terms?: string;
}
export const LINKEDIN_POLL_DURATIONS = ["ONE_DAY", "THREE_DAYS", "SEVEN_DAYS", "FOURTEEN_DAYS"] as const;
export type LinkedInPollDuration = (typeof LINKEDIN_POLL_DURATIONS)[number];
export interface LinkedInExtras {
  poll?: { question: string; options: string[]; duration: LinkedInPollDuration };
  /** Título do carrossel em PDF (vazio: primeira linha da legenda). */
  documentTitle?: string;
}
export const YT_PRIVACY_VALUES = ["public", "unlisted", "private"] as const;
export interface YouTubeExtras {
  playlistId?: string;
  playlistName?: string;
  privacy?: (typeof YT_PRIVACY_VALUES)[number];
  /** Rótulo de conteúdo alterado ou sintético. */
  synthetic?: boolean;
  categoryId?: string;
  tags?: string[];
  /** Avisar os inscritos (padrão: sim). */
  notify?: boolean;
}
export const TIKTOK_PRIVACY_VALUES = ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"] as const;
export interface TikTokExtras {
  /** Escolhida pela pessoa no formulário (o TikTok proíbe valor padrão). */
  privacy: (typeof TIKTOK_PRIVACY_VALUES)[number];
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  brandOrganic: boolean;
  brandContent: boolean;
  /** Rótulo oficial de conteúdo gerado por IA (só vídeo). */
  aigc?: boolean;
  /** Capa do vídeo: momento em ms (null = o TikTok escolhe). */
  coverMs?: number | null;
  /** Fotos: título (até 90), qual foto é a capa e música automática. */
  title?: string;
  photoCoverIndex?: number;
  autoMusic?: boolean;
  /** Rascunho: vai para as notificações do app do TikTok, a pessoa termina e publica lá. */
  draft?: boolean;
}
export interface FacebookExtras {
  /** Reels com mais de 90 s: publica como vídeo normal da Página. */
  asVideo?: boolean;
}
export interface PostExtras {
  facebook?: FacebookExtras;
  tiktok?: TikTokExtras;
  instagram?: IgExtras;
  google?: GoogleExtras;
  linkedin?: LinkedInExtras;
  youtube?: YouTubeExtras;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isoOrUndef = (v: unknown) => {
  if (typeof v !== "string" || !v) return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
};
const httpUrl = (v: unknown) => {
  const s = str(v, 500);
  return /^https?:\/\/\S+$/i.test(s) ? s : undefined;
};

export class ExtrasError extends Error {}

export function parseExtras(raw: unknown): PostExtras {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  const out: PostExtras = {};

  const ig = body.instagram;
  if (ig) {
    const tags = (Array.isArray(ig.userTags) ? ig.userTags : [])
      .map((t: unknown) => t as Record<string, unknown>)
      .map((t) => ({ username: str(t?.username, 30).replace(/^@/, ""), x: Math.min(1, Math.max(0, Number(t?.x) || 0.5)), y: Math.min(1, Math.max(0, Number(t?.y) || 0.5)) }))
      .filter((t) => /^[A-Za-z0-9._]{1,30}$/.test(t.username))
      .slice(0, 20);
    const locationId = str(ig.locationId, 40);
    out.instagram = {
      ...(tags.length ? { userTags: tags } : {}),
      ...(/^\d{5,30}$/.test(locationId) ? { locationId, locationName: str(ig.locationName, 120) || undefined } : {}),
      shareToFeed: ig.shareToFeed !== false,
    };
  }

  const g = body.google;
  if (g && (g.type === "OFFER" || g.type === "EVENT")) {
    const type = g.type as GooglePostType;
    const title = str(g.title, 58);
    const startAt = isoOrUndef(g.startAt);
    const endAt = isoOrUndef(g.endAt);
    if (!title) throw new ExtrasError(type === "OFFER" ? "Dê um título para a oferta do Google." : "Dê um título para o evento do Google.");
    if (!startAt || !endAt) throw new ExtrasError("Informe o início e o fim no Google (oferta e evento precisam de datas).");
    if (new Date(endAt) <= new Date(startAt)) throw new ExtrasError("No Google, o fim precisa ser depois do início.");
    out.google = {
      type,
      title,
      startAt,
      endAt,
      ...(type === "OFFER" ? { couponCode: str(g.couponCode, 58) || undefined, redeemUrl: httpUrl(g.redeemUrl), terms: str(g.terms, 5000) || undefined } : {}),
    };
  }

  if (body.facebook?.asVideo === true) out.facebook = { asVideo: true };

  const li = body.linkedin;
  if (li?.poll && typeof li.poll === "object") {
    const poll = li.poll as Record<string, unknown>;
    const question = str(poll.question, 140);
    const options = (Array.isArray(poll.options) ? poll.options : []).map((o) => str(o, 30)).filter(Boolean).slice(0, 4);
    const duration = (LINKEDIN_POLL_DURATIONS as readonly string[]).includes(String(poll.duration)) ? (poll.duration as LinkedInPollDuration) : "SEVEN_DAYS";
    if (question || options.length) {
      if (!question) throw new ExtrasError("Escreva a pergunta da enquete do LinkedIn.");
      if (options.length < 2) throw new ExtrasError("A enquete do LinkedIn precisa de 2 a 4 opções.");
      out.linkedin = { poll: { question, options, duration } };
    }
  }
  const docTitle = str(li?.documentTitle, 100);
  if (docTitle) out.linkedin = { ...(out.linkedin ?? {}), documentTitle: docTitle };

  const yt = body.youtube;
  if (yt) {
    const playlistId = str(yt.playlistId, 64);
    const yto: YouTubeExtras = {};
    if (/^[A-Za-z0-9_-]{10,64}$/.test(playlistId)) Object.assign(yto, { playlistId, playlistName: str(yt.playlistName, 150) || undefined });
    if ((YT_PRIVACY_VALUES as readonly string[]).includes(String(yt.privacy))) yto.privacy = yt.privacy as YouTubeExtras["privacy"];
    if (yt.synthetic === true) yto.synthetic = true;
    const categoryId = str(yt.categoryId, 4);
    if (/^\d{1,3}$/.test(categoryId)) yto.categoryId = categoryId;
    if (Array.isArray(yt.tags)) {
      // O YouTube aceita até 500 caracteres somando as tags.
      const tags: string[] = [];
      let total = 0;
      for (const t of yt.tags) {
        const tag = str(t, 100).replace(/[<>]/g, "");
        if (!tag || total + tag.length > 500) continue;
        tags.push(tag);
        total += tag.length + 1;
      }
      if (tags.length) yto.tags = tags;
    }
    if (yt.notify === false) yto.notify = false;
    if (Object.keys(yto).length) out.youtube = yto;
  }
  const tt = body.tiktok;
  if (tt) {
    const privacy = String(tt.privacy ?? "");
    if (!(TIKTOK_PRIVACY_VALUES as readonly string[]).includes(privacy)) throw new ExtrasError("Escolha quem pode ver o vídeo no TikTok.");
    const brandContent = tt.brandContent === true;
    if (brandContent && privacy === "SELF_ONLY") throw new ExtrasError("No TikTok, conteúdo de marca não pode ser privado (só eu).");
    out.tiktok = {
      privacy: privacy as TikTokExtras["privacy"],
      allowComment: tt.allowComment === true,
      allowDuet: tt.allowDuet === true,
      allowStitch: tt.allowStitch === true,
      brandOrganic: tt.brandOrganic === true,
      brandContent,
      aigc: tt.aigc === true,
      coverMs: Number.isFinite(Number(tt.coverMs)) && tt.coverMs !== null && tt.coverMs !== "" ? Math.max(0, Math.round(Number(tt.coverMs))) : null,
      title: str(tt.title, 90) || undefined,
      photoCoverIndex: Number.isInteger(tt.photoCoverIndex) ? Math.min(34, Math.max(0, Number(tt.photoCoverIndex))) : 0,
      autoMusic: tt.autoMusic !== false,
      draft: tt.draft === true,
    };
  }
  return out;
}

const KEY_OF = { FACEBOOK: "facebook", INSTAGRAM: "instagram", GOOGLE_BUSINESS: "google", LINKEDIN: "linkedin", YOUTUBE: "youtube", TIKTOK: "tiktok" } as const;

/** Parte dos extras de uma rede (null se não houver). */
export function extrasFor(platform: string, extras: PostExtras): Prisma.InputJsonValue | null {
  const key = KEY_OF[platform as keyof typeof KEY_OF];
  if (!key || !extras[key]) return null;
  return { [key]: extras[key] } as unknown as Prisma.InputJsonValue;
}

/** Grava os extras nos posts recém-agendados (cada um só com a parte da própria rede). */
export async function applyExtras(ids: string[], raw: unknown): Promise<void> {
  if (!ids.length || raw === undefined) return;
  const extras = parseExtras(raw);
  const posts = await prisma.socialPost.findMany({ where: { id: { in: ids } }, select: { id: true, platform: true, format: true } });
  for (const p of posts) {
    let value = extrasFor(p.platform, extras);
    // Story não aceita marcação nem local pela API; Reels no feed só vale para Reels.
    if (p.platform === "INSTAGRAM" && p.format === "STORY") value = null;
    await prisma.socialPost.update({ where: { id: p.id }, data: { extras: value ?? Prisma.DbNull } });
  }
}

export function readExtras(value: unknown): PostExtras {
  return value && typeof value === "object" ? (value as PostExtras) : {};
}

/** Data/hora ISO → partes no fuso de Brasília (o Google pede data e hora separadas, sem fuso). */
export function spParts(iso: string) {
  const d = new Date(new Date(iso).getTime() - 3 * 3600_000);
  return { date: { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }, time: { hours: d.getUTCHours(), minutes: d.getUTCMinutes(), seconds: 0, nanos: 0 } };
}
