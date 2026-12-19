import { prisma, type SocialPlatform } from "@zenite-mkt/db";
import { decryptSecret } from "@/lib/crypto-secrets";
import { withGoogleBusinessToken } from "@/lib/google-business";
import { refreshYouTubeAccessToken } from "@/lib/youtube-social";
import { fetchTikTokUser, getTikTokAccessToken, tiktokApi } from "@/lib/tiktok-social";

/**
 * Aba "Desempenho" do cliente: números orgânicos dos canais conectados, sempre
 * comparando o cliente com ele mesmo. A rotina diária grava uma foto por canal
 * (ChannelMetricDaily) e atualiza as publicações recentes (ChannelPost).
 * Fase 1: Instagram e Facebook (token da Página guardado em SocialConnection).
 * Cada métrica é pedida sozinha: se a Meta desligar uma, as outras continuam.
 */
const GRAPH = "https://graph.facebook.com/v23.0";
const TZ = "America/Sao_Paulo";

export const PERFORMANCE_PLATFORMS = ["INSTAGRAM", "FACEBOOK", "TIKTOK", "GOOGLE_BUSINESS", "YOUTUBE", "LINKEDIN"] as const satisfies readonly SocialPlatform[];
export type PerformancePlatform = (typeof PERFORMANCE_PLATFORMS)[number];

export interface MetricDef {
  key: string;
  label: string;
  /** stock = valor do fim do período (seguidores); flow = soma dos dias; rate = conta feita sobre outras métricas. */
  kind: "stock" | "flow" | "rate";
  hint?: string;
  /** rate: soma de num ÷ den × scale. */
  num?: string[];
  den?: string;
  scale?: number;
  unit?: "%" | "s";
}

const ENGAGEMENT = (den: string, num: string[] = ["interactions"], hint?: string): MetricDef => ({ key: "engagementRate", label: "Taxa de engajamento", kind: "rate", num, den, scale: 100, unit: "%", hint: hint ?? `Interações ÷ ${den === "reach" ? "alcance" : "visualizações"}. Não depende do tamanho da conta.` });

export const CHANNEL_METRICS: Record<PerformancePlatform, MetricDef[]> = {
  INSTAGRAM: [
    { key: "followers", label: "Seguidores", kind: "stock" },
    { key: "newFollowers", label: "Novos seguidores", kind: "flow", hint: "Contas que começaram a seguir (a Meta não informa quem deixou de seguir)." },
    { key: "reach", label: "Alcance", kind: "flow", hint: "Soma do alcance de cada dia: a mesma pessoa pode contar em dias diferentes." },
    { key: "nonFollowerReach", label: "Alcance em não seguidores", kind: "flow", hint: "Parte do alcance que veio de quem ainda não segue o perfil: mostra se o conteúdo atrai gente nova." },
    { key: "views", label: "Visualizações", kind: "flow" },
    { key: "interactions", label: "Interações", kind: "flow", hint: "Curtidas, comentários, salvamentos, compartilhamentos e respostas." },
    ENGAGEMENT("reach"),
    { key: "saves", label: "Salvamentos", kind: "flow" },
    { key: "shares", label: "Compartilhamentos", kind: "flow" },
    { key: "profileViews", label: "Visitas ao perfil", kind: "flow" },
    { key: "linkClicks", label: "Cliques no link", kind: "flow" },
  ],
  FACEBOOK: [
    { key: "followers", label: "Seguidores", kind: "stock" },
    { key: "newFollowers", label: "Novos seguidores", kind: "flow" },
    { key: "reach", label: "Alcance", kind: "flow", hint: "Soma do alcance de cada dia: a mesma pessoa pode contar em dias diferentes." },
    { key: "views", label: "Visualizações", kind: "flow" },
    { key: "interactions", label: "Interações", kind: "flow" },
    ENGAGEMENT("reach"),
  ],
  GOOGLE_BUSINESS: [
    { key: "calls", label: "Ligações", kind: "flow" },
    { key: "directions", label: "Pedidos de rota", kind: "flow" },
    { key: "websiteClicks", label: "Cliques no site", kind: "flow" },
    { key: "messages", label: "Conversas", kind: "flow" },
    { key: "searchViews", label: "Aparições na Busca", kind: "flow", hint: "Vezes que o perfil apareceu na Pesquisa Google (celular e computador)." },
    { key: "mapsViews", label: "Aparições no Maps", kind: "flow" },
  ],
  YOUTUBE: [
    { key: "followers", label: "Inscritos", kind: "stock" },
    { key: "subsGained", label: "Inscritos ganhos", kind: "flow" },
    { key: "subsLost", label: "Inscritos perdidos", kind: "flow" },
    { key: "views", label: "Visualizações", kind: "flow" },
    { key: "watchMinutes", label: "Minutos assistidos", kind: "flow" },
    { key: "avgViewDuration", label: "Duração média assistida", kind: "rate", num: ["watchMinutes"], den: "views", scale: 60, unit: "s", hint: "Quanto tempo, em média, cada visualização durou." },
    { key: "interactions", label: "Interações", kind: "flow", hint: "Curtidas e comentários." },
    ENGAGEMENT("views"),
    { key: "totalViews", label: "Visualizações totais do canal", kind: "stock" },
    { key: "videos", label: "Vídeos no canal", kind: "stock" },
  ],
  TIKTOK: [
    { key: "followers", label: "Seguidores", kind: "stock" },
    { key: "views", label: "Visualizações", kind: "flow", hint: "Crescimento das visualizações dos últimos 100 vídeos de um dia para o outro." },
    { key: "interactions", label: "Interações", kind: "flow", hint: "Curtidas, comentários e compartilhamentos dos últimos 100 vídeos, de um dia para o outro." },
    ENGAGEMENT("views"),
    { key: "totalLikes", label: "Curtidas totais do perfil", kind: "stock" },
    { key: "videos", label: "Vídeos no perfil", kind: "stock" },
  ],
  LINKEDIN: [
    { key: "followers", label: "Seguidores", kind: "stock" },
    { key: "views", label: "Impressões", kind: "flow", hint: "Diferença do total de impressões da página de um dia para o outro." },
    { key: "interactions", label: "Interações", kind: "flow", hint: "Curtidas, comentários e compartilhamentos." },
    { key: "clicks", label: "Cliques", kind: "flow" },
    ENGAGEMENT("views", ["interactions", "clicks"], "Interações e cliques ÷ impressões (padrão do LinkedIn)."),
  ],
};

/** Social: Instagram/Facebook. O Google Meu Negócio usa a localização vinculada ao cliente. */
const SOCIAL_PERF = ["INSTAGRAM", "FACEBOOK", "TIKTOK", "YOUTUBE", "LINKEDIN"] as const;

export const PLATFORM_LABEL: Record<PerformancePlatform, string> = { INSTAGRAM: "Instagram", FACEBOOK: "Facebook", GOOGLE_BUSINESS: "Google Meu Negócio", YOUTUBE: "YouTube", LINKEDIN: "LinkedIn", TIKTOK: "TikTok" };

/** "Contar a partir de" por canal: guardado como meta especial, valor AAAAMMDD. */
export const SINCE_METRIC = "__since";

