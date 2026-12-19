import { createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "@zenite-mkt/db";
import { getAppBaseUrl } from "@/lib/meta-ads";
import { decryptSecret, encryptSecret } from "@/lib/crypto-secrets";
import { raiseSystemAlert, resolveSystemAlert } from "@/lib/system-alerts";

/**
 * TikTok (Login Kit + Content Posting API + Display API), 2026-12-18.
 * O access token dura 24 h; o refresh token, cerca de 1 ano, e pode ser trocado a cada renovação.
 * Guardamos só o refresh token (cifrado em accessTokenEnc) e renovamos o access token na hora de usar.
 */
export const TIKTOK_SCOPES = ["user.info.basic", "user.info.profile", "user.info.stats", "video.list", "video.publish", "video.upload"] as const;
const API = "https://open.tiktokapis.com/v2";

function requireEnv(name: "TIKTOK_CLIENT_KEY" | "TIKTOK_CLIENT_SECRET"): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} não configurada.`);
  return value;
}

export const tiktokConfigured = () => !!process.env.TIKTOK_CLIENT_KEY?.trim() && !!process.env.TIKTOK_CLIENT_SECRET?.trim();

export function getTikTokRedirectUri(): string {
  return `${getAppBaseUrl()}/api/social/tiktok/callback`;
}

export function buildTikTokAuthorizeUrl(state: string): string {
  const url = new URL("https://www.tiktok.com/v2/auth/authorize/");
  url.searchParams.set("client_key", requireEnv("TIKTOK_CLIENT_KEY"));
  url.searchParams.set("scope", TIKTOK_SCOPES.join(","));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", getTikTokRedirectUri());
  url.searchParams.set("state", state);
  return url.toString();
}

export class TikTokApiError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

type TokenResponse = { access_token: string; expires_in: number; open_id: string; refresh_token: string; refresh_expires_in: number; scope: string };

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(`${API}/oauth/token/`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "cache-control": "no-cache" },
    body: new URLSearchParams({ client_key: requireEnv("TIKTOK_CLIENT_KEY"), client_secret: requireEnv("TIKTOK_CLIENT_SECRET"), ...params }),
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await res.json().catch(() => null)) as (Partial<TokenResponse> & { error?: string; error_description?: string }) | null;
  if (!res.ok || !data?.access_token) throw new TikTokApiError(data?.error_description || data?.error || `TikTok respondeu ${res.status}`, data?.error);
  return data as TokenResponse;
}

export const exchangeTikTokCode = (code: string) => tokenRequest({ code, grant_type: "authorization_code", redirect_uri: getTikTokRedirectUri() });
export const refreshTikTokToken = (refreshToken: string) => tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });

/** GET/POST na API v2 com o envelope { data, error: { code, message } }. */
export async function tiktokApi<T>(token: string, path: string, init: { method?: "GET" | "POST"; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${token}`, ...(init.method === "POST" ? { "content-type": "application/json; charset=UTF-8" } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => null)) as { data?: T; error?: { code?: string; message?: string } } | null;
  const code = json?.error?.code;
  if (!res.ok || (code && code !== "ok")) {
    console.error("[tiktok]", path, res.status, JSON.stringify(json?.error ?? null));
    if (code === "unaudited_client_can_only_post_to_private_accounts") {
      throw new TikTokApiError("enquanto o app não é aprovado pelo TikTok, a conta precisa estar como privada no app do TikTok (Configurações > Privacidade > Conta privada).", code);
    }
    throw new TikTokApiError(`${json?.error?.message || `TikTok respondeu ${res.status}`}${code ? ` (${code})` : ""}`, code);
  }
  return json!.data as T;
}

export type TikTokUser = { openId: string; name: string; username: string | null; pictureUrl: string | null; followers: number | null; likes: number | null; videos: number | null };

export async function fetchTikTokUser(token: string): Promise<TikTokUser> {
  const fields = "open_id,avatar_url,display_name,username,follower_count,likes_count,video_count";
  const data = await tiktokApi<{ user: { open_id: string; avatar_url?: string; display_name?: string; username?: string; follower_count?: number; likes_count?: number; video_count?: number } }>(token, `/user/info/?fields=${fields}`);
  const u = data.user;
  return {
    openId: u.open_id,
    name: u.display_name || u.username || "TikTok",
    username: u.username ?? null,
    pictureUrl: u.avatar_url ?? null,
    followers: u.follower_count ?? null,
    likes: u.likes_count ?? null,
    videos: u.video_count ?? null,
  };
}

/** Revoga o acesso no próprio TikTok (ao desconectar). Falha não impede desconectar aqui. */
export async function revokeTikTokToken(refreshTokenEnc: string): Promise<void> {
  if (!refreshTokenEnc) return;
  try {
    const { access_token } = await refreshTikTokToken(decryptSecret(refreshTokenEnc));
    await fetch(`${API}/oauth/revoke/`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_key: requireEnv("TIKTOK_CLIENT_KEY"), client_secret: requireEnv("TIKTOK_CLIENT_SECRET"), token: access_token }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    // token já inválido: nada a revogar
  }
}

