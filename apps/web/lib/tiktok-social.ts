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
    headers: { authorization: `Bearer ${token}`, ...(init.body !== undefined ? { "content-type": "application/json; charset=UTF-8" } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => null)) as { data?: T; error?: { code?: string; message?: string } } | null;
  const code = json?.error?.code;
  if (!res.ok || (code && code !== "ok")) throw new TikTokApiError(json?.error?.message || `TikTok respondeu ${res.status}`, code);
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