const sinceToDay = (n: number) => { const t = String(n); return `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`; };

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
async function dailySeries(path: string, token: string, metrics: string | string[], since: string, until: string, out: DayValues, key: string, errors: string[]) {
  let last = "a Meta não devolveu dados";
  for (const metric of Array.isArray(metrics) ? metrics : [metrics]) {
    try {
      const body = await graph<{ data?: { values?: { value: unknown; end_time: string }[] }[] }>(path, token, { metric, period: "day", since: String(unix(brMidnight(since))), until: String(unix(brMidnight(until))) });
      const values = body.data?.[0]?.values ?? [];
      for (const v of values) put(out, addDays(brDay(new Date(v.end_time)), -1), key, v.value);
      if (values.length) return;
    } catch (error) {
      last = error instanceof Error ? error.message : "falha";
    }
  }
  errors.push(`${key}: ${last}`);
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

type Breakdown = { name: string; value: number }[];

/** total_value com quebra (follow_type, city, age, gender...). */
async function breakdownTotal(path: string, token: string, params: Record<string, string>): Promise<Breakdown> {
  const body = await graph<{ data?: { total_value?: { breakdowns?: { results?: { dimension_values?: string[]; value?: unknown }[] }[] } }[] }>(path, token, { metric_type: "total_value", ...params });
  return (body.data?.[0]?.total_value?.breakdowns?.[0]?.results ?? [])
    .filter((r) => typeof r.value === "number")
    .map((r) => ({ name: (r.dimension_values ?? []).join(" "), value: r.value as number }));
}

/** Alcance em não seguidores de um dia. */
async function dayNonFollowerReach(path: string, token: string, day: string, out: DayValues) {
  const rows = await breakdownTotal(path, token, { metric: "reach", period: "day", breakdown: "follow_type", since: String(unix(brMidnight(day))), until: String(unix(brMidnight(addDays(day, 1)))) }).catch(() => null);
  if (rows?.length) put(out, day, "nonFollowerReach", rows.filter((r) => r.name === "NON_FOLLOWER").reduce((a, r) => a + r.value, 0));
}

/** Hora do dia num fuso. */
const tzHour = (d: Date, tz: string) => Number(d.toLocaleString("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }));

/** Média de seguidores online por hora (já no horário de Brasília). A Meta entrega as horas no horário do Pacífico. */
async function instagramOnlineHours(path: string, token: string, day: string): Promise<number[] | null> {
  const body = await graph<{ data?: { values?: { value?: Record<string, number>; end_time: string }[] }[] }>(path, token, { metric: "online_followers", period: "lifetime", since: String(unix(brMidnight(addDays(day, -6)))), until: String(unix(brMidnight(addDays(day, 1)))) });
  const hours = Array<number>(24).fill(0);
  let days = 0;
  for (const v of body.data?.[0]?.values ?? []) {
    const entries = Object.entries(v.value ?? {});
    if (!entries.length) continue;
    const at = new Date(v.end_time);
    const shift = (tzHour(at, TZ) - tzHour(at, "America/Los_Angeles") + 24) % 24;
    for (const [h, n] of entries) hours[(Number(h) + shift) % 24]! += n;
    days++;
  }
  return days ? hours.map((n) => Math.round(n / days)) : null;
}

/** Público dos seguidores do Instagram: cidades, idade e gênero (contas com 100 seguidores ou mais). */
async function instagramDemographics(path: string, token: string) {
  const one = async (breakdown: string) => {
    for (const timeframe of [null, "this_month", "last_90_days"]) {
      try {
        const rows = await breakdownTotal(path, token, { metric: "follower_demographics", period: "lifetime", breakdown, ...(timeframe ? { timeframe } : {}) });
        if (rows.length) return rows.sort((a, b) => b.value - a.value);
      } catch { /* tenta o próximo formato */ }
    }
    return [];
  };
  const [city, age, gender] = await Promise.all([one("city"), one("age"), one("gender")]);
  return city.length || age.length || gender.length ? { city: city.slice(0, 8), age: age.sort((a, b) => a.name.localeCompare(b.name)), gender } : null;
}

interface InsightRow { kind: string; data: unknown }

interface PostRow { externalId: string; format: string | null; caption: string | null; permalink: string | null; thumbnailUrl: string | null; publishedAt: Date; metrics: Values }

/** Dias relidos a cada leitura (Instagram e Facebook). */
const RECENT_DAYS = 3;

async function instagram(igId: string, token: string, day: string, backfillFrom: string | null) {
  const out: DayValues = {};
  const errors: string[] = [];
  const account = await graph<{ followers_count?: number }>(`/${igId}`, token, { fields: "followers_count" });
  put(out, day, "followers", account.followers_count);
  const path = `/${igId}/insights`;
  // Relê os últimos dias: a Meta consolida os números em até 48 h e um dia que a leitura
  // falhou não fica faltando para sempre.
  const recent = Array.from({ length: RECENT_DAYS }, (_, i) => addDays(day, -i));
  await Promise.all([
    dailySeries(path, token, "reach", backfillFrom ?? addDays(day, -(RECENT_DAYS - 1)), addDays(day, 1), out, "reach", errors),
    ...recent.flatMap((d) => [
      dayTotal(path, token, "views", d, out, "views", errors),
      dayTotal(path, token, "total_interactions", d, out, "interactions", errors),
      dayTotal(path, token, "profile_views", d, out, "profileViews", errors),
      dayTotal(path, token, "website_clicks", d, out, "linkClicks", errors),
      // Números extras: se a Meta não liberar, ficam só sem aparecer.
      dayTotal(path, token, "saves", d, out, "saves", []),
      dayTotal(path, token, "shares", d, out, "shares", []),
      dayNonFollowerReach(path, token, d, out),
    ]),
    // Novos seguidores por dia (a Meta guarda só os últimos 30 dias).
    dailySeries(path, token, "follower_count", backfillFrom ?? addDays(day, -(RECENT_DAYS - 1)), addDays(day, 1), out, "newFollowers", []),
  ]);
  const insights: InsightRow[] = [];
  const [hours, demographics] = await Promise.all([instagramOnlineHours(path, token, day).catch(() => null), instagramDemographics(path, token).catch(() => null)]);
  if (hours) insights.push({ kind: "onlineHours", data: { hours } });
  if (demographics) insights.push({ kind: "demographics", data: demographics });

  const posts: PostRow[] = [];
  const media = await graph<{ data?: { id: string; caption?: string; media_type?: string; media_product_type?: string; permalink?: string; thumbnail_url?: string; media_url?: string; timestamp: string; like_count?: number; comments_count?: number }[] }>(
    `/${igId}/media`, token, { fields: "id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count", limit: "30" },
  ).catch((e: Error) => { errors.push(`posts: ${e.message}`); return { data: [] }; });
  const cutoff = Date.now() - 62 * 86_400_000;
  for (const m of media.data ?? []) {
    if (new Date(m.timestamp).getTime() < cutoff) continue;
    const metrics: Values = { interactions: (m.like_count ?? 0) + (m.comments_count ?? 0) };
    const NAME: Record<string, string> = { total_interactions: "interactions", saved: "saves" };
    for (const metric of ["reach,views,total_interactions,saved,shares", "reach,views,total_interactions"]) {
      try {
        const ins = await graph<{ data?: { name: string; values?: { value: unknown }[] }[] }>(`/${m.id}/insights`, token, { metric });
        for (const row of ins.data ?? []) {
          const value = row.values?.[0]?.value;
          if (typeof value === "number") metrics[NAME[row.name] ?? row.name] = value;
        }
        break;
      } catch { /* álbum antigo ou métrica indisponível: tenta menos métricas, senão fica com curtidas + comentários */ }
    }
    const format = m.media_product_type === "REELS" ? "Reels" : m.media_type === "CAROUSEL_ALBUM" ? "Carrossel" : m.media_type === "VIDEO" ? "Vídeo" : m.media_product_type === "STORY" ? "Story" : "Post";
    posts.push({ externalId: m.id, format, caption: m.caption ?? null, permalink: m.permalink ?? null, thumbnailUrl: m.thumbnail_url ?? m.media_url ?? null, publishedAt: new Date(m.timestamp), metrics });
  }
  return { out, errors, posts, insights };
}

const FB_SERIES = {
  reach: ["page_total_media_view_unique", "page_impressions_unique"],
  views: ["page_media_view", "page_impressions"],
  interactions: ["page_post_engagements"],
  newFollowers: ["page_daily_follows_unique", "page_fan_adds_unique"],
};

async function facebook(pageId: string, token: string, day: string, backfillFrom: string | null, connectionId: string) {
  const out: DayValues = {};
  const errors: string[] = [];
  const page = await graph<{ followers_count?: number; fan_count?: number }>(`/${pageId}`, token, { fields: "followers_count,fan_count" });
  put(out, day, "followers", page.followers_count ?? page.fan_count);
  const path = `/${pageId}/insights`;
  const since = backfillFrom ?? addDays(day, -(RECENT_DAYS - 1));
  const until = addDays(day, 1);
  await Promise.all([
    dailySeries(path, token, FB_SERIES.reach, since, until, out, "reach", errors),
    dailySeries(path, token, FB_SERIES.views, since, until, out, "views", errors),
    dailySeries(path, token, FB_SERIES.interactions, since, until, out, "interactions", errors),
    dailySeries(path, token, FB_SERIES.newFollowers, since, until, out, "newFollowers", []),
  ]);

  // Todos os posts da Página (permissão pages_read_engagement). Se a Meta negar, usa os que o sistema publicou.
  const cutoff = Date.now() - 62 * 86_400_000;
  try {
    const list = await graph<{ data?: { id: string; message?: string; permalink_url?: string; created_time: string; full_picture?: string; status_type?: string; shares?: { count?: number }; reactions?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } } }[] }>(
      `/${pageId}/published_posts`, token, { fields: "id,message,permalink_url,created_time,full_picture,status_type,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)", limit: "30" },
    );
    const posts: PostRow[] = [];
    for (const p of list.data ?? []) {
      if (new Date(p.created_time).getTime() < cutoff) continue;
      const metrics: Values = { interactions: (p.reactions?.summary?.total_count ?? 0) + (p.comments?.summary?.total_count ?? 0) + (p.shares?.count ?? 0) };
      for (const metric of ["post_total_media_view_unique", "post_impressions_unique"]) {
        const ins = await graph<{ data?: { values?: { value: unknown }[] }[] }>(`/${p.id}/insights`, token, { metric }).catch(() => null);
        const v = ins?.data?.[0]?.values?.[0]?.value;
        if (typeof v === "number") { metrics.reach = v; break; }
      }
      const format = p.status_type === "added_video" ? "Vídeo" : "Post";
      posts.push({ externalId: p.id, format, caption: p.message ?? null, permalink: p.permalink_url ?? null, thumbnailUrl: p.full_picture ?? null, publishedAt: new Date(p.created_time), metrics });
    }
    return { out, errors, posts };
  } catch { /* sem permissão para a lista: segue com os posts do sistema */ }

  // A lista de posts da Página exige uma permissão extra da Meta; usamos os posts que o
  // próprio sistema publicou e lemos os números de cada um.
  const posts: PostRow[] = [];
  const ours = await prisma.socialPost.findMany({
    where: { connectionId, platform: "FACEBOOK", status: "PUBLISHED", externalPostId: { not: null }, publishedAt: { gte: new Date(Date.now() - 62 * 86_400_000) } },
    select: { externalPostId: true, caption: true, permalink: true, publishedAt: true, format: true },
    take: 30,
  });
  for (const p of ours) {
    try {
      const n = await graph<{ full_picture?: string; shares?: { count?: number }; reactions?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } } }>(`/${p.externalPostId}`, token, { fields: "full_picture,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)" });
      const interactions = (n.reactions?.summary?.total_count ?? 0) + (n.comments?.summary?.total_count ?? 0) + (n.shares?.count ?? 0);
      posts.push({ externalId: p.externalPostId!, format: p.format === "REEL" ? "Reels" : "Post", caption: p.caption, permalink: p.permalink, thumbnailUrl: n.full_picture ?? null, publishedAt: p.publishedAt!, metrics: { interactions } });
    } catch { /* post apagado ou sem permissão de leitura: fica de fora do ranking */ }
  }
  return { out, errors, posts };
}