/**
 * Access token válido da conexão: renova pelo refresh token e grava o refresh novo quando o TikTok trocar.
 * Falha marca a conexão com erro (a tela pede para reconectar).
 */
export async function getTikTokAccessToken(connectionId: string): Promise<string> {
  const connection = await prisma.socialConnection.findUnique({ where: { id: connectionId }, select: { id: true, agencyId: true, clientId: true, accessTokenEnc: true, platform: true, status: true, client: { select: { name: true } } } });
  if (!connection || connection.platform !== "TIKTOK" || !connection.accessTokenEnc) throw new TikTokApiError("Conta do TikTok não conectada.");
  try {
    const current = decryptSecret(connection.accessTokenEnc);
    const token = await refreshTikTokToken(current);
    if (token.refresh_token && token.refresh_token !== current) {
      await prisma.socialConnection.update({
        where: { id: connection.id },
        data: { accessTokenEnc: encryptSecret(token.refresh_token), tokenExpiresAt: new Date(Date.now() + token.refresh_expires_in * 1000), status: "ACTIVE", lastError: null },
      });
    }
    if (connection.status === "ERROR") {
      await prisma.socialConnection.update({ where: { id: connection.id }, data: { status: "ACTIVE", lastError: null } });
      await resolveSystemAlert(connection.agencyId, `social:connection:${connection.id}`);
    }
    return token.access_token;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha ao renovar o acesso.";
    await prisma.socialConnection.update({ where: { id: connection.id }, data: { status: "ERROR", lastError: `Reconecte o TikTok: ${message}`.slice(0, 500) } });
    await raiseSystemAlert({
      agencyId: connection.agencyId,
      key: `social:connection:${connection.id}`,
      category: "INTEGRATION",
      severity: "CRITICAL",
      title: `TikTok de ${connection.client.name} desconectado`,
      detail: `O acesso à conta do TikTok expirou ou foi removido (${message}). Publicações e dados desse perfil param até reconectar no perfil do cliente.`,
      href: `/clientes/${connection.clientId}#redes`,
    });
    throw error;
  }
}

// ---------- Publicação (Content Posting API, Direct Post) ----------

export const TIKTOK_PRIVACY = ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"] as const;
export type TikTokPrivacy = (typeof TIKTOK_PRIVACY)[number];

export type TikTokCreatorInfo = {
  nickname: string;
  username: string;
  avatarUrl: string | null;
  privacyOptions: TikTokPrivacy[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxDurationSec: number;
};

/** Dados que o TikTok exige mostrar antes de postar (nome, opções de privacidade, interações liberadas). */
export async function fetchTikTokCreatorInfo(token: string): Promise<TikTokCreatorInfo> {
  const d = await tiktokApi<{
    creator_avatar_url?: string;
    creator_username?: string;
    creator_nickname?: string;
    privacy_level_options?: string[];
    comment_disabled?: boolean;
    duet_disabled?: boolean;
    stitch_disabled?: boolean;
    max_video_post_duration_sec?: number;
  }>(token, "/post/publish/creator_info/query/", { method: "POST" });
  return {
    nickname: d.creator_nickname || d.creator_username || "TikTok",
    username: d.creator_username ?? "",
    avatarUrl: d.creator_avatar_url ?? null,
    privacyOptions: (d.privacy_level_options ?? []).filter((p): p is TikTokPrivacy => (TIKTOK_PRIVACY as readonly string[]).includes(p)),
    commentDisabled: !!d.comment_disabled,
    duetDisabled: !!d.duet_disabled,
    stitchDisabled: !!d.stitch_disabled,
    maxDurationSec: d.max_video_post_duration_sec ?? 600,
  };
}

export type TikTokPostSettings = {
  privacy: TikTokPrivacy;
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  /** Divulgação comercial: "Sua marca" (conteúdo promocional próprio). */
  brandOrganic: boolean;
  /** Divulgação comercial: "Conteúdo de marca" (parceria paga com terceiro). Não pode ser privado. */
  brandContent: boolean;
  aigc?: boolean;
  coverMs?: number | null;
  title?: string;
  photoCoverIndex?: number;
  autoMusic?: boolean;
  draft?: boolean;
};

const MB = 1024 * 1024;
/** Partes de 10 MB; abaixo disso vai inteiro. A última parte absorve o resto (até 20 MB, o TikTok aceita até 128). */
export function tiktokChunks(size: number): { chunkSize: number; count: number; ranges: [number, number][] } {
  const chunkSize = size <= 10 * MB ? size : 10 * MB;
  const count = Math.max(1, Math.floor(size / chunkSize));
  const ranges: [number, number][] = [];
  for (let i = 0; i < count; i++) ranges.push([i * chunkSize, i === count - 1 ? size - 1 : (i + 1) * chunkSize - 1]);
  return { chunkSize, count, ranges };
}

/** Status do envio: PUBLISH_COMPLETE devolve o id do vídeo (só quando o post é público). */
export async function fetchTikTokPublishStatus(token: string, publishId: string) {
  return tiktokApi<{ status: string; fail_reason?: string; publicaly_available_post_id?: (string | number)[] }>(token, "/post/publish/status/fetch/", {
    method: "POST",
    body: { publish_id: publishId },
  });
}

/**
 * Envia o vídeo (FILE_UPLOAD em partes) e devolve o publish_id. O TikTok processa depois:
 * acompanhar com fetchTikTokPublishStatus.
 */
export async function uploadTikTokVideo(input: { token: string; videoUrl: string; caption: string; settings: TikTokPostSettings; coverOffsetMs: number | null }): Promise<string> {
  const source = await fetch(input.videoUrl, { signal: AbortSignal.timeout(120_000) });
  if (!source.ok) throw new Error(`Não foi possível baixar o vídeo (${source.status}).`);
  const bytes = new Uint8Array(await source.arrayBuffer());
  const { chunkSize, count, ranges } = tiktokChunks(bytes.length);
  const s = input.settings;
  const cover = s.coverMs ?? input.coverOffsetMs;
  const sourceInfo = { source: "FILE_UPLOAD", video_size: bytes.length, chunk_size: chunkSize, total_chunk_count: count };
  // Rascunho: o vídeo cai nas notificações do app, onde a pessoa escolhe som, efeitos e publica.
  const init = s.draft
    ? await tiktokApi<{ publish_id: string; upload_url: string }>(input.token, "/post/publish/inbox/video/init/", { method: "POST", body: { source_info: sourceInfo } })
    : await tiktokApi<{ publish_id: string; upload_url: string }>(input.token, "/post/publish/video/init/", {
    method: "POST",
    body: {
      post_info: {
        title: input.caption.slice(0, 2200),
        privacy_level: s.privacy,
        disable_comment: !s.allowComment,
        disable_duet: !s.allowDuet,
        disable_stitch: !s.allowStitch,
        ...(cover != null ? { video_cover_timestamp_ms: cover } : {}),
        brand_organic_toggle: s.brandOrganic,
        brand_content_toggle: s.brandContent,
        is_aigc: !!s.aigc,
      },
      source_info: sourceInfo,
    },
  });
  for (const [first, last] of ranges) {
    const put = await fetch(init.upload_url, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4", "Content-Range": `bytes ${first}-${last}/${bytes.length}` },
      body: bytes.slice(first, last + 1),
      signal: AbortSignal.timeout(120_000),
    });
    if (!put.ok) throw new TikTokApiError(`O envio do vídeo falhou (parte ${first}-${last}, ${put.status}).`);
  }
  return init.publish_id;
}

