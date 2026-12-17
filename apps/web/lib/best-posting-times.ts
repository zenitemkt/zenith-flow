import { getCache } from "@vercel/functions";
import { prisma } from "@zenite-mkt/db";
import { decryptSecret } from "@/lib/crypto-secrets";
import { META_GRAPH_API_VERSION } from "@/lib/meta-ads";

/**
 * Melhor horário para publicar: mapa 7 dias × 24 horas (horário de Brasília) com nota de 0 a 100.
 * Instagram: seguidores online por hora (Meta, últimos 30 dias, perfis com 100+ seguidores) somados
 * ao engajamento dos últimos posts. Facebook: só o engajamento dos últimos posts da Página.
 * Só sugere: quem escolhe o horário é a pessoa. Cache de 7 dias por conexão.
 */
export interface AccountBestTimes {
  platform: "INSTAGRAM" | "FACEBOOK";
  /** grid[dia 0=domingo][hora 0-23], 0 a 100. */
  grid: number[][];
  top: { weekday: number; hour: number; score: number }[];
  sources: string[];
  postsAnalyzed: number;
  updatedAt: string;
}

const GRAPH = `https://graph.facebook.com/${META_GRAPH_API_VERSION}`;
const CACHE_TTL_S = 7 * 24 * 3600;
const MIN_POSTS = 8;