// ---------- YouTube (Data API, mesmo acesso da publicação) ----------

/** Relatório diário do YouTube Analytics (exige o escopo yt-analytics.readonly). */
export async function youtubeAnalyticsDays(token: string, from: string, to: string): Promise<DayValues> {
  const url = new URL("https://youtubeanalytics.googleapis.com/v2/reports");
  Object.entries({ ids: "channel==MINE", startDate: from, endDate: to, metrics: "views,likes,comments,estimatedMinutesWatched,subscribersGained,subscribersLost", dimensions: "day", sort: "day" }).forEach(([k, v]) => url.searchParams.set(k, v));
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  const b = (await r.json().catch(() => null)) as { rows?: [string, number, number, number, number, number, number][]; error?: { message?: string } } | null;
  if (!r.ok) throw new Error(b?.error?.message ?? `YouTube Analytics ${r.status}`);
  const out: DayValues = {};
  for (const [d, views, likes, comments, minutes, gained, lost] of b?.rows ?? []) out[d] = { views, interactions: likes + comments, watchMinutes: minutes, subsGained: gained, subsLost: lost };
  return out;
}

/** Totais do canal hoje; visualizações do dia = total de hoje menos a última foto. Vídeos: os que o sistema publicou. */
async function youtube(clientId: string, channelId: string, refreshToken: string, day: string, connectionId: string) {
  const token = await refreshYouTubeAccessToken(refreshToken);
  const get = async <T,>(path: string) => {
    const r = await fetch(`https://www.googleapis.com/youtube/v3/${path}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    const b = (await r.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
    if (!r.ok || !b) throw new Error(b?.error?.message ?? `YouTube ${r.status}`);
    return b;
  };
  const ch = await get<{ items?: { statistics?: { subscriberCount?: string; viewCount?: string; videoCount?: string } }[] }>(`channels?part=statistics&id=${channelId}`);
  const st = ch.items?.[0]?.statistics ?? {};
  const totalViews = Number(st.viewCount ?? NaN);
  const out: DayValues = {};
  put(out, day, "followers", Number(st.subscriberCount ?? NaN));
  put(out, day, "videos", Number(st.videoCount ?? NaN));
  put(out, day, "totalViews", totalViews);
  // Visualizações e interações por dia vêm do YouTube Analytics (atrasa 2 a 3 dias: relê 10).
  // Sem essa permissão (conexão antiga), cai na diferença do total de um dia para o outro.
  const daily = await youtubeAnalyticsDays(token, addDays(day, -10), day).catch(() => null);
  if (daily) Object.entries(daily).forEach(([d, v]) => Object.entries(v).forEach(([k, n]) => put(out, d, k, n)));
  else {
    const prev = await prisma.channelMetricDaily.findFirst({ where: { clientId, platform: "YOUTUBE", date: { lt: new Date(`${day}T00:00:00Z`) } }, orderBy: { date: "desc" }, select: { metrics: true } });
    const prevTotal = (prev?.metrics as Values | null)?.totalViews;
    if (typeof prevTotal === "number" && Number.isFinite(totalViews)) put(out, day, "views", Math.max(0, totalViews - prevTotal));
  }

  const posts: PostRow[] = [];
  const ours = await prisma.socialPost.findMany({ where: { connectionId, platform: "YOUTUBE", status: "PUBLISHED", externalPostId: { not: null }, publishedAt: { gte: new Date(Date.now() - 62 * 86_400_000) } }, select: { externalPostId: true, title: true, caption: true, permalink: true, publishedAt: true, format: true }, take: 50 });
  if (ours.length) {
    const stats = await get<{ items?: { id: string; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string } }[] }>(`videos?part=statistics&id=${ours.map((p) => p.externalPostId).join(",")}`).catch(() => ({ items: [] }));
    for (const p of ours) {
      const v = stats.items?.find((i) => i.id === p.externalPostId)?.statistics;
      if (!v) continue;
      posts.push({ externalId: p.externalPostId!, format: p.format === "REEL" ? "Short" : "Vídeo", caption: p.title ?? p.caption, permalink: p.permalink, thumbnailUrl: `https://i.ytimg.com/vi/${p.externalPostId}/hqdefault.jpg`, publishedAt: p.publishedAt!, metrics: { views: Number(v.viewCount ?? 0), interactions: Number(v.likeCount ?? 0) + Number(v.commentCount ?? 0) } });
    }
  }
  return { out, errors: [] as string[], posts };
}

