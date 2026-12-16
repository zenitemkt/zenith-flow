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
  const storageGb = Number(p.synthetic_storage_size ?? 0) / 1e9;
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

/** WhatsApp Cloud API: mensagens e custo do mês pelo relatório de preços da Meta. */
async function readWhatsapp(): Promise<ProviderReading> {
  const token = process.env.ASSISTANT_WA_TOKEN;
  const waba = process.env.ASSISTANT_WA_WABA_ID;
  if (!token || !waba) return { ok: false, meters: [], missing: ["ASSISTANT_WA_WABA_ID"] };
  const start = Math.floor(monthStart().getTime() / 1000);
  const end = Math.floor(Date.now() / 1000);
  const field = `pricing_analytics.start(${start}).end(${end}).granularity(MONTHLY).metric_types(["COST","VOLUME"]).dimensions(["PRICING_CATEGORY"])`;
  const data = await getJson<{ pricing_analytics?: { data?: Array<{ data_points?: Array<{ volume?: number; cost?: number; pricing_category?: string }> }> } }>(
    `https://graph.facebook.com/v23.0/${waba}?fields=${encodeURIComponent(field)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const points = data.pricing_analytics?.data?.flatMap((d) => d.data_points ?? []) ?? [];
  const byCategory = new Map<string, { volume: number; cost: number }>();
  for (const point of points) {
    const key = point.pricing_category ?? "OUTROS";
    const acc = byCategory.get(key) ?? { volume: 0, cost: 0 };
    acc.volume += Number(point.volume ?? 0);
    acc.cost += Number(point.cost ?? 0);
    byCategory.set(key, acc);
  }
  const label: Record<string, string> = { MARKETING: "Marketing", UTILITY: "Utilidade", AUTHENTICATION: "Autenticação", SERVICE: "Atendimento", REFERRAL_CONVERSION: "Anúncio clique-para-WhatsApp" };
  const meters = [...byCategory.entries()].map(([k, v]) => ({ label: `Mensagens cobradas: ${label[k] ?? k}`, used: v.volume, unit: "msg" }));
  return { ok: true, meters, costUsd: [...byCategory.values()].reduce((s, v) => s + v.cost, 0), note: "Valores da Meta, que podem atrasar algumas horas." };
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
  if (!key) return { ok: false, meters: [], missing: ["ANTHROPIC_ADMIN_KEY"] };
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

const READERS = { neon: readNeon, whatsapp: readWhatsapp, apify: readApify, r2: readR2, anthropic: readAnthropic, openai: readOpenAi } as const;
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
