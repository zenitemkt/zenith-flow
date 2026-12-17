import { prisma } from "@zenite-mkt/db";
import { analyzeCompetitor, engagementOf } from "@/lib/competitor-analytics";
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

export async function getBestTimes(agencyId: string, clientId: string): Promise<AccountBestTimes | null> {
  const since = new Date(Date.now() - PERIOD_DAYS * 86_400_000);
  const own = await prisma.competitor.findFirst({
    where: { agencyId, clientId, isOwn: true },
    select: { igUsername: true, followers: true, posts: { where: { timestamp: { gte: since } } } },
  });
  if (!own || !own.posts.length) return null;
  const full = analyzeCompetitor(own.posts, own.followers, PERIOD_DAYS);
  return {
    bestHourByWeekday: bestHoursFromPosts(own.posts),
    postsAnalyzed: own.posts.length,
    username: own.igUsername,
    stats: { heatmap: full.heatmap, days: full.days, mostUsedSlots: full.mostUsedSlots, bestSlots: full.bestSlots },
    periodDays: PERIOD_DAYS,
  };
}