// ---------- TikTok ----------

type TikTokVideo = { id: string; title?: string; video_description?: string; create_time?: number; cover_image_url?: string; share_url?: string; view_count?: number; like_count?: number; comment_count?: number; share_count?: number };

/**
 * Seguidores, curtidas e vídeos do perfil hoje. O TikTok não dá série diária: visualizações e
 * interações do dia são a diferença da soma dos últimos 100 vídeos para a última foto.
 */
async function tiktok(clientId: string, connectionId: string, day: string) {
  const token = await getTikTokAccessToken(connectionId);
  const out: DayValues = {};
  const errors: string[] = [];
  try {
    const u = await fetchTikTokUser(token);
    put(out, day, "followers", u.followers);
    put(out, day, "totalLikes", u.likes);
    put(out, day, "videos", u.videos);
  } catch (error) { errors.push(`perfil: ${error instanceof Error ? error.message : "falha"}`); }

  const videos: TikTokVideo[] = [];
  try {
    const fields = "id,title,video_description,create_time,cover_image_url,share_url,view_count,like_count,comment_count,share_count";
    let cursor: number | undefined;
    for (let page = 0; page < 5; page++) {
      const d = await tiktokApi<{ videos?: TikTokVideo[]; cursor?: number; has_more?: boolean }>(token, `/video/list/?fields=${fields}`, { method: "POST", body: { max_count: 20, ...(cursor ? { cursor } : {}) } });
      videos.push(...(d.videos ?? []));
      if (!d.has_more || !d.cursor) break;
      cursor = d.cursor;
    }
    const totals: Values = {
      totalViews: videos.reduce((n, v) => n + (v.view_count ?? 0), 0),
      totalInteractions: videos.reduce((n, v) => n + (v.like_count ?? 0) + (v.comment_count ?? 0) + (v.share_count ?? 0), 0),
    };
    Object.entries(totals).forEach(([k, v]) => put(out, day, k, v));
    const prev = await prisma.channelMetricDaily.findFirst({ where: { clientId, platform: "TIKTOK", date: { lt: new Date(`${day}T00:00:00Z`) } }, orderBy: { date: "desc" }, select: { metrics: true } });
    const pm = (prev?.metrics as Values | null) ?? {};
    ([["totalViews", "views"], ["totalInteractions", "interactions"]] as const).forEach(([total, key]) => {
      if (typeof pm[total] === "number") put(out, day, key, Math.max(0, totals[total]! - pm[total]!));
    });
  } catch (error) { errors.push(`vídeos: ${error instanceof Error ? error.message : "falha"}`); }

  const since = Date.now() - 62 * 86_400_000;
  const posts: PostRow[] = videos
    .filter((v) => v.create_time && v.create_time * 1000 >= since)
    .map((v) => ({
      externalId: v.id,
      format: "Vídeo",
      caption: v.title || v.video_description || null,
      permalink: v.share_url ?? null,
      thumbnailUrl: v.cover_image_url ?? null,
      publishedAt: new Date(v.create_time! * 1000),
      metrics: { views: v.view_count ?? 0, interactions: (v.like_count ?? 0) + (v.comment_count ?? 0) + (v.share_count ?? 0) },
    }));
  return { out, errors, posts };
}

// ---------- LinkedIn (página da empresa) ----------

/** Seguidores hoje; impressões, interações e cliques são totais acumulados: o dia é a diferença para a última foto. */
async function linkedin(clientId: string, orgUrn: string, token: string, day: string) {
  const headers = { Authorization: `Bearer ${token}`, "LinkedIn-Version": "202601", "X-Restli-Protocol-Version": "2.0.0" };
  const out: DayValues = {};
  const errors: string[] = [];
  const urn = encodeURIComponent(orgUrn);
  try {
    const r = await fetch(`https://api.linkedin.com/rest/networkSizes/${urn}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`, { headers, cache: "no-store" });
    const b = (await r.json().catch(() => null)) as { firstDegreeSize?: number; message?: string } | null;
    if (!r.ok) throw new Error(b?.message ?? `LinkedIn ${r.status}`);
    put(out, day, "followers", b?.firstDegreeSize);
  } catch (error) { errors.push(`followers: ${error instanceof Error ? error.message : "falha"}`); }
  try {
    const r = await fetch(`https://api.linkedin.com/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${urn}`, { headers, cache: "no-store" });
    const b = (await r.json().catch(() => null)) as { elements?: { totalShareStatistics?: { impressionCount?: number; clickCount?: number; likeCount?: number; commentCount?: number; shareCount?: number } }[]; message?: string } | null;
    if (!r.ok) throw new Error(b?.message ?? `LinkedIn ${r.status}`);
    const t = b?.elements?.[0]?.totalShareStatistics;
    if (t) {
      const totals: Values = { totalViews: t.impressionCount ?? 0, totalInteractions: (t.likeCount ?? 0) + (t.commentCount ?? 0) + (t.shareCount ?? 0), totalClicks: t.clickCount ?? 0 };
      Object.entries(totals).forEach(([k, v]) => put(out, day, k, v));
      const prev = await prisma.channelMetricDaily.findFirst({ where: { clientId, platform: "LINKEDIN", date: { lt: new Date(`${day}T00:00:00Z`) } }, orderBy: { date: "desc" }, select: { metrics: true } });
      const pm = (prev?.metrics as Values | null) ?? {};
      ([["totalViews", "views"], ["totalInteractions", "interactions"], ["totalClicks", "clicks"]] as const).forEach(([total, key]) => {
        if (typeof pm[total] === "number") put(out, day, key, Math.max(0, totals[total]! - pm[total]!));
      });
    }
  } catch (error) { errors.push(`views: ${error instanceof Error ? error.message : "falha"}`); }
  return { out, errors, posts: [] as PostRow[] };
}

// ---------- Google Meu Negócio (Business Profile Performance API) ----------

const GBP_METRICS: [string, string][] = [
  ["CALL_CLICKS", "calls"],
  ["BUSINESS_DIRECTION_REQUESTS", "directions"],
  ["WEBSITE_CLICKS", "websiteClicks"],
  ["BUSINESS_CONVERSATIONS", "messages"],
  ["BUSINESS_IMPRESSIONS_DESKTOP_SEARCH", "searchViews"],
  ["BUSINESS_IMPRESSIONS_MOBILE_SEARCH", "searchViews"],
  ["BUSINESS_IMPRESSIONS_DESKTOP_MAPS", "mapsViews"],
  ["BUSINESS_IMPRESSIONS_MOBILE_MAPS", "mapsViews"],
];

/** Série diária de um intervalo (o Google guarda ~18 meses e atrasa uns 3 dias). */
async function googleBusinessDays(agencyId: string, locationId: string, from: string, to: string): Promise<DayValues> {
  return withGoogleBusinessToken(agencyId, async (token) => {
    const url = new URL(`https://businessprofileperformance.googleapis.com/v1/locations/${locationId.split("/").pop()}:fetchMultiDailyMetricsTimeSeries`);
    for (const [metric] of GBP_METRICS) url.searchParams.append("dailyMetrics", metric);
    const [fy, fm, fd] = from.split("-");
    const [ty, tm, td] = to.split("-");
    Object.entries({ "dailyRange.start_date.year": fy, "dailyRange.start_date.month": fm, "dailyRange.start_date.day": fd, "dailyRange.end_date.year": ty, "dailyRange.end_date.month": tm, "dailyRange.end_date.day": td }).forEach(([k, v]) => url.searchParams.set(k, String(Number(v))));
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    const body = (await response.json().catch(() => null)) as { error?: { message?: string }; multiDailyMetricTimeSeries?: { dailyMetricTimeSeries?: { dailyMetric: string; timeSeries?: { datedValues?: { date: { year: number; month: number; day: number }; value?: string }[] } }[] }[] } | null;
    if (!response.ok) throw new Error(body?.error?.message ?? `Google ${response.status}`);
    const out: DayValues = {};
    for (const group of body?.multiDailyMetricTimeSeries ?? []) {
      for (const series of group.dailyMetricTimeSeries ?? []) {
        const key = GBP_METRICS.find(([m]) => m === series.dailyMetric)?.[1];
        if (!key) continue;
        for (const dv of series.timeSeries?.datedValues ?? []) {
          const day = `${dv.date.year}-${String(dv.date.month).padStart(2, "0")}-${String(dv.date.day).padStart(2, "0")}`;
          const row = (out[day] ??= {});
          row[key] = (row[key] ?? 0) + Number(dv.value ?? 0);
        }
      }
    }
    return out;
  });
}

