import { prisma, type SocialPlatform } from "@zenite-mkt/db";
import { decryptSecret } from "@/lib/crypto-secrets";

/**
 * Aba "Desempenho" do cliente: números orgânicos dos canais conectados, sempre
 * comparando o cliente com ele mesmo. A rotina diária grava uma foto por canal
 * (ChannelMetricDaily) e atualiza as publicações recentes (ChannelPost).
 * Fase 1: Instagram e Facebook (token da Página guardado em SocialConnection).
 * Cada métrica é pedida sozinha: se a Meta desligar uma, as outras continuam.
 */
const GRAPH = "https://graph.facebook.com/v23.0";
const TZ = "America/Sao_Paulo";

export const PERFORMANCE_PLATFORMS = ["INSTAGRAM", "FACEBOOK"] as const satisfies readonly SocialPlatform[];
export type PerformancePlatform = (typeof PERFORMANCE_PLATFORMS)[number];

export interface MetricDef {
  key: string;
  label: string;
  /** stock = valor do fim do período (seguidores); flow = soma dos dias. */
  kind: "stock" | "flow";
  hint?: string;
}

export const CHANNEL_METRICS: Record<PerformancePlatform, MetricDef[]> = {
  INSTAGRAM: [
    { key: "followers", label: "Seguidores", kind: "stock" },
    { key: "reach", label: "Alcance", kind: "flow", hint: "Soma do alcance de cada dia: a mesma pessoa pode contar em dias diferentes." },
    { key: "views", label: "Visualizações", kind: "flow" },
    { key: "interactions", label: "Interações", kind: "flow", hint: "Curtidas, comentários, salvamentos, compartilhamentos e respostas." },
    { key: "profileViews", label: "Visitas ao perfil", kind: "flow" },
    { key: "linkClicks", label: "Cliques no link", kind: "flow" },
  ],
  FACEBOOK: [
    { key: "followers", label: "Seguidores", kind: "stock" },
    { key: "reach", label: "Alcance", kind: "flow", hint: "Soma do alcance de cada dia: a mesma pessoa pode contar em dias diferentes." },
    { key: "views", label: "Visualizações", kind: "flow" },
    { key: "interactions", label: "Interações", kind: "flow" },
  ],
};

export const PLATFORM_LABEL: Record<PerformancePlatform, string> = { INSTAGRAM: "Instagram", FACEBOOK: "Facebook" };

export function isPerformancePlatform(p: string): p is PerformancePlatform {
  return (PERFORMANCE_PLATFORMS as readonly string[]).includes(p);
}

// ---------- datas (sempre no fuso de Brasília) ----------

/** "AAAA-MM-DD" de um instante, no horário de Brasília. */
export function brDay(at: Date): string {
  return at.toLocaleDateString("sv-SE", { timeZone: TZ });
}

/** Meia-noite de Brasília daquele dia (Brasília não tem horário de verão desde 2019). */
function brMidnight(day: string): Date {
  return new Date(`${day}T00:00:00-03:00`);
}

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const unix = (d: Date) => Math.floor(d.getTime() / 1000);

// ---------- Graph API ----------