export function tiktokPermalink(username: string | null, postId: string | null): string | null {
  return username && postId ? `https://www.tiktok.com/@${username}/video/${postId}` : null;
}

// ---------- Fotos (PULL_FROM_URL: o TikTok baixa de um domínio verificado, hubzenite.com.br) ----------

function mediaSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET não configurada.");
  return secret;
}
const mediaSig = (url: string) => createHmac("sha256", mediaSecret()).update(`tiktok-media:${url}`).digest("base64url");

/** Endereço no portal que repassa a imagem (a URL assinada do R2/Drive não é de domínio verificado). */
export function tiktokMediaProxyUrl(sourceUrl: string, index: number): string {
  const u = Buffer.from(sourceUrl).toString("base64url");
  return `${getAppBaseUrl()}/api/public/tiktok-media/foto-${index + 1}.jpg?u=${u}&s=${mediaSig(sourceUrl)}`;
}

export function readTikTokMediaProxy(u: string | null, s: string | null): string | null {
  if (!u || !s) return null;
  const url = Buffer.from(u, "base64url").toString();
  const expected = Buffer.from(mediaSig(url));
  const got = Buffer.from(s);
  return expected.length === got.length && timingSafeEqual(expected, got) ? url : null;
}

/** Publica fotos (1 a 35; PNG vira JPG no repasse). Devolve o publish_id; acompanhar com fetchTikTokPublishStatus. */
export async function publishTikTokPhotos(input: { token: string; imageUrls: string[]; caption: string; settings: TikTokPostSettings }): Promise<string> {
  const s = input.settings;
  const init = await tiktokApi<{ publish_id: string }>(input.token, "/post/publish/content/init/", {
    method: "POST",
    body: {
      post_info: s.draft
        ? { ...(s.title ? { title: s.title } : {}), description: input.caption.slice(0, 4000) }
        : {
            ...(s.title ? { title: s.title } : {}),
            description: input.caption.slice(0, 4000),
            privacy_level: s.privacy,
            disable_comment: !s.allowComment,
            auto_add_music: s.autoMusic !== false,
            brand_organic_toggle: s.brandOrganic,
            brand_content_toggle: s.brandContent,
          },
      source_info: {
        source: "PULL_FROM_URL",
        photo_cover_index: Math.min(input.imageUrls.length - 1, Math.max(0, s.photoCoverIndex ?? 0)),
        photo_images: input.imageUrls.map((url, i) => tiktokMediaProxyUrl(url, i)),
      },
      post_mode: s.draft ? "MEDIA_UPLOAD" : "DIRECT_POST",
      media_type: "PHOTO",
    },
  });
  return init.publish_id;
}