export interface SearchKeyword { keyword: string; value: number; threshold: boolean }

/** Termos pesquisados que mostraram o perfil num mês. Termo com pouca busca vem só como "menos de N". */
async function googleBusinessKeywords(agencyId: string, locationId: string, month: string): Promise<SearchKeyword[]> {
  return withGoogleBusinessToken(agencyId, async (token) => {
    const [y, m] = month.split("-").map(Number) as [number, number];
    const items: SearchKeyword[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 5; page++) {
      const url = new URL(`https://businessprofileperformance.googleapis.com/v1/locations/${locationId.split("/").pop()}/searchkeywords/impressions/monthly`);
      Object.entries({ "monthlyRange.startMonth.year": y, "monthlyRange.startMonth.month": m, "monthlyRange.endMonth.year": y, "monthlyRange.endMonth.month": m, pageSize: 100 }).forEach(([k, v]) => url.searchParams.set(k, String(v)));
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      const body = (await response.json().catch(() => null)) as { error?: { message?: string }; nextPageToken?: string; searchKeywordsCounts?: { searchKeyword?: string; insightsValue?: { value?: string; threshold?: string } }[] } | null;
      if (!response.ok) throw new Error(body?.error?.message ?? `Google ${response.status}`);
      for (const k of body?.searchKeywordsCounts ?? []) {
        if (!k.searchKeyword) continue;
        const exact = k.insightsValue?.value;
        items.push({ keyword: k.searchKeyword, value: Number(exact ?? k.insightsValue?.threshold ?? 0), threshold: exact == null });
      }
      pageToken = body?.nextPageToken;
      if (!pageToken) break;
    }
    return items.sort((a, b) => b.value - a.value || Number(a.threshold) - Number(b.threshold)).slice(0, 30);
  });
}

/** Guarda as buscas dos últimos meses fechados (o mês passado é sempre relido). */
async function snapshotGoogleKeywords(location: { agencyId: string; clientId: string; locationId: string }, months: number) {
  const keys = monthKeys(months + 1).slice(0, -1);
  const have = new Set((await prisma.channelInsight.findMany({ where: { clientId: location.clientId, platform: "GOOGLE_BUSINESS", kind: { startsWith: "keywords:" } }, select: { kind: true } })).map((r) => r.kind));
  for (const key of keys) {
    if (have.has(`keywords:${key}`) && key !== keys[keys.length - 1]) continue;
    const items = await googleBusinessKeywords(location.agencyId, location.locationId, key).catch(() => []);
    if (items.length) await saveInsights(location, "GOOGLE_BUSINESS", [{ kind: `keywords:${key}`, data: { items } }]);
  }
}

async function snapshotGoogleBusiness(clientId: string, history: boolean): Promise<{ ok: boolean; detail: string }> {
  const location = await prisma.googleBusinessLocation.findUnique({ where: { clientId } });
  if (!location) return { ok: false, detail: "sem localização vinculada" };
  const yesterday = addDays(brDay(new Date()), -1);
  const has = await prisma.channelMetricDaily.count({ where: { clientId, platform: "GOOGLE_BUSINESS" } });
  // Sempre relê os últimos 10 dias (o Google completa os números com atraso).
  const from = history || has === 0 ? `${monthKeys(13)[0]}-01` : addDays(yesterday, -10);
  const out = await googleBusinessDays(location.agencyId, location.locationId, from, yesterday);
  await saveDays(location, "GOOGLE_BUSINESS", out);
  await snapshotGoogleKeywords(location, history ? 6 : 2).catch(() => undefined);
  return { ok: true, detail: `${Object.keys(out).length} dia(s) do Google Meu Negócio` };
}

// ---------- gravação ----------

/** Busca os números de ontem (e, na primeira vez, até 28 dias para trás) de um canal conectado. */
export async function snapshotConnection(connectionId: string): Promise<{ ok: boolean; detail: string }> {
  const connection = await prisma.socialConnection.findUnique({ where: { id: connectionId } });
  if (!connection || connection.status !== "ACTIVE" || !(SOCIAL_PERF as readonly string[]).includes(connection.platform)) return { ok: false, detail: "canal inativo" };
  const platform = connection.platform as PerformancePlatform;
  const day = addDays(brDay(new Date()), -1);
  const has = await prisma.channelMetricDaily.count({ where: { clientId: connection.clientId, platform } });
  const backfillFrom = has === 0 ? addDays(day, -27) : null;
  const token = platform === "TIKTOK" ? "" : decryptSecret(connection.accessTokenEnc);

  const result =
    platform === "TIKTOK" ? await tiktok(connection.clientId, connection.id, day)
    : platform === "INSTAGRAM" ? await instagram(connection.externalId, token, day, backfillFrom)
    : platform === "LINKEDIN" ? await linkedin(connection.clientId, connection.externalId, token, day)
    : platform === "YOUTUBE" ? await youtube(connection.clientId, connection.externalId, token, day, connection.id)
    : await facebook(connection.externalId, token, day, backfillFrom, connection.id);

  await saveDays(connection, platform, result.out);
  await saveInsights(connection, platform, "insights" in result ? (result.insights as InsightRow[]) : []);
  if (platform === "INSTAGRAM") await accumulateOnlineMonths(connection, token).catch((error) => console.error("ig_online_month_failed", connection.id, error));
  for (const post of result.posts) {
    const data = { agencyId: connection.agencyId, clientId: connection.clientId, platform, ...post };
    await prisma.channelPost.upsert({ where: { platform_externalId: { platform, externalId: post.externalId } }, create: data, update: data });
  }
  return { ok: result.errors.length === 0, detail: `${Object.keys(result.out).length} dia(s), ${result.posts.length} post(s)${result.errors.length ? ` · ${result.errors.join(" | ")}` : ""}` };
}

async function saveInsights(connection: { agencyId: string; clientId: string }, platform: PerformancePlatform, rows: InsightRow[]) {
  for (const row of rows) {
    const data = row.data as object;
    await prisma.channelInsight.upsert({ where: { clientId_platform_kind: { clientId: connection.clientId, platform, kind: row.kind } }, create: { agencyId: connection.agencyId, clientId: connection.clientId, platform, kind: row.kind, data }, update: { data } });
  }
}

type OnlineMonth = { sum: number[][]; count: number[][]; days: string[] };

/**
 * Foto mensal do público online do Instagram (grade 7 × 24 em Brasília), para comparar meses.
 * A Meta só guarda 30 dias: cada leitura pega os últimos 29 e soma os dias que ainda não entraram.
 */