async function graphGet<T>(path: string, params: Record<string, string>): Promise<T> {
  const url = new URL(`${GRAPH}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { cache: "no-store" });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error((body as { error?: { message?: string } } | null)?.error?.message ?? "Erro na Meta.");
  return body as T;
}

const emptyGrid = () => Array.from({ length: 7 }, () => Array<number>(24).fill(0));

/** Melhor hora (7h-23h) de um dia da semana no mapa; null sem dado. */
export function bestHourOf(grid: number[][], weekday: number): number | null {
  const row = grid[weekday] ?? [];
  let best: number | null = null;
  for (let h = 7; h < 24; h++) if ((row[h] ?? 0) > 0 && (best === null || row[h]! > row[best]!)) best = h;
  return best;
}

/** Dia da semana e hora em Brasília (UTC-3, sem horário de verão). */
export function spSlot(date: Date): { weekday: number; hour: number } {
  const sp = new Date(date.getTime() - 3 * 3600_000);
  return { weekday: sp.getUTCDay(), hour: sp.getUTCHours() };
}

/** Normaliza para 0-100 e espalha cada valor um pouco para as horas vizinhas (poucos posts ficam menos "pontudos"). */
export function normalizeGrid(raw: number[][], smooth = true): number[][] {
  const g = smooth
    ? raw.map((row) => row.map((v, h) => v + 0.5 * (row[(h + 23) % 24]! + row[(h + 1) % 24]!)))
    : raw;
  const max = Math.max(0, ...g.flat());
  return g.map((row) => row.map((v) => (max ? Math.round((v / max) * 100) : 0)));
}

/** Engajamento médio por faixa: cada post soma (curtidas + 2×comentários) no seu horário; média por posts no horário. */
export function engagementGrid(posts: { at: Date; likes: number; comments: number }[]): number[][] {
  const sum = emptyGrid();
  const count = emptyGrid();
  for (const p of posts) {
    const { weekday, hour } = spSlot(p.at);
    sum[weekday]![hour]! += p.likes + 2 * p.comments;
    count[weekday]![hour]! += 1;
  }
  return sum.map((row, d) => row.map((v, h) => (count[d]![h] ? v / count[d]![h]! : 0)));
}

export function combineGrids(online: number[][] | null, engagement: number[][] | null): number[][] {
  const a = online ? normalizeGrid(online, false) : null;
  const b = engagement ? normalizeGrid(engagement) : null;
  if (a && b) return normalizeGrid(a.map((row, d) => row.map((v, h) => 0.6 * v + 0.4 * b[d]![h]!)), false);
  return a ?? b ?? emptyGrid();
}

export function topSlots(grid: number[][], n = 3): AccountBestTimes["top"] {
  const all = grid.flatMap((row, weekday) => row.map((score, hour) => ({ weekday, hour, score })));
  // Madrugada (0h-6h) fica de fora: quase nunca é o horário que alguém quer agendar.
  return all.filter((s) => s.score > 0 && s.hour >= 7).sort((a, b) => b.score - a.score).slice(0, n);
}

async function instagramOnline(igId: string, token: string): Promise<number[][] | null> {
  // online_followers: um valor por dia, com { "0": n, ..., "23": n } em horário do Pacífico (UTC-8/-7).
  const res = await graphGet<{ data?: { values?: { value?: Record<string, number>; end_time?: string }[] }[] }>(`/${igId}/insights`, { metric: "online_followers", period: "lifetime", access_token: token }).catch(() => null);
  const values = res?.data?.[0]?.values ?? [];
  const grid = emptyGrid();
  let any = false;
  for (const v of values) {
    if (!v.value || !v.end_time) continue;
    const dayStartUtc = new Date(v.end_time).getTime() - 24 * 3600_000;
    for (const [hourStr, n] of Object.entries(v.value)) {
      const { weekday, hour } = spSlot(new Date(dayStartUtc + Number(hourStr) * 3600_000));
      grid[weekday]![hour]! += n;
      if (n) any = true;
    }
  }
  return any ? grid : null;
}

async function instagramPosts(igId: string, token: string) {
  const res = await graphGet<{ data?: { timestamp: string; like_count?: number; comments_count?: number }[] }>(`/${igId}/media`, { fields: "timestamp,like_count,comments_count", limit: "60", access_token: token }).catch(() => null);
  return (res?.data ?? []).map((m) => ({ at: new Date(m.timestamp), likes: m.like_count ?? 0, comments: m.comments_count ?? 0 }));
}

async function facebookPosts(pageId: string, token: string) {
  const res = await graphGet<{ data?: { created_time: string; reactions?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } } }[] }>(`/${pageId}/posts`, {
    fields: "created_time,reactions.summary(true).limit(0),comments.summary(true).limit(0)",
    limit: "60",
    access_token: token,
  }).catch(() => null);
  return (res?.data ?? []).map((p) => ({ at: new Date(p.created_time), likes: p.reactions?.summary?.total_count ?? 0, comments: p.comments?.summary?.total_count ?? 0 }));
}

export async function getBestTimes(clientId: string, platform: "INSTAGRAM" | "FACEBOOK", force = false): Promise<AccountBestTimes | null> {
  const connection = await prisma.socialConnection.findFirst({
    where: { clientId, platform, status: { not: "REVOKED" } },
    select: { id: true, externalId: true, accessTokenEnc: true },
  });
  if (!connection?.accessTokenEnc) return null;
  const cache = getCache({ namespace: "zenite" });
  const key = `best-times:v1:${connection.id}`;
  if (!force) {
    const hit = (await cache.get(key).catch(() => null)) as AccountBestTimes | null;
    if (hit) return hit;
  }
  const token = decryptSecret(connection.accessTokenEnc);
  const sources: string[] = [];
  let online: number[][] | null = null;
  let posts: { at: Date; likes: number; comments: number }[] = [];
  if (platform === "INSTAGRAM") {
    [online, posts] = await Promise.all([instagramOnline(connection.externalId, token), instagramPosts(connection.externalId, token)]);
    if (online) sources.push("seguidores online por hora (Meta, últimos 30 dias)");
  } else {
    posts = await facebookPosts(connection.externalId, token);
  }
  const usePosts = posts.length >= MIN_POSTS;
  if (usePosts) sources.push(`engajamento dos últimos ${posts.length} posts`);
  if (!online && !usePosts) return { platform, grid: emptyGrid(), top: [], sources: [], postsAnalyzed: posts.length, updatedAt: new Date().toISOString() };
  const grid = combineGrids(online, usePosts ? engagementGrid(posts) : null);
  const result: AccountBestTimes = { platform, grid, top: topSlots(grid), sources, postsAnalyzed: posts.length, updatedAt: new Date().toISOString() };
  await cache.set(key, result, { ttl: CACHE_TTL_S }).catch(() => {});
  return result;
}