async function graph<T>(path: string, token: string, params: Record<string, string> = {}): Promise<T> {
  const url = new URL(`${GRAPH}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("access_token", token);
  const response = await fetch(url, { cache: "no-store" });
  const body = (await response.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!response.ok || !body) throw new Error(body?.error?.message ?? `Graph ${response.status}`);
  return body;
}

type Values = Record<string, number>;
type DayValues = Record<string, Values>;

function put(out: DayValues, day: string, key: string, value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) return;
  (out[day] ??= {})[key] = value;
}

/** Série diária (formato "values") de uma métrica de insights. end_time marca o fim do dia. */
async function dailySeries(path: string, token: string, metric: string, since: string, until: string, out: DayValues, key: string, errors: string[]) {
  try {
    const body = await graph<{ data?: { values?: { value: unknown; end_time: string }[] }[] }>(path, token, { metric, period: "day", since: String(unix(brMidnight(since))), until: String(unix(brMidnight(until))) });
    for (const v of body.data?.[0]?.values ?? []) put(out, addDays(brDay(new Date(v.end_time)), -1), key, v.value);
  } catch (error) {
    errors.push(`${key}: ${error instanceof Error ? error.message : "falha"}`);
  }
}

/** Total de um dia (metric_type=total_value), formato novo das métricas do Instagram. */
async function dayTotal(path: string, token: string, metric: string, day: string, out: DayValues, key: string, errors: string[]) {
  try {
    const body = await graph<{ data?: { total_value?: { value: unknown } }[] }>(path, token, { metric, period: "day", metric_type: "total_value", since: String(unix(brMidnight(day))), until: String(unix(brMidnight(addDays(day, 1)))) });
    put(out, day, key, body.data?.[0]?.total_value?.value);
  } catch (error) {
    errors.push(`${key}: ${error instanceof Error ? error.message : "falha"}`);
  }
}

interface PostRow { externalId: string; format: string | null; caption: string | null; permalink: string | null; thumbnailUrl: string | null; publishedAt: Date; metrics: Values }

async function instagram(igId: string, token: string, day: string, backfillFrom: string | null) {
  const out: DayValues = {};
  const errors: string[] = [];
  const account = await graph<{ followers_count?: number }>(`/${igId}`, token, { fields: "followers_count" });
  put(out, day, "followers", account.followers_count);
  const path = `/${igId}/insights`;
  await Promise.all([
    dailySeries(path, token, "reach", backfillFrom ?? day, addDays(day, 1), out, "reach", errors),
    dayTotal(path, token, "views", day, out, "views", errors),
    dayTotal(path, token, "total_interactions", day, out, "interactions", errors),
    dayTotal(path, token, "profile_views", day, out, "profileViews", errors),
    dayTotal(path, token, "website_clicks", day, out, "linkClicks", errors),
  ]);

  const posts: PostRow[] = [];
  const media = await graph<{ data?: { id: string; caption?: string; media_type?: string; media_product_type?: string; permalink?: string; thumbnail_url?: string; media_url?: string; timestamp: string; like_count?: number; comments_count?: number }[] }>(
    `/${igId}/media`, token, { fields: "id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count", limit: "30" },
  ).catch((e: Error) => { errors.push(`posts: ${e.message}`); return { data: [] }; });
  const cutoff = Date.now() - 62 * 86_400_000;
  for (const m of media.data ?? []) {
    if (new Date(m.timestamp).getTime() < cutoff) continue;
    const metrics: Values = { interactions: (m.like_count ?? 0) + (m.comments_count ?? 0) };
    try {
      const ins = await graph<{ data?: { name: string; values?: { value: unknown }[] }[] }>(`/${m.id}/insights`, token, { metric: "reach,views,total_interactions" });
      for (const row of ins.data ?? []) {
        const value = row.values?.[0]?.value;
        if (typeof value === "number") metrics[row.name === "total_interactions" ? "interactions" : row.name] = value;
      }
    } catch { /* álbum antigo ou métrica indisponível: fica com curtidas + comentários */ }
    const format = m.media_product_type === "REELS" ? "Reels" : m.media_type === "CAROUSEL_ALBUM" ? "Carrossel" : m.media_type === "VIDEO" ? "Vídeo" : m.media_product_type === "STORY" ? "Story" : "Post";
    posts.push({ externalId: m.id, format, caption: m.caption ?? null, permalink: m.permalink ?? null, thumbnailUrl: m.thumbnail_url ?? m.media_url ?? null, publishedAt: new Date(m.timestamp), metrics });
  }
  return { out, errors, posts };
}

async function facebook(pageId: string, token: string, day: string, backfillFrom: string | null) {
  const out: DayValues = {};
  const errors: string[] = [];
  const page = await graph<{ followers_count?: number; fan_count?: number }>(`/${pageId}`, token, { fields: "followers_count,fan_count" });
  put(out, day, "followers", page.followers_count ?? page.fan_count);
  const path = `/${pageId}/insights`;
  const since = backfillFrom ?? day;
  const until = addDays(day, 1);
  await Promise.all([
    dailySeries(path, token, "page_total_media_view_unique", since, until, out, "reach", errors),
    dailySeries(path, token, "page_media_view", since, until, out, "views", errors),
    dailySeries(path, token, "page_post_engagements", since, until, out, "interactions", errors),
  ]);

  const posts: PostRow[] = [];
  const feed = await graph<{ data?: { id: string; message?: string; permalink_url?: string; full_picture?: string; created_time: string; shares?: { count?: number }; reactions?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } } }[] }>(
    `/${pageId}/published_posts`, token, { fields: "id,message,permalink_url,full_picture,created_time,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)", limit: "30" },
  ).catch((e: Error) => { errors.push(`posts: ${e.message}`); return { data: [] }; });
  const cutoff = Date.now() - 62 * 86_400_000;
  for (const p of feed.data ?? []) {
    if (new Date(p.created_time).getTime() < cutoff) continue;
    const interactions = (p.reactions?.summary?.total_count ?? 0) + (p.comments?.summary?.total_count ?? 0) + (p.shares?.count ?? 0);
    posts.push({ externalId: p.id, format: "Post", caption: p.message ?? null, permalink: p.permalink_url ?? null, thumbnailUrl: p.full_picture ?? null, publishedAt: new Date(p.created_time), metrics: { interactions } });
  }
  return { out, errors, posts };
}

// ---------- gravação ----------

/** Busca os números de ontem (e, na primeira vez, até 28 dias para trás) de um canal conectado. */
export async function snapshotConnection(connectionId: string): Promise<{ ok: boolean; detail: string }> {
  const connection = await prisma.socialConnection.findUnique({ where: { id: connectionId } });
  if (!connection || connection.status !== "ACTIVE" || !isPerformancePlatform(connection.platform)) return { ok: false, detail: "canal inativo" };
  const platform = connection.platform;
  const day = addDays(brDay(new Date()), -1);
  const has = await prisma.channelMetricDaily.count({ where: { clientId: connection.clientId, platform } });
  const backfillFrom = has === 0 ? addDays(day, -27) : null;
  const token = decryptSecret(connection.accessTokenEnc);

  const result = platform === "INSTAGRAM" ? await instagram(connection.externalId, token, day, backfillFrom) : await facebook(connection.externalId, token, day, backfillFrom);

  for (const [date, values] of Object.entries(result.out)) {
    const where = { clientId_platform_date: { clientId: connection.clientId, platform, date: new Date(`${date}T00:00:00Z`) } };
    const prev = await prisma.channelMetricDaily.findUnique({ where, select: { metrics: true } });
    const metrics = { ...((prev?.metrics as Values | null) ?? {}), ...values };
    await prisma.channelMetricDaily.upsert({ where, create: { agencyId: connection.agencyId, clientId: connection.clientId, platform, date: where.clientId_platform_date.date, metrics }, update: { metrics } });
  }
  for (const post of result.posts) {
    const data = { agencyId: connection.agencyId, clientId: connection.clientId, platform, ...post };
    await prisma.channelPost.upsert({ where: { platform_externalId: { platform, externalId: post.externalId } }, create: data, update: data });
  }
  return { ok: result.errors.length === 0, detail: `${Object.keys(result.out).length} dia(s), ${result.posts.length} post(s)${result.errors.length ? ` · ${result.errors.join(" | ")}` : ""}` };
}

/** Todos os canais conectados (de um cliente ou de todos). */
export async function snapshotChannels(clientId?: string) {
  const connections = await prisma.socialConnection.findMany({ where: { status: "ACTIVE", platform: { in: [...PERFORMANCE_PLATFORMS] }, ...(clientId ? { clientId } : {}) }, select: { id: true, clientId: true, platform: true } });
  const results: { clientId: string; platform: string; ok: boolean; detail: string }[] = [];
  for (const c of connections) {
    try {
      results.push({ clientId: c.clientId, platform: c.platform, ...(await snapshotConnection(c.id)) });
    } catch (error) {
      console.error("channel_metrics_failed", c.id, error);
      results.push({ clientId: c.clientId, platform: c.platform, ok: false, detail: error instanceof Error ? error.message : "falha" });
    }
  }
  return results;
}

// ---------- leitura para a tela ----------

export interface MonthValues { key: string; label: string; values: Record<string, number | null> }

export interface ChannelPerformance {
  platform: PerformancePlatform;
  name: string;
  username: string | null;
  metrics: MetricDef[];
  months: MonthValues[];
  current: MonthValues;
  previous: MonthValues | null;
  lastYear: MonthValues | null;
  goals: Record<string, number>;
  lastDay: string | null;
}

export interface PerformanceData {
  channels: ChannelPerformance[];
  topPosts: { platform: PerformancePlatform; format: string | null; caption: string | null; permalink: string | null; thumbnailUrl: string | null; publishedAt: Date; metrics: Values }[];
  monthLabel: string;
}

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function monthKeys(count: number): string[] {
  const [y = 2026, m = 1] = brDay(new Date()).split("-").map(Number);
  const keys: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    keys.push(d.toISOString().slice(0, 7));
  }
  return keys;
}

const monthLabel = (key: string) => `${MONTHS[Number(key.slice(5)) - 1]}/${key.slice(2, 4)}`;

/** Números por mês (13 meses: dá para comparar com o mesmo mês do ano passado) dos canais ativos do cliente. */
export async function getChannelPerformance(clientId: string): Promise<PerformanceData> {
  const connections = await prisma.socialConnection.findMany({ where: { clientId, status: "ACTIVE", platform: { in: [...PERFORMANCE_PLATFORMS] } }, select: { platform: true, name: true, username: true }, orderBy: { platform: "desc" } });
  const keys = monthKeys(13);
  const from = new Date(`${keys[0]}-01T00:00:00Z`);
  const platforms = connections.map((c) => c.platform as PerformancePlatform);
  const [rows, goals, posts] = await Promise.all([
    prisma.channelMetricDaily.findMany({ where: { clientId, platform: { in: platforms }, date: { gte: from } }, orderBy: { date: "asc" } }),
    prisma.channelGoal.findMany({ where: { clientId, platform: { in: platforms } } }),
    prisma.channelPost.findMany({ where: { clientId, platform: { in: platforms }, publishedAt: { gte: new Date(`${keys[keys.length - 1]!}-01T03:00:00Z`) } } }),
  ]);

  const channels = connections.map((c): ChannelPerformance => {
    const platform = c.platform as PerformancePlatform;
    const defs = CHANNEL_METRICS[platform];
    const mine = rows.filter((r) => r.platform === platform);
    const months = keys.map((key): MonthValues => {
      const inMonth = mine.filter((r) => r.date.toISOString().startsWith(key));
      const values: Record<string, number | null> = {};
      for (const def of defs) {
        const present = inMonth.map((r) => (r.metrics as Values)[def.key]).filter((v): v is number => typeof v === "number");
        values[def.key] = present.length === 0 ? null : def.kind === "stock" ? present[present.length - 1]! : present.reduce((a, b) => a + b, 0);
      }
      return { key, label: monthLabel(key), values };
    });
    const visible = months.slice(1);
    return {
      platform,
      name: c.name,
      username: c.username,
      metrics: defs,
      months: visible,
      current: months[months.length - 1]!,
      previous: months[months.length - 2] ?? null,
      lastYear: months[0] ?? null,
      goals: Object.fromEntries(goals.filter((g) => g.platform === platform).map((g) => [g.metric, g.target])),
      lastDay: mine.length ? mine[mine.length - 1]!.date.toISOString().slice(0, 10) : null,
    };
  });

  const score = (m: Values) => m.views ?? m.reach ?? m.interactions ?? 0;
  const topPosts = posts
    .map((p) => ({ platform: p.platform as PerformancePlatform, format: p.format, caption: p.caption, permalink: p.permalink, thumbnailUrl: p.thumbnailUrl, publishedAt: p.publishedAt, metrics: p.metrics as Values }))
    .sort((a, b) => score(b.metrics) - score(a.metrics))
    .slice(0, 8);

  return { channels, topPosts, monthLabel: monthLabel(keys[keys.length - 1]!) };
}

/** Variação em % (null quando não há base). */
export function variation(current: number | null | undefined, base: number | null | undefined): number | null {
  if (current == null || base == null || base === 0) return null;
  return ((current - base) / base) * 100;
}
