import { getCache } from "@vercel/functions";
import { prisma } from "@zenite-mkt/db";
import { getInstagramOnlineGrid } from "@/lib/audience-online";
import { decryptSecret } from "@/lib/crypto-secrets";
import { META_GRAPH_API_VERSION } from "@/lib/meta-ads";
import { analyzeCompetitor, engagementOf, type AnalyticsPost } from "@/lib/competitor-analytics";
import type { PostingTimesStats } from "@/components/PostingTimesHeatmap";

/**
 * Melhor horário pelos dados da própria conta: usa os posts do perfil do cliente que a Análise de
 * Concorrentes já guarda (perfil marcado como "próprio"), com a mesma regra de lá: engajamento =
 * curtidas + comentários, média por dia e hora de Brasília, só horários com 2+ posts. Uma fonte só
 * para a mesma pergunta; sem perfil próprio cadastrado, o botão usa a pesquisa de mercado.
 */
export interface AccountBestTimes {
  /** Melhor hora (0-23) de cada dia da semana (0 = domingo); null sem dado suficiente. */
  bestHourByWeekday: (number | null)[];
  postsAnalyzed: number;
  username: string;
  /** Mesmos números do mapa "Dias e horários" da Análise de Concorrentes (90 dias). */
  stats: PostingTimesStats;
  periodDays: number;
  /** Seguidores online por dia/hora (só Instagram do próprio cliente). */
  online: number[][] | null;
  platform: "INSTAGRAM" | "FACEBOOK";
}

const MIN_POSTS_PER_SLOT = 2;
/** Período padrão da Análise de Concorrentes. */
const PERIOD_DAYS = 90;

/** Dia da semana e hora em Brasília (UTC-3, sem horário de verão), igual à Análise de Concorrentes. */
export function spSlot(date: Date): { weekday: number; hour: number } {
  const sp = new Date(date.getTime() - 3 * 3600_000);
  return { weekday: sp.getUTCDay(), hour: sp.getUTCHours() };
}

export function bestHoursFromPosts(posts: { timestamp: Date; likeCount: number | null; commentsCount: number | null }[]): (number | null)[] {
  const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => [] as number[]));
  for (const p of posts) {
    const { weekday, hour } = spSlot(p.timestamp);
    grid[weekday]![hour]!.push(engagementOf(p));
  }
  return grid.map((row) => {
    let best: number | null = null;
    let bestAvg = -1;
    row.forEach((list, hour) => {
      if (list.length < MIN_POSTS_PER_SLOT) return;
      const avg = list.reduce((a, b) => a + b, 0) / list.length;
      if (avg > bestAvg) {
        bestAvg = avg;
        best = hour;
      }
    });
    return best;
  });
}

function summarize(platform: "INSTAGRAM" | "FACEBOOK", username: string, posts: AnalyticsPost[], followers: number | null, online: number[][] | null): AccountBestTimes {
  const full = analyzeCompetitor(posts, followers, PERIOD_DAYS);
  return {
    platform,
    bestHourByWeekday: bestHoursFromPosts(posts),
    postsAnalyzed: posts.length,
    username,
    stats: { heatmap: full.heatmap, engagementHeatmap: full.engagementHeatmap, days: full.days, mostUsedSlots: full.mostUsedSlots, bestSlots: full.bestSlots },
    periodDays: PERIOD_DAYS,
    online,
  };
}

/** Posts da Página do Facebook do cliente nos últimos 90 dias (reações + comentários), cache de 6 h. */
async function facebookPagePosts(clientId: string): Promise<{ name: string; posts: AnalyticsPost[] } | null> {
  const connection = await prisma.socialConnection.findFirst({
    where: { clientId, platform: "FACEBOOK", status: { not: "REVOKED" } },
    select: { id: true, externalId: true, accessTokenEnc: true, name: true },
  });
  if (!connection?.accessTokenEnc) return null;
  const cache = getCache({ namespace: "zenite" });
  const key = `fb-page-posts:v1:${connection.id}`;
  const hit = (await cache.get(key).catch(() => null)) as { name: string; posts: (Omit<AnalyticsPost, "timestamp"> & { timestamp: string })[] } | null;
  if (hit) return { name: hit.name, posts: hit.posts.map((p) => ({ ...p, timestamp: new Date(p.timestamp) })) };

  const since = Math.floor((Date.now() - PERIOD_DAYS * 86_400_000) / 1000);
  const token = decryptSecret(connection.accessTokenEnc);
  const posts: AnalyticsPost[] = [];
  let next: string | null = `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${connection.externalId}/posts?${new URLSearchParams({
    fields: "id,created_time,message,permalink_url,reactions.summary(true).limit(0),comments.summary(true).limit(0)",
    since: String(since),
    limit: "100",
    access_token: token,
  })}`;
  for (let page = 0; next && page < 3; page++) {
    const res = await fetch(next, { cache: "no-store" });
    const body = (await res.json().catch(() => null)) as {
      data?: { id: string; created_time: string; message?: string; permalink_url?: string; reactions?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } } }[];
      paging?: { next?: string };
    } | null;
    if (!res.ok) break;
    for (const p of body?.data ?? []) {
      posts.push({
        id: p.id,
        timestamp: new Date(p.created_time),
        caption: p.message ?? null,
        mediaType: "FB_POST",
        mediaProductType: null,
        likeCount: p.reactions?.summary?.total_count ?? 0,
        commentsCount: p.comments?.summary?.total_count ?? 0,
        permalink: p.permalink_url ?? null,
        thumbnailUrl: null,
      });
    }
    next = body?.paging?.next ?? null;
  }
  const name = connection.name ?? "Página";
  await cache.set(key, { name, posts }, { ttl: 6 * 3600 }).catch(() => {});
  return { name, posts };
}

export async function getBestTimes(agencyId: string, clientId: string, platform: "INSTAGRAM" | "FACEBOOK" = "INSTAGRAM"): Promise<AccountBestTimes | null> {
  if (platform === "FACEBOOK") {
    const fb = await facebookPagePosts(clientId);
    if (!fb || !fb.posts.length) return null;
    return summarize("FACEBOOK", fb.name, fb.posts, null, null);
  }
  const since = new Date(Date.now() - PERIOD_DAYS * 86_400_000);
  const own = await prisma.competitor.findFirst({
    where: { agencyId, clientId, isOwn: true },
    select: { igUsername: true, followers: true, posts: { where: { timestamp: { gte: since } } } },
  });
  if (!own || !own.posts.length) return null;
  return summarize("INSTAGRAM", own.igUsername, own.posts, own.followers, await getInstagramOnlineGrid(clientId));
}
