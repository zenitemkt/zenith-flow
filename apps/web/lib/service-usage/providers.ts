import { ListObjectsV2Command } from "@aws-sdk/client-s3";
import { getCache } from "@vercel/functions";
import { prisma } from "@zenite-mkt/db";
import { decryptSecret } from "@/lib/crypto-secrets";
import { r2, R2_BUCKET } from "@/lib/r2";

/**
 * Leitura ao vivo dos painéis de cada provedor (só quando alguém abre a tela
 * "Saúde do sistema", com cache de 30 min — nunca por cron, pra não acordar o
 * banco à toa). Cada leitura falha sozinha: um provedor fora do ar ou sem
 * chave vira aviso no card, sem derrubar o painel.
 */
export interface Meter {
  label: string;
  used: number;
  limit?: number | null;
  unit: string;
}

export interface ProviderReading {
  ok: boolean;
  meters: Meter[];
  costUsd?: number | null;
  note?: string | null;
  /** Variável de ambiente que falta para a leitura automática. */
  missing?: string[];
  /** Consumo dentro de crédito/cota grátis: não é cobrança real. */
  freeTier?: boolean;
  /** Custo na moeda da conta quando não é dólar (ex.: WhatsApp cobra em reais). */
  costBrl?: number | null;
  /** WhatsApp: limite de contatos novos iniciados pela empresa em 24h (nível do número). */
  tierLimit?: number | null;
}

const TIMEOUT_MS = 12_000;

async function getJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  const text = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 160)}`);
  return JSON.parse(text) as T;
}

function monthStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Neon: horas de computação, armazenamento e tráfego do período (plano Free: 100 CU-h, 0,5 GB, 5 GB). */
async function readNeon(): Promise<ProviderReading> {
  const key = process.env.NEON_API_KEY;
  const projectId = process.env.NEON_PROJECT_ID;
  if (!key || !projectId) return { ok: false, meters: [], missing: ["NEON_API_KEY", "NEON_PROJECT_ID"] };
  const data = await getJson<{ project: Record<string, number | string> }>(`https://console.neon.tech/api/v2/projects/${projectId}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
  });
  const p = data.project;
  const cuHours = Number(p.compute_time_seconds ?? 0) / 3600;
  // synthetic_storage_size vem 0 no plano Free: soma o tamanho lógico das branches.
  const branches = await getJson<{ branches?: Array<{ logical_size?: number }> }>(`https://console.neon.tech/api/v2/projects/${projectId}/branches`, {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
  }).catch(() => ({ branches: [] }));
  const storageGb = (branches.branches ?? []).reduce((sum, b) => sum + Number(b.logical_size ?? 0), 0) / 1e9 || Number(p.synthetic_storage_size ?? 0) / 1e9;
  const transferGb = Number(p.data_transfer_bytes ?? 0) / 1e9;
  return {
    ok: true,
    meters: [
      { label: "Computação no mês", used: cuHours, limit: 100, unit: "CU-h" },
      { label: "Armazenamento", used: storageGb, limit: 0.5, unit: "GB" },
      { label: "Tráfego de saída", used: transferGb, limit: 5, unit: "GB" },
    ],
    note: p.consumption_period_start ? `Período desde ${new Date(String(p.consumption_period_start)).toLocaleDateString("pt-BR")}` : null,
  };
}

