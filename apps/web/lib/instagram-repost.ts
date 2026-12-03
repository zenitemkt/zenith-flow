import { META_GRAPH_API_VERSION } from "@/lib/meta-ads";

/**
 * Vídeos já publicados no Instagram do cliente (feitos pelo sistema ou não), para
 * reaproveitar no YouTube Shorts. Lê direto da Graph API com o token da Página.
 */
const GRAPH = `https://graph.facebook.com/${META_GRAPH_API_VERSION}`;
export const REPOST_AUDIT_ACTION = "social.repost_instagram_youtube";

export interface InstagramVideo {
  id: string;
  caption: string;
  thumbnailUrl: string | null;
  permalink: string | null;
  timestamp: string;
}

interface RawMedia {
  id: string;
  caption?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  owner?: { id: string };
}

async function graph<T>(path: string, token: string, params: Record<string, string>): Promise<T> {
  const url = new URL(path.startsWith("https://") ? path : `${GRAPH}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("access_token", token);
  const response = await fetch(url, { cache: "no-store" });
  const body = (await response.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!response.ok || !body) throw new Error(body?.error?.message ?? "Não foi possível ler o Instagram.");
  return body;
}

/** Até 60 vídeos mais recentes (Reels e vídeos do feed). */
export async function listInstagramVideos(igUserId: string, token: string): Promise<InstagramVideo[]> {
  const out: InstagramVideo[] = [];
  let next: string | null = `/${igUserId}/media`;
  let params: Record<string, string> = { fields: "id,caption,media_type,thumbnail_url,permalink,timestamp", limit: "50" };
  for (let page = 0; next && page < 4 && out.length < 60; page++) {
    const body: { data?: RawMedia[]; paging?: { next?: string } } = await graph(next, token, params);
    for (const m of body.data ?? []) {
      if (m.media_type !== "VIDEO") continue;
      out.push({ id: m.id, caption: m.caption ?? "", thumbnailUrl: m.thumbnail_url ?? null, permalink: m.permalink ?? null, timestamp: m.timestamp ?? "" });
    }
    next = body.paging?.next ?? null;
    params = {};
  }
  return out.slice(0, 60);
}

/** Um vídeo do perfil, com a URL do arquivo (expira em poucas horas: baixar na hora). */
export async function getInstagramVideo(igUserId: string, token: string, mediaId: string) {
  const m = await graph<RawMedia>(`/${mediaId}`, token, { fields: "id,caption,media_type,media_url,permalink,owner" });
  if (m.owner?.id && m.owner.id !== igUserId) throw new Error("Este vídeo não é do Instagram deste cliente.");
  if (m.media_type !== "VIDEO" || !m.media_url) throw new Error("Esta publicação do Instagram não é um vídeo.");
  return { id: m.id, caption: m.caption ?? "", mediaUrl: m.media_url, permalink: m.permalink ?? null };
}