async function accumulateOnlineMonths(connection: { agencyId: string; clientId: string; externalId: string }, token: string) {
  const now = Math.floor(Date.now() / 1000);
  const body = await graph<{ data?: { values?: { value?: Record<string, number>; end_time?: string }[] }[] }>(`/${connection.externalId}/insights`, token, { metric: "online_followers", period: "lifetime", since: String(now - 29 * 86_400), until: String(now) });
  const byMonth = new Map<string, { day: string; value: Record<string, number>; dayStart: number }[]>();
  for (const v of body.data?.[0]?.values ?? []) {
    if (!v.value || !v.end_time || !Object.keys(v.value).length) continue;
    const dayStart = new Date(v.end_time).getTime() - 24 * 3600_000;
    const day = new Date(v.end_time).toISOString().slice(0, 10);
    const month = brDay(new Date(dayStart + 12 * 3600_000)).slice(0, 7);
    byMonth.set(month, [...(byMonth.get(month) ?? []), { day, value: v.value, dayStart }]);
  }
  for (const [month, entries] of byMonth) {
    const where = { clientId_platform_kind: { clientId: connection.clientId, platform: "INSTAGRAM" as const, kind: `onlineMonth:${month}` } };
    const prev = (await prisma.channelInsight.findUnique({ where, select: { data: true } }))?.data as OnlineMonth | undefined;
    const data: OnlineMonth = prev ?? { sum: Array.from({ length: 7 }, () => Array<number>(24).fill(0)), count: Array.from({ length: 7 }, () => Array<number>(24).fill(0)), days: [] };
    let changed = false;
    for (const e of entries) {
      if (data.days.includes(e.day)) continue;
      for (const [h, n] of Object.entries(e.value)) {
        const sp = new Date(e.dayStart + Number(h) * 3600_000 - 3 * 3600_000);
        data.sum[sp.getUTCDay()]![sp.getUTCHours()]! += n;
        data.count[sp.getUTCDay()]![sp.getUTCHours()]! += 1;
      }
      data.days.push(e.day);
      changed = true;
    }
    if (changed) await prisma.channelInsight.upsert({ where, create: { agencyId: connection.agencyId, clientId: connection.clientId, platform: "INSTAGRAM", kind: `onlineMonth:${month}`, data }, update: { data } });
  }
}

/** Grades mensais guardadas do público online (mais recente primeiro). */
export async function getOnlineMonths(clientId: string): Promise<{ key: string; label: string; days: number; grid: number[][] }[]> {
  const rows = await prisma.channelInsight.findMany({ where: { clientId, platform: "INSTAGRAM", kind: { startsWith: "onlineMonth:" } }, orderBy: { kind: "desc" }, take: 12 });
  return rows.map((r) => {
    const d = r.data as OnlineMonth;
    const key = r.kind.slice(12);
    return { key, label: monthLabel(key), days: d.days.length, grid: d.sum.map((row, i) => row.map((v, h) => (d.count[i]![h] ? v / d.count[i]![h]! : 0))) };
  });
}

async function saveDays(connection: { agencyId: string; clientId: string }, platform: PerformancePlatform, out: DayValues) {
  for (const [date, values] of Object.entries(out)) {
    const where = { clientId_platform_date: { clientId: connection.clientId, platform, date: new Date(`${date}T00:00:00Z`) } };
    const prev = await prisma.channelMetricDaily.findUnique({ where, select: { metrics: true } });
    const metrics = { ...((prev?.metrics as Values | null) ?? {}), ...values };
    await prisma.channelMetricDaily.upsert({ where, create: { agencyId: connection.agencyId, clientId: connection.clientId, platform, date: where.clientId_platform_date.date, metrics }, update: { metrics } });
  }
}

/** Total de um intervalo (até 30 dias por chamada, então divide e soma). */
async function rangeTotal(path: string, token: string, metric: string, from: string, to: string): Promise<number | null> {
  let total: number | null = null;
  const [name, dimension] = metric.split(":") as [string, string | undefined];
  for (let start = from; start < to; start = addDays(start, 30)) {
    const end = addDays(start, 30) < to ? addDays(start, 30) : to;
    if (dimension) {
      const rows = await breakdownTotal(path, token, { metric: name, period: "day", breakdown: "follow_type", since: String(unix(brMidnight(start))), until: String(unix(brMidnight(end))) });
      if (rows.length) total = (total ?? 0) + rows.filter((r) => r.name === dimension).reduce((a, r) => a + r.value, 0);
      continue;
    }
    const body = await graph<{ data?: { total_value?: { value: unknown } }[] }>(path, token, { metric, period: "day", metric_type: "total_value", since: String(unix(brMidnight(start))), until: String(unix(brMidnight(end))) });
    const v = body.data?.[0]?.total_value?.value;
    if (typeof v === "number") total = (total ?? 0) + v;
  }
  return total;
}

/**
 * Meses anteriores (até 12) que a Meta ainda guarda. Instagram: total do mês, gravado no dia 1
 * com a marca _m (só em mês que ainda não tem nenhuma foto). Facebook: série diária.
 * Seguidores não têm histórico na Meta: começam a contar no dia da primeira leitura.
 */
export async function backfillHistory(clientId: string, months = 12) {
  const connections = await prisma.socialConnection.findMany({ where: { clientId, status: "ACTIVE", platform: { in: [...SOCIAL_PERF] } } });
  const today = brDay(new Date());
  const firstOfThisMonth = `${today.slice(0, 7)}-01`;
  const results: { platform: string; detail: string }[] = [];
  for (const c of connections) {
    const platform = c.platform as PerformancePlatform;
    const token = decryptSecret(c.accessTokenEnc);
    const existing = await prisma.channelMetricDaily.findMany({ where: { clientId, platform }, select: { date: true, metrics: true } });
    // Por mês, quais números já existem (um mês pode ter só o alcance diário da primeira leitura).
    const present = new Map<string, Set<string>>();
    for (const r of existing) {
      const k = r.date.toISOString().slice(0, 7);
      const set = present.get(k) ?? new Set<string>();
      Object.keys(r.metrics as Values).forEach((m) => set.add(m));
      present.set(k, set);
    }
    const dailyOnFirst = new Set(existing.filter((r) => r.date.toISOString().endsWith("-01T00:00:00.000Z") && !(r.metrics as Values)._m).map((r) => r.date.toISOString().slice(0, 7)));
    const keys = monthKeys(months + 1).slice(0, -1);
    try {
      if (platform === "YOUTUBE") {
        const first = await snapshotConnection(c.id);
        try {
          const days = await youtubeAnalyticsDays(await refreshYouTubeAccessToken(token), `${keys[0]}-01`, today);
          await saveDays(c, platform, days);
          results.push({ platform, detail: `${Object.keys(days).length} dia(s) do YouTube recuperado(s)` });
        } catch {
          results.push({ platform, detail: `YouTube: ${first.ok ? "reconecte o YouTube no perfil do cliente para liberar o histórico de visualizações" : first.detail}` });
        }
      } else if (platform === "LINKEDIN" || platform === "TIKTOK") {
        // Sem histórico na API: pelo menos faz a primeira leitura agora.
        const first = await snapshotConnection(c.id);
        results.push({ platform, detail: `${PLATFORM_LABEL[platform]}: ${first.ok ? "primeira leitura feita, histórico conta daqui pra frente" : first.detail}` });
      } else if (platform === "INSTAGRAM") {
        const out: DayValues = {};
        let filled = 0;
        for (const key of keys.filter((k) => !dailyOnFirst.has(k))) {
          const have = present.get(key) ?? new Set<string>();
          const from = `${key}-01`;
          const [y, m] = key.split("-").map(Number) as [number, number];
          const to = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
          const path = `/${c.externalId}/insights`;
          const pairs = await Promise.all(
            [["reach", "reach"], ["views", "views"], ["total_interactions", "interactions"], ["profile_views", "profileViews"], ["website_clicks", "linkClicks"], ["saves", "saves"], ["shares", "shares"], ["reach:NON_FOLLOWER", "nonFollowerReach"]].filter(([, k]) => !have.has(k!)).map(async ([metric, k]) => [k, await rangeTotal(path, token, metric!, from, to).catch(() => null)] as const),
          );
          const values = Object.fromEntries(pairs.filter(([, v]) => v != null)) as Values;
          if (Object.keys(values).length) { out[from] = { ...values, _m: 1 }; filled++; }
        }
        await saveDays(c, platform, out);
        // Novos seguidores dia a dia dos últimos 30 dias (é tudo o que a Meta guarda).
        const followersOut: DayValues = {};
        await dailySeries(`/${c.externalId}/insights`, token, "follower_count", addDays(today, -29), today, followersOut, "newFollowers", []);
        await saveDays(c, platform, followersOut);
        results.push({ platform, detail: `${filled} mês(es) do Instagram recuperado(s)` });
      } else {
        const out: DayValues = {};
        const errors: string[] = [];
        const start = `${keys[0]}-01`;
        for (let from = start; from < firstOfThisMonth; from = addDays(from, 90)) {
          const to = addDays(from, 90) < firstOfThisMonth ? addDays(from, 90) : firstOfThisMonth;
          const path = `/${c.externalId}/insights`;
          await Promise.all([
            dailySeries(path, token, FB_SERIES.reach, from, to, out, "reach", errors),
            dailySeries(path, token, FB_SERIES.views, from, to, out, "views", errors),
            dailySeries(path, token, FB_SERIES.interactions, from, to, out, "interactions", errors),
            dailySeries(path, token, FB_SERIES.newFollowers, from, to, out, "newFollowers", []),
          ]);
        }
        await saveDays(c, platform, out);
        results.push({ platform, detail: `${Object.keys(out).length} dia(s) do Facebook recuperado(s)` });
      }
    } catch (error) {
      results.push({ platform, detail: error instanceof Error ? error.message : "falha" });
    }
  }
  if (await prisma.googleBusinessLocation.count({ where: { clientId } })) {
    try {
      results.push({ platform: "GOOGLE_BUSINESS", detail: (await snapshotGoogleBusiness(clientId, true)).detail + " recuperado(s)" });
    } catch (error) {
      results.push({ platform: "GOOGLE_BUSINESS", detail: `Google Meu Negócio: ${error instanceof Error ? error.message : "falha"}` });
    }
  }
  return results;
}