/** WhatsApp Cloud API: mensagens e custo do mês pelo relatório de preços da Meta (moeda da conta). */
async function readWhatsapp(): Promise<ProviderReading> {
  const token = process.env.ASSISTANT_WA_TOKEN;
  const waba = process.env.ASSISTANT_WA_WABA_ID;
  if (!token || !waba) return { ok: false, meters: [], missing: ["ASSISTANT_WA_WABA_ID"] };
  const start = Math.floor(monthStart().getTime() / 1000);
  const end = Math.floor(Date.now() / 1000);
  // MONTHLY só fecha no fim do mês; DAILY traz o mês corrente dia a dia.
  const field = `pricing_analytics.start(${start}).end(${end}).granularity(DAILY).dimensions(["PRICING_CATEGORY","PRICING_TYPE"])`;
  const data = await getJson<{ currency?: string; pricing_analytics?: { data?: Array<{ data_points?: Array<{ volume?: number; cost?: number; pricing_category?: string; pricing_type?: string }> }> } }>(
    `https://graph.facebook.com/v23.0/${waba}?fields=currency,${encodeURIComponent(field)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const points = data.pricing_analytics?.data?.flatMap((d) => d.data_points ?? []) ?? [];
  const byCategory = new Map<string, { volume: number; cost: number }>();
  for (const point of points) {
    const free = point.pricing_type === "FREE_CUSTOMER_SERVICE" || point.pricing_type === "FREE_ENTRY_POINT";
    const key = free ? "GRATIS" : (point.pricing_category ?? "OUTROS");
    const acc = byCategory.get(key) ?? { volume: 0, cost: 0 };
    acc.volume += Number(point.volume ?? 0);
    acc.cost += Number(point.cost ?? 0);
    byCategory.set(key, acc);
  }
  const label: Record<string, string> = { MARKETING: "Marketing", UTILITY: "Utilidade", AUTHENTICATION: "Autenticação", SERVICE: "Atendimento", GRATIS: "Grátis (atendimento em 24h)", REFERRAL_CONVERSION: "Anúncio clique-para-WhatsApp" };
  const meters = [...byCategory.entries()].map(([k, v]) => ({ label: `Mensagens: ${label[k] ?? k}`, used: v.volume, unit: "msg" }));
  const total = [...byCategory.values()].reduce((s, v) => s + v.cost, 0);
  const isBrl = (data.currency ?? "BRL").toUpperCase() === "BRL";
  // Nível de mensagens do número: quantos contatos a empresa pode iniciar em 24h.
  let tierLimit: number | null = null;
  let quality = "";
  const phoneId = process.env.ASSISTANT_WA_PHONE_NUMBER_ID;
  if (phoneId) {
    const phone = await getJson<{ messaging_limit_tier?: string; quality_rating?: string }>(`https://graph.facebook.com/v23.0/${phoneId}?fields=messaging_limit_tier,quality_rating`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
    const tier = phone?.messaging_limit_tier ?? "";
    const tiers: Record<string, number> = { TIER_50: 50, TIER_250: 250, TIER_1K: 1000, TIER_2K: 2000, TIER_10K: 10000, TIER_100K: 100000 };
    tierLimit = tiers[tier] ?? null;
    const q: Record<string, string> = { GREEN: "alta", YELLOW: "média", RED: "baixa" };
    quality = phone?.quality_rating ? ` Qualidade do número: ${q[phone.quality_rating] ?? phone.quality_rating}.` : "";
  }
  return {
    ok: true,
    meters,
    costUsd: isBrl ? null : total,
    costBrl: isBrl ? total : null,
    tierLimit,
    note: (points.length ? "Valores da Meta, que podem atrasar algumas horas." : "A Meta não devolveu dados deste mês ainda (o relatório pode atrasar até 1 dia).") + quality,
  };
}

/** Vercel (Hobby): consumo dos últimos 30 dias contra a cota grátis, igual ao `vercel billing usage`. */
const VERCEL_METRICS: Record<string, { metric: string; unit?: { kind: string; name: string } }> = {
  "active-cpu": { metric: "fluid_cpu_duration", unit: { kind: "duration", name: "hour" } },
  "provisioned-memory": { metric: "fluid_duration", unit: { kind: "computeTime", name: "gigabyte-hour" } },
  "function-invocations": { metric: "function_invocations" },
  "cdn-requests": { metric: "edge_requests" },
  "fast-data-transfer": { metric: "fast_data_transfer", unit: { kind: "digitalStorage", name: "gigabyte" } },
  "fast-origin-transfer": { metric: "fast_origin_transfer", unit: { kind: "digitalStorage", name: "gigabyte" } },
};
const UNIT_SIZES: Record<string, number> = { byte: 1, kilobyte: 1e3, megabyte: 1e6, gigabyte: 1e9, microsecond: 0.001, millisecond: 1, second: 1e3, minute: 6e4, hour: 36e5, "byte-millisecond": 1, "megabyte-millisecond": 1e6, "gigabyte-hour": 1e9 * 36e5 };
const VERCEL_LABEL: Record<string, string> = {
  "active-cpu": "CPU ativa",
  "provisioned-memory": "Memória provisionada",
  "function-invocations": "Execuções de função",
  "cdn-requests": "Requisições na CDN",
  "fast-data-transfer": "Tráfego de dados",
  "fast-origin-transfer": "Tráfego de origem",
};

