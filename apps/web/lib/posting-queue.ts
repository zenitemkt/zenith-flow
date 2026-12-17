import { prisma, type SocialPlatform } from "@zenite-mkt/db";

/** Fila por horários fixos: cada rede do cliente tem dias da semana (0 = domingo) e horas "HH:MM" (Brasília). */
export type QueueConfig = { platform: SocialPlatform; weekdays: number[]; times: string[] };

/** Quanto à frente a fila procura horário livre; passou disso, avisa que a fila acabou. */
export const QUEUE_HORIZON_DAYS = 30;
/** Post da mesma rede a menos disso de um horário da fila ocupa esse horário. */
const OCCUPIED_WINDOW_MS = 30 * 60_000;
/** Horário que começa em menos disso não serve (não dá tempo de subir e processar). */
const MIN_LEAD_MS = 10 * 60_000;
const DAY_MS = 86_400_000;
const SP_OFFSET_MS = 3 * 3_600_000;

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Valida e normaliza a configuração vinda do formulário. Rede sem dia ou sem hora = fila desligada. */
export function cleanQueue(weekdays: unknown, times: unknown): { weekdays: number[]; times: string[] } {
  const days = Array.isArray(weekdays) ? [...new Set(weekdays.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
  const hours = Array.isArray(times) ? [...new Set(times.filter((t): t is string => typeof t === "string" && TIME_RE.test(t.trim())).map((t) => t.trim()))].sort() : [];
  return { weekdays: days, times: hours };
}

export const queueActive = (q: Pick<QueueConfig, "weekdays" | "times"> | null | undefined) => !!q && q.weekdays.length > 0 && q.times.length > 0;

/** Horários da fila de `from` até `from + days`, em ordem. */
export function queueSlots(q: Pick<QueueConfig, "weekdays" | "times">, from: Date, days = QUEUE_HORIZON_DAYS): Date[] {
  if (!queueActive(q)) return [];
  const out: Date[] = [];
  const startSP = new Date(from.getTime() - SP_OFFSET_MS);
  const base = Date.UTC(startSP.getUTCFullYear(), startSP.getUTCMonth(), startSP.getUTCDate());
  for (let i = 0; i <= days; i++) {
    const day = new Date(base + i * DAY_MS);
    if (!q.weekdays.includes(day.getUTCDay())) continue;
    for (const t of q.times) {
      const [h, m] = t.split(":").map(Number);
      const at = new Date(day.getTime() + (h! * 60 + m!) * 60_000 + SP_OFFSET_MS);
      if (at.getTime() >= from.getTime() + MIN_LEAD_MS && at.getTime() <= from.getTime() + days * DAY_MS) out.push(at);
    }
  }
  return out;
}

/** Próximos `count` horários sem post daquela rede. */
export function freeSlots(q: Pick<QueueConfig, "weekdays" | "times">, occupied: Date[], from: Date, count = 1): Date[] {
  const busy = occupied.map((d) => d.getTime());
  return queueSlots(q, from)
    .filter((s) => !busy.some((b) => Math.abs(b - s.getTime()) < OCCUPIED_WINDOW_MS))
    .slice(0, count);
}

export async function loadQueues(clientId: string): Promise<QueueConfig[]> {
  const rows = await prisma.postingQueue.findMany({ where: { clientId }, select: { platform: true, weekdays: true, times: true } });
  return rows.filter(queueActive);
}

/**
 * Próximos horários livres por rede (só redes com fila cadastrada). Post cancelado ou apagado não ocupa;
 * `null` = a fila daquela rede não tem horário livre nos próximos 30 dias.
 */
export async function nextQueueSlots(clientId: string, platforms?: SocialPlatform[], count = 1, now = new Date()): Promise<Partial<Record<SocialPlatform, Date[]>>> {
  const queues = (await loadQueues(clientId)).filter((q) => !platforms || platforms.includes(q.platform));
  if (!queues.length) return {};
  const posts = await prisma.socialPost.findMany({
    where: {
      clientId,
      platform: { in: queues.map((q) => q.platform) },
      status: { not: "CANCELED" },
      publishAt: { gte: new Date(now.getTime() - OCCUPIED_WINDOW_MS), lte: new Date(now.getTime() + (QUEUE_HORIZON_DAYS + 1) * DAY_MS) },
    },
    select: { platform: true, publishAt: true },
  });
  return Object.fromEntries(
    queues.map((q) => [q.platform, freeSlots(q, posts.filter((p) => p.platform === q.platform).map((p) => p.publishAt), now, count)]),
  );
}