/** Todos os canais conectados (de um cliente ou de todos). */
export async function snapshotChannels(clientId?: string) {
  const connections = await prisma.socialConnection.findMany({ where: { status: "ACTIVE", platform: { in: [...SOCIAL_PERF] }, ...(clientId ? { clientId } : {}) }, select: { id: true, clientId: true, platform: true } });
  const results: { clientId: string; platform: string; ok: boolean; detail: string }[] = [];
  const locations = await prisma.googleBusinessLocation.findMany({ where: clientId ? { clientId } : {}, select: { clientId: true } });
  for (const l of locations) {
    try {
      results.push({ clientId: l.clientId, platform: "GOOGLE_BUSINESS", ...(await snapshotGoogleBusiness(l.clientId, false)) });
    } catch (error) {
      results.push({ clientId: l.clientId, platform: "GOOGLE_BUSINESS", ok: false, detail: `gbp: ${error instanceof Error ? error.message : "falha"}` });
    }
  }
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
  /** Mesmo período (até o mesmo dia do mês) do mês anterior e do ano passado. */
  prevSame: Record<string, number | null>;
  lastYearSame: Record<string, number | null>;
  /** Base estimada (total do mês proporcional aos dias, ou média por dia): a comparação é aproximada. */
  prevEstimated: Record<string, boolean>;
  lastYearEstimated: Record<string, boolean>;
  prevLabel: string;
  lastYearLabel: string;
  /** Mês atual ainda incompleto: comparações são até o mesmo dia. */
  partialDay: number | null;
  firstMonth: string | null;
  /** Dados antes deste dia (AAAA-MM-DD) são ignorados. */
  since: string | null;
  goals: Record<string, number>;
  lastDay: string | null;
  /** Quando os números foram lidos da rede pela última vez (ISO). */
  readAt: string | null;
}

export interface FormatStat { platform: PerformancePlatform; format: string; posts: number; reach: number | null; views: number | null; interactions: number | null; engagement: number | null }
export interface HourStat { hour: number; posts: number; engagement: number }