async function readVercel(): Promise<ProviderReading> {
  const token = process.env.VERCEL_USAGE_TOKEN;
  if (!token) return { ok: false, meters: [], missing: ["VERCEL_USAGE_TOKEN"] };
  const team = process.env.VERCEL_TEAM_ID || "team_rv5E07dO7buUfxvRdmwKZMIW";
  const headers = { Authorization: `Bearer ${token}`, "content-type": "application/json" };
  const pricing = await getJson<{ products?: Array<{ slug: string; name: string; included?: { quantity: number }; unit?: { plural?: string } }> }>(`https://api.vercel.com/v1/billing/pricing?teamId=${team}`, { headers });
  const to = new Date();
  const from = new Date(to.getTime() - 30 * 86_400_000);
  const products = (pricing.products ?? []).filter((p) => p.included && VERCEL_METRICS[p.slug]);
  const meters = await Promise.all(
    products.map(async (product) => {
      const spec = VERCEL_METRICS[product.slug]!;
      const result = await getJson<{ metric?: { unit?: { kind?: string; name?: string } }; results?: { totalValue?: number } }>(`https://api.vercel.com/v1/usage-metrics/query?teamId=${team}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ metric: spec.metric, from: from.toISOString(), to: to.toISOString(), format: "scalar", views: { total: { groupBy: [] } } }),
      });
      let used = Number(result.results?.totalValue ?? 0);
      const metricUnit = result.metric?.unit;
      if (spec.unit && metricUnit?.name && UNIT_SIZES[metricUnit.name] && UNIT_SIZES[spec.unit.name]) used = (used * UNIT_SIZES[metricUnit.name]!) / UNIT_SIZES[spec.unit.name]!;
      const unit = spec.unit?.name === "hour" ? "h" : spec.unit?.name === "gigabyte-hour" ? "GB-h" : spec.unit?.name === "gigabyte" ? "GB" : product.unit?.plural ?? "";
      return { label: VERCEL_LABEL[product.slug] ?? product.name, used, limit: Number(product.included!.quantity), unit } satisfies Meter;
    }),
  );
  meters.sort((a, b) => b.used / (b.limit || 1) - a.used / (a.limit || 1));
  return { ok: true, meters, note: "Últimos 30 dias (a cota do plano Hobby é contada em janela móvel). No Hobby, ao estourar, o serviço é bloqueado até liberar." };
}

/** Apify: uso em dólar no ciclo e limite da conta. */
async function readApify(): Promise<ProviderReading> {
  const settings = await prisma.prospectingSettings.findFirst({ where: { apifyTokenEnc: { not: null } }, select: { apifyTokenEnc: true } });
  if (!settings?.apifyTokenEnc) return { ok: false, meters: [], note: "Chave do Apify não cadastrada na Prospecção." };
  const token = decryptSecret(settings.apifyTokenEnc);
  const data = await getJson<{ data?: { current?: { monthlyUsageUsd?: number }; limits?: { maxMonthlyUsageUsd?: number }; monthlyUsageCycle?: { startAt?: string } } }>(
    "https://api.apify.com/v2/users/me/limits",
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const used = Number(data.data?.current?.monthlyUsageUsd ?? 0);
  const limit = data.data?.limits?.maxMonthlyUsageUsd ?? null;
  // Plano Free do Apify dá US$ 5 de crédito por mês: o "uso" é desse crédito, não cobrança.
  const freeTier = limit !== null && limit <= 5;
  return {
    ok: true,
    freeTier,
    meters: [{ label: freeTier ? "Crédito grátis do mês usado" : "Uso no ciclo", used, limit, unit: "US$" }],
    costUsd: freeTier ? 0 : used,
    note: freeTier ? "Plano gratuito: o Apify dá US$ 5 de crédito por mês. Esse valor não é cobrado. Ao acabar o crédito, as buscas param até o ciclo virar." : null,
  };
}

/** Cloudflare R2: tamanho do bucket (plano grátis: 10 GB). */
async function readR2(): Promise<ProviderReading> {
  if (!process.env.R2_ACCESS_KEY_ID) return { ok: false, meters: [], missing: ["R2_ACCESS_KEY_ID"] };
  let bytes = 0;
  let objects = 0;
  let token: string | undefined;
  for (let page = 0; page < 50; page++) {
    const out = await r2.send(new ListObjectsV2Command({ Bucket: R2_BUCKET, ContinuationToken: token, MaxKeys: 1000 }));
    for (const item of out.Contents ?? []) {
      bytes += item.Size ?? 0;
      objects++;
    }
    if (!out.IsTruncated) break;
    token = out.NextContinuationToken;
  }
  return { ok: true, meters: [{ label: "Armazenamento", used: bytes / 1e9, limit: 10, unit: "GB" }, { label: "Arquivos", used: objects, unit: "arquivos" }] };
}

/** Somatório de qualquer campo "amount" (string em centavos) numa resposta de custo da Anthropic. */
function sumAmounts(node: unknown): number {
  if (Array.isArray(node)) return node.reduce((s: number, n) => s + sumAmounts(n), 0);
  if (node && typeof node === "object") {
    let total = 0;
    for (const [k, v] of Object.entries(node)) {
      if (k === "amount" && (typeof v === "string" || typeof v === "number")) total += Number(v) || 0;
      else if (k !== "list_amount") total += sumAmounts(v);
    }
    return total;
  }
  return 0;
}

/** Claude API: gasto real do mês pela Admin API (exige chave sk-ant-admin). */
async function readAnthropic(): Promise<ProviderReading> {
  const key = process.env.ANTHROPIC_ADMIN_KEY;
  // Conta individual da Anthropic não tem chave de administrador: o gasto fica só com a medição do portal.
  if (!key) return { ok: false, meters: [], note: "Gasto estimado pelo portal a cada chamada (a conta individual da Anthropic não libera leitura de custos por sistema)." };
  const params = new URLSearchParams({ starting_at: monthStart().toISOString(), limit: "1000" });
  const data = await getJson<unknown>(`https://api.anthropic.com/v1/organizations/analytics/cost?${params}`, {
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-beta": "analytics-usage-cost-2026-08-24" },
  });
  return { ok: true, meters: [], costUsd: sumAmounts((data as { data?: unknown }).data ?? data) / 100, note: "Gasto real da organização (inclui outros usos da mesma conta)." };
}

/** OpenAI: gasto real do mês pela API de custos (exige chave de administrador). */
async function readOpenAi(): Promise<ProviderReading> {
  const key = process.env.OPENAI_ADMIN_KEY;
  if (!key) return { ok: false, meters: [], missing: ["OPENAI_ADMIN_KEY"] };
  const start = Math.floor(monthStart().getTime() / 1000);
  const data = await getJson<{ data?: Array<{ results?: Array<{ amount?: { value?: number } }> }> }>(
    `https://api.openai.com/v1/organization/costs?start_time=${start}&limit=31`,
    { headers: { Authorization: `Bearer ${key}` } },
  );
  const total = (data.data ?? []).flatMap((b) => b.results ?? []).reduce((s, r) => s + Number(r.amount?.value ?? 0), 0);
  return { ok: true, meters: [], costUsd: total };
}

/** Asaas: saldo da conta e cobranças criadas no mês (sem cota, cobra taxa por cobrança recebida). */
async function readAsaas(): Promise<ProviderReading> {
  const key = process.env.ASAAS_API_KEY;
  if (!key) return { ok: false, meters: [], missing: ["ASAAS_API_KEY"] };
  const base = process.env.ASAAS_API_URL ?? "https://api.asaas.com/v3";
  const headers = { access_token: key, "user-agent": "ZeniteFlow" };
  const from = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()).slice(0, 7) + "-01";
  const [balance, payments] = await Promise.all([
    getJson<{ balance?: number }>(`${base}/finance/balance`, { headers }),
    getJson<{ totalCount?: number }>(`${base}/payments?limit=1&dateCreated%5Bge%5D=${from}`, { headers }),
  ]);
  return {
    ok: true,
    meters: [
      { label: "Saldo na conta Asaas", used: Number(balance.balance ?? 0), unit: "R$" },
      { label: "Cobranças criadas no mês", used: Number(payments.totalCount ?? 0), unit: "cobranças" },
    ],
    note: "Sem cota de uso: o Asaas desconta uma taxa de cada boleto ou Pix recebido.",
  };
}

const READERS = { neon: readNeon, vercel: readVercel, whatsapp: readWhatsapp, apify: readApify, asaas: readAsaas, r2: readR2, anthropic: readAnthropic, openai: readOpenAi } as const;
export type ProviderId = keyof typeof READERS;

/** Lê todos os provedores em paralelo, com cache de 30 min (forçar = ignora cache). */
export async function readProviders(force = false): Promise<Record<ProviderId, ProviderReading & { error?: string; readAt: string }>> {
  const cache = getCache({ namespace: "zenite" });
  const entries = await Promise.all(
    (Object.keys(READERS) as ProviderId[]).map(async (id) => {
      const cacheKey = `service-health:${id}`;
      if (!force) {
        const cached = await cache.get(cacheKey).catch(() => null);
        if (cached) return [id, cached] as const;
      }
      let value: ProviderReading & { error?: string; readAt: string };
      try {
        value = { ...(await READERS[id]()), readAt: new Date().toISOString() };
      } catch (error) {
        value = { ok: false, meters: [], error: error instanceof Error ? error.message : "falha", readAt: new Date().toISOString() };
      }
      await cache.set(cacheKey, value, { ttl: 30 * 60, name: `service-health-${id}` }).catch(() => undefined);
      return [id, value] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<ProviderId, ProviderReading & { error?: string; readAt: string }>;
}
