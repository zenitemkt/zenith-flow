import { prisma } from "@zenite-mkt/db";
import { engagementOf } from "@/lib/competitor-analytics";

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
}

const MIN_POSTS_PER_SLOT = 2;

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
  const own = await prisma.competitor.findFirst({
    where: { agencyId, clientId, isOwn: true },
    select: { igUsername: true, posts: { select: { timestamp: true, likeCount: true, commentsCount: true }, orderBy: { timestamp: "desc" }, take: 200 } },
  });
  if (!own || !own.posts.length) return null;
  return { bestHourByWeekday: bestHoursFromPosts(own.posts), postsAnalyzed: own.posts.length, username: own.igUsername };
}