export interface PerformanceData {
  channels: ChannelPerformance[];
  /** Média por publicação, por rede e formato, nos últimos 60 dias. */
  formats: FormatStat[];
  /** Horários (Brasília) em que as publicações dos últimos 60 dias tiveram mais engajamento. */
  postHours: HourStat[];
  /** Média de seguidores do Instagram online por hora (Brasília), dos últimos 7 dias. */
  onlineHours: number[] | null;
  demographics: { city: Breakdown; age: Breakdown; gender: Breakdown; updatedAt: string } | null;
  /** Buscas do Google que mostraram o perfil: último mês fechado e o anterior. */
  keywords: { month: string; label: string; items: SearchKeyword[]; prev: Record<string, number> | null } | null;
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

/** Preenche as métricas "rate" (conta sobre as outras) num conjunto de valores. */
function applyRates(defs: MetricDef[], values: Record<string, number | null>) {
  for (const def of defs) {
    if (def.kind !== "rate") continue;
    const parts = (def.num ?? []).map((k) => values[k]).filter((v): v is number => typeof v === "number");
    const den = values[def.den!];
    values[def.key] = parts.length && den ? (parts.reduce((a, b) => a + b, 0) / den) * (def.scale ?? 1) : null;
  }
}

/** Números por mês (13 meses: dá para comparar com o mesmo mês do ano passado) dos canais ativos do cliente. */
export async function getChannelPerformance(clientId: string): Promise<PerformanceData> {
  const social = await prisma.socialConnection.findMany({ where: { clientId, status: "ACTIVE", platform: { in: [...SOCIAL_PERF] } }, select: { platform: true, name: true, username: true }, orderBy: { platform: "desc" } });
  const location = await prisma.googleBusinessLocation.findUnique({ where: { clientId }, select: { name: true } });
  const ORDER: string[] = ["INSTAGRAM", "FACEBOOK", "GOOGLE_BUSINESS", "YOUTUBE", "TIKTOK", "LINKEDIN"];
  const connections = [...social, ...(location ? [{ platform: "GOOGLE_BUSINESS" as const, name: location.name, username: null }] : [])].sort((a, b) => ORDER.indexOf(a.platform) - ORDER.indexOf(b.platform));
  const keys = monthKeys(13);
  const from = new Date(`${keys[0]}-01T00:00:00Z`);
  const platforms = connections.map((c) => c.platform as PerformancePlatform);
  const [rows, goals, posts] = await Promise.all([
    prisma.channelMetricDaily.findMany({ where: { clientId, platform: { in: platforms }, date: { gte: from } }, orderBy: { date: "asc" } }),
    prisma.channelGoal.findMany({ where: { clientId, platform: { in: platforms } } }),
    prisma.channelPost.findMany({ where: { clientId, platform: { in: platforms }, publishedAt: { gte: new Date(Math.min(Date.now() - 60 * 86_400_000, new Date(`${keys[keys.length - 1]!}-01T03:00:00Z`).getTime())) } } }),
  ]);
  const insightRows = await prisma.channelInsight.findMany({ where: { clientId, platform: { in: platforms } } });

  const channels = connections.map((c): ChannelPerformance => {
    const platform = c.platform as PerformancePlatform;
    const defs = CHANNEL_METRICS[platform];
    const sinceGoal = goals.find((g) => g.platform === platform && g.metric === SINCE_METRIC);
    const since = sinceGoal ? sinceToDay(sinceGoal.target) : null;
    const mine = rows.filter((r) => r.platform === platform && (!since || r.date.toISOString().slice(0, 10) >= since));
    const months = keys.map((key): MonthValues => {
      const inMonth = mine.filter((r) => r.date.toISOString().startsWith(key));
      const values: Record<string, number | null> = {};
      for (const def of defs) {
        // Mês com total mensal do histórico (_m): vale só ele, para não somar com dias relidos depois.
        const monthly = inMonth.find((r) => (r.metrics as Values)._m && typeof (r.metrics as Values)[def.key] === "number");
        const present = (monthly ? [monthly] : inMonth).map((r) => (r.metrics as Values)[def.key]).filter((v): v is number => typeof v === "number");
        if (def.kind === "rate") continue;
        values[def.key] = present.length === 0 ? null : def.kind === "stock" ? present[present.length - 1]! : present.reduce((a, b) => a + b, 0);
      }
      applyRates(defs, values);
      return { key, label: monthLabel(key), values };
    });
    const visible = months.slice(1);
    const curKey = keys[keys.length - 1]!;
    const curRows = mine.filter((r) => r.date.toISOString().startsWith(curKey));
    const cutDay = curRows.length ? Number(curRows[curRows.length - 1]!.date.toISOString().slice(8, 10)) : 31;
    const samePeriod = (key: string | undefined) => {
      const out: Record<string, number | null> = {};
      const estimated: Record<string, boolean> = {};
      if (!key) return { out, estimated };
      const [y, m] = key.split("-").map(Number) as [number, number];
      const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const inMonth = mine.filter((r) => r.date.toISOString().startsWith(key));
      for (const def of defs) {
        if (def.kind === "rate") continue;
        let total: number | null = null;
        let lastStock: number | null = null;
        const hasMonthly = inMonth.some((r) => (r.metrics as Values)._m && typeof (r.metrics as Values)[def.key] === "number");
        for (const r of inMonth) {
          const mv = r.metrics as Values;
          const v = mv[def.key];
          if (typeof v !== "number") continue;
          if (hasMonthly && !mv._m) continue;
          const day = Number(r.date.toISOString().slice(8, 10));
          if (mv._m) { total = (total ?? 0) + (def.kind === "stock" ? v : (v * Math.min(cutDay, daysInMonth)) / daysInMonth); if (def.kind === "flow" && cutDay < daysInMonth) estimated[def.key] = true; }
          else if (day <= cutDay) { if (def.kind === "stock") lastStock = v; else total = (total ?? 0) + v; }
        }
        // Mês sem foto nesses dias (leitura começou depois): usa o total do mês proporcional aos dias.
        if (total == null && lastStock == null && def.kind === "flow") {
          const all = inMonth.map((r) => (r.metrics as Values)[def.key]).filter((v): v is number => typeof v === "number");
          if (all.length) { total = (all.reduce((x, y) => x + y, 0) / all.length) * Math.min(cutDay, daysInMonth); estimated[def.key] = true; }
        }
        out[def.key] = def.kind === "stock" ? lastStock ?? total : total;
      }
      applyRates(defs, out);
      for (const def of defs) if (def.kind === "rate" && [...(def.num ?? []), def.den!].some((k) => estimated[k])) estimated[def.key] = true;
      return { out, estimated };
    };
    const prev = samePeriod(keys[keys.length - 2]);
    const lastYear = samePeriod(keys[0]);
    const firstWithData = visible.find((mo) => Object.values(mo.values).some((v) => v != null));
    return {
      platform,
      name: c.name,
      username: c.username,
      metrics: defs,
      months: visible,
      current: months[months.length - 1]!,
      prevSame: prev.out,
      lastYearSame: lastYear.out,
      prevEstimated: prev.estimated,
      lastYearEstimated: lastYear.estimated,
      prevLabel: monthLabel(keys[keys.length - 2]!),
      lastYearLabel: monthLabel(keys[0]!),
      partialDay: curRows.length && cutDay < 28 ? cutDay : null,
      firstMonth: firstWithData?.key ?? null,
      goals: Object.fromEntries(goals.filter((g) => g.platform === platform && g.metric !== SINCE_METRIC).map((g) => [g.metric, g.target])),
      since,
      lastDay: mine.length ? mine[mine.length - 1]!.date.toISOString().slice(0, 10) : null,
      readAt: mine.length ? new Date(Math.max(...mine.map((r) => r.updatedAt.getTime()))).toISOString() : null,
    };
  });

  const score = (m: Values) => m.views ?? m.reach ?? m.interactions ?? 0;
  const sinceOf = new Map(channels.map((c) => [c.platform, c.since]));
  const counted = posts.filter((p) => { const s = sinceOf.get(p.platform as PerformancePlatform); return !s || p.publishedAt >= new Date(`${s}T03:00:00Z`); });
  const monthStart = new Date(`${keys[keys.length - 1]!}-01T03:00:00Z`);
  const recent = counted.filter((p) => p.publishedAt.getTime() >= Date.now() - 60 * 86_400_000);
  const topPosts = counted
    .filter((p) => p.publishedAt >= monthStart)
    .map((p) => ({ platform: p.platform as PerformancePlatform, format: p.format, caption: p.caption, permalink: p.permalink, thumbnailUrl: p.thumbnailUrl, publishedAt: p.publishedAt, metrics: p.metrics as Values }))
    .sort((a, b) => score(b.metrics) - score(a.metrics))
    .slice(0, 8);

  // Formatos: média por publicação.
  const avg = (list: Values[], key: string) => { const v = list.map((m) => m[key]).filter((n): n is number => typeof n === "number"); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const engagementOf = (m: Values) => { const base = m.reach ?? m.views; return base && typeof m.interactions === "number" ? (m.interactions / base) * 100 : null; };
  const groups = new Map<string, { platform: PerformancePlatform; format: string; metrics: Values[] }>();
  for (const p of recent) {
    const k = `${p.platform}|${p.format ?? "Post"}`;
    const g = groups.get(k) ?? { platform: p.platform as PerformancePlatform, format: p.format ?? "Post", metrics: [] };
    g.metrics.push(p.metrics as Values);
    groups.set(k, g);
  }
  const formats: FormatStat[] = [...groups.values()].map((g) => {
    const rates = g.metrics.map(engagementOf).filter((n): n is number => n != null);
    return { platform: g.platform, format: g.format, posts: g.metrics.length, reach: avg(g.metrics, "reach"), views: avg(g.metrics, "views"), interactions: avg(g.metrics, "interactions"), engagement: rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null };
  }).sort((a, b) => ORDER.indexOf(a.platform) - ORDER.indexOf(b.platform) || b.posts - a.posts);

  // Horários: engajamento médio das publicações por hora de Brasília (mín. 2 publicações na hora).
  const byHour = new Map<number, number[]>();
  for (const p of recent) {
    const e = engagementOf(p.metrics as Values);
    if (e == null) continue;
    const h = tzHour(p.publishedAt, TZ);
    byHour.set(h, [...(byHour.get(h) ?? []), e]);
  }
  const postHours: HourStat[] = [...byHour.entries()].filter(([, v]) => v.length >= 2).map(([hour, v]) => ({ hour, posts: v.length, engagement: v.reduce((a, b) => a + b, 0) / v.length })).sort((a, b) => b.engagement - a.engagement).slice(0, 3);

  const ig = (kind: string) => insightRows.find((r) => r.platform === "INSTAGRAM" && r.kind === kind);
  const onlineHours = ((ig("onlineHours")?.data as { hours?: number[] } | undefined)?.hours ?? null);
  const demo = ig("demographics");
  const demographics = demo ? { ...(demo.data as { city: Breakdown; age: Breakdown; gender: Breakdown }), updatedAt: demo.updatedAt.toISOString() } : null;
  const kw = insightRows.filter((r) => r.platform === "GOOGLE_BUSINESS" && r.kind.startsWith("keywords:")).sort((a, b) => b.kind.localeCompare(a.kind));
  const lastKw = kw[0];
  const prevKey = lastKw ? monthKeys(14).find((k, i, all) => all[i + 1] === lastKw.kind.slice(9)) : undefined;
  const prevKw = prevKey ? kw.find((r) => r.kind === `keywords:${prevKey}`) : undefined;
  const keywords = lastKw ? {
    month: lastKw.kind.slice(9),
    label: monthLabel(lastKw.kind.slice(9)),
    items: ((lastKw.data as { items?: SearchKeyword[] }).items ?? []).slice(0, 10),
    prev: prevKw ? Object.fromEntries(((prevKw.data as { items?: SearchKeyword[] }).items ?? []).map((i) => [i.keyword, i.value])) : null,
  } : null;

  return { channels, topPosts, formats, postHours, onlineHours, demographics, keywords, monthLabel: monthLabel(keys[keys.length - 1]!) };
}

/** Variação em % (null quando não há base). */
export function variation(current: number | null | undefined, base: number | null | undefined): number | null {
  if (current == null || base == null || base === 0) return null;
  return ((current - base) / base) * 100;
}
