import { getCache } from "@vercel/functions";
import { prisma } from "@zenite-mkt/db";
import { decryptSecret } from "@/lib/crypto-secrets";
import { META_GRAPH_API_VERSION } from "@/lib/meta-ads";

/**
 * Público online do Instagram do próprio cliente (métrica online_followers da Meta: seguidores
 * online por hora, últimos 30 dias, perfis com 100+ seguidores). Grade 7 × 24 em Brasília com a
 * média de seguidores online por dia/hora. Só existe para a conta conectada: de concorrente a Meta
 * não entrega. Cache de 7 dias. A Facebook Page não tem mais esse dado na API.
 */
const CACHE_TTL_S = 7 * 24 * 3600;

export async function getInstagramOnlineGrid(clientId: string): Promise<number[][] | null> {
  const connection = await prisma.socialConnection.findFirst({
    where: { clientId, platform: "INSTAGRAM", status: { not: "REVOKED" } },
    select: { id: true, externalId: true, accessTokenEnc: true },
  });
  if (!connection?.accessTokenEnc) return null;
  const cache = getCache({ namespace: "zenite" });
  const key = `ig-online:v2:${connection.id}`;
  const hit = (await cache.get(key).catch(() => null)) as { grid: number[][] | null } | null;
  if (hit) return hit.grid;

  let grid: number[][] | null = null;
  try {
    const url = new URL(`https://graph.facebook.com/${META_GRAPH_API_VERSION}/${connection.externalId}/insights`);
    url.searchParams.set("metric", "online_followers");
    url.searchParams.set("period", "lifetime");
    // Sem intervalo a Meta devolve só o último dia; com since/until devolve um valor por dia (até 30 dias).
    const now = Math.floor(Date.now() / 1000);
    url.searchParams.set("since", String(now - 29 * 86_400));
    url.searchParams.set("until", String(now));
    url.searchParams.set("access_token", decryptSecret(connection.accessTokenEnc));
    const res = await fetch(url, { cache: "no-store" });
    const body = (await res.json().catch(() => null)) as { data?: { values?: { value?: Record<string, number>; end_time?: string }[] }[] } | null;
    const sum = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
    const count = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
    let any = false;
    for (const v of res.ok ? body?.data?.[0]?.values ?? [] : []) {
      if (!v.value || !v.end_time) continue;
      // Cada valor cobre o dia que termina em end_time; as chaves "0".."23" são horas desse dia.
      const dayStart = new Date(v.end_time).getTime() - 24 * 3600_000;
      for (const [hourStr, n] of Object.entries(v.value)) {
        const sp = new Date(dayStart + Number(hourStr) * 3600_000 - 3 * 3600_000);
        sum[sp.getUTCDay()]![sp.getUTCHours()]! += n;
        count[sp.getUTCDay()]![sp.getUTCHours()]! += 1;
        if (n) any = true;
      }
    }
    if (any) grid = sum.map((row, d) => row.map((v, h) => (count[d]![h] ? v / count[d]![h]! : 0)));
  } catch (error) {
    console.error("ig_online_followers_failed", error);
  }
  await cache.set(key, { grid }, { ttl: grid ? CACHE_TTL_S : 6 * 3600 }).catch(() => {});
  return grid;
}
