import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { staffClientAccess } from "@/lib/channel-performance-access";
import { CHANNEL_METRICS, SINCE_METRIC, backfillHistory, isPerformancePlatform, snapshotChannels } from "@/lib/channel-metrics";

export const maxDuration = 300;

/** Atualiza agora os números dos canais do cliente. Body { history: true } busca os meses anteriores. */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const access = await staffClientAccess(params.id);
  if ("error" in access) return access.error;
  const body = await request.json().catch(() => null);
  if (body?.history === true) return NextResponse.json({ ok: true, history: await backfillHistory(access.clientId) });
  const results = await snapshotChannels(access.clientId);
  return NextResponse.json({ ok: results.every((r) => r.ok), results });
}

/** Salva as metas mensais. Body: { goals: [{ platform, metric, target | null }] } (null ou 0 apaga). */
export async function PUT(request: Request, { params }: { params: { id: string } }) {
  const access = await staffClientAccess(params.id);
  if ("error" in access) return access.error;
  const body = await request.json().catch(() => null);
  const goals = Array.isArray(body?.goals) ? body.goals : [];
  for (const g of goals) {
    const platform = typeof g?.platform === "string" ? g.platform : "";
    if (!isPerformancePlatform(platform)) continue;
    if (g.metric === SINCE_METRIC) {
      if (g.target != null && !(Number(g.target) >= 20000101 && Number(g.target) <= 29991231)) continue;
    } else if (!CHANNEL_METRICS[platform].some((m) => m.key === g.metric)) continue;
    const where = { clientId_platform_metric: { clientId: access.clientId, platform, metric: g.metric as string } };
    const target = Number(g.target);
    if (!Number.isFinite(target) || target <= 0) {
      await prisma.channelGoal.deleteMany({ where: { clientId: access.clientId, platform, metric: g.metric as string } });
      continue;
    }
    const value = Math.min(2_000_000_000, Math.round(target));
    await prisma.channelGoal.upsert({ where, create: { agencyId: access.agencyId, clientId: access.clientId, platform, metric: g.metric as string, target: value }, update: { target: value } });
  }
  return NextResponse.json({ ok: true });
}
