"use client";

import { useMemo, useState } from "react";
import { ChartFrame } from "@/components/charts/ChartFrame";
import { AXIS_TEXT, GRID, dateLabel, dateTicks, legendLayout, niceTicks } from "@/components/charts/chart-utils";
import type { RankingResult } from "@/lib/competitor-comparison";

interface ChartProfile {
  id: string;
  username: string;
  isOwn: boolean;
  followers: number | null;
  snapshots: { day: Date; followers: number | null }[];
  posts: { timestamp: Date; likeCount: number | null; commentsCount: number | null }[];
  /** Desde quando o perfil é monitorado — posts de antes não entram nos gráficos por semana (senão a semana de um perfil novo compara com meses de histórico do Instagram de outro). */
  trackedSince: Date;
}

type Metric = "followers" | "engagement" | "interactions" | "posts";
const METRIC_LABEL: Record<Metric, string> = {
  followers: "Evolução de seguidores",
  engagement: "Engajamento por semana",
  interactions: "Interações por semana",
  posts: "Posts por semana",
};
const METRIC_HINT: Record<Metric, string> = {
  followers: "Variação percentual desde o primeiro registro do período. A legenda mostra o total atual e a variação.",
  engagement: "Média de (curtidas + comentários) dividida pelos seguidores, por semana. Mostra quem engaja mais, não só quem posta mais. Posts com curtidas ocultas ficam fora da média.",
  interactions: "Soma de curtidas + comentários de cada semana. Quem tem a linha mais alta teve mais interação total. A semana atual entra quando terminar.",
  posts: "Quantidade de posts publicados em cada semana. Quem tem a linha mais alta postou mais vezes. A semana atual entra quando terminar.",
};

const WEEK = 7 * 86_400_000;

/** Segunda-feira da semana do post, no horário de Brasília (post de domingo 22h fica no domingo). */
function weekStart(date: Date): number {
  const br = new Date(date.getTime() - 3 * 3600_000);
  const d = new Date(Date.UTC(br.getUTCFullYear(), br.getUTCMonth(), br.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.getTime();
}

/** Série do perfil no metric escolhido: seguidores vira pontos diários; os outros, um ponto por semana. */
function seriesFor(profile: ChartProfile, metric: Metric): { day: Date; value: number }[] {
  if (metric === "followers") {
    return profile.snapshots.filter((s): s is { day: Date; followers: number } => s.followers !== null).map((s) => ({ day: s.day, value: s.followers }));
  }
  // A semana atual só entra quando terminar (senão parece uma queda).
  const currentWeek = weekStart(new Date());
  const weeks = new Map<number, { count: number; interactions: number; visible: number; visibleInteractions: number }>();
  for (const post of profile.posts) {
    if (post.timestamp < profile.trackedSince) continue;
    const key = weekStart(post.timestamp);
    if (key >= currentWeek) continue;
    const w = weeks.get(key) ?? { count: 0, interactions: 0, visible: 0, visibleInteractions: 0 };
    const interactions = (post.likeCount ?? 0) + (post.commentsCount ?? 0);
    w.count += 1;
    w.interactions += interactions;
    if (post.likeCount !== null) { w.visible += 1; w.visibleInteractions += interactions; }
    weeks.set(key, w);
  }
  if (!weeks.size) return [];
  // Semana sem post vale 0 (sem isso a linha pulava a semana e escondia a pausa).
  const first = Math.max(Math.min(...weeks.keys()), weekStart(profile.trackedSince));
  const out: { day: Date; value: number }[] = [];
  for (let key = first; key < currentWeek; key += WEEK) {
    const w = weeks.get(key) ?? { count: 0, interactions: 0, visible: 0, visibleInteractions: 0 };
    const value = metric === "posts" ? w.count
      : metric === "interactions" ? w.interactions
      : profile.followers && w.visible ? (w.visibleInteractions / w.visible / profile.followers) * 100 : 0;
    out.push({ day: new Date(key), value });
  }
  return out;
}

interface RatePerf { ownPosts: number; ownRate: number | null; competitorPosts: number; competitorRate: number | null }

interface ComparisonData {
  rankings: RankingResult[];
  competitors: { id: string }[];
  hashtagMin: number;
  formatPerformance: (RatePerf & { format: string })[];
  timePerformance: (RatePerf & { label: string; start: number; end: number })[];
  hotPosts: { username: string; id: string; permalink: string | null; thumbnailUrl: string | null; caption: string | null; format: string; timestamp: Date; engagement: number; lift: number }[];
  scatter: { username: string; isOwn: boolean; postsPerWeek: number; engagementRate: number | null }[];
  opportunities: {
    hashtags: { tag: string; competitorCount: number; uses: number }[];
    formats: { format: string; competitorShare: number; ownShare: number; gap: number }[];
    timeRanges: { label: string; start: number; end: number; competitorCount: number; posts: number }[];
  };
}

// #FF2B00 (índice 0) é a cor da marca, reservada para o perfil do cliente — as demais evitam tons de laranja/vermelho para não confundir.
const COLORS = ["#FF2B00", "#175CD3", "#027A48", "#7A5AF8", "#0E7490", "#DB2777", "#475467"];
const number = (value: number) => Math.round(value).toLocaleString("pt-BR");
const decimal = (value: number) => value.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function rankingValue(ranking: RankingResult): string {
  if (ranking.value === null) return "Sem dados";
  if (ranking.key === "engagementRate") return `${ranking.value.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
  if (ranking.key === "postsPerWeek") return decimal(ranking.value);
  if (ranking.key === "followerGrowth") return `${ranking.value >= 0 ? "+" : ""}${ranking.value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
  return number(ranking.value);
}

function formatValue(metric: Metric, value: number): string {
  if (metric === "engagement") return `${value.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 2 })}%`;
  if (metric === "posts") return decimal(value);
  return number(value);
}

function TrendChart({ metric, profiles, days, width, height }: { metric: Metric; profiles: ChartProfile[]; days: number; width: number; height: number }) {
  const isFollowers = metric === "followers";
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [hover, setHover] = useState<number | null>(null);
  const series = useMemo(
    () =>
      profiles
        .map((profile, index) => ({
          ...profile,
          color: profile.isOwn ? COLORS[0]! : COLORS[(index % (COLORS.length - 1)) + 1]!,
          points: seriesFor(profile, metric),
        }))
        .filter((profile) => profile.points.length > 0),
    [profiles, metric],
  );
  const growth = (profile: (typeof series)[number], value: number) => {
    if (!isFollowers) return value;
    const base = profile.points[0]?.value ?? 0;
    return base > 0 ? ((value - base) / base) * 100 : 0;
  };
  const show = (profile: (typeof series)[number], value: number) => (isFollowers ? `${number(value)} (${growth(profile, value) >= 0 ? "+" : ""}${growth(profile, value).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%)` : formatValue(metric, value));

  // Eixo X sempre cobre o período escolhido (30, 90, 180 ou 365 dias), com ou sem registro.
  const now = Date.now();
  const start = isFollowers ? new Date(new Date(now - days * 86_400_000).toISOString().slice(0, 10)).getTime() : weekStart(new Date(now - days * 86_400_000));
  const end = isFollowers ? new Date(new Date(now).toISOString().slice(0, 10)).getTime() : weekStart(new Date()) - WEEK;
  const visible = series.filter((s) => !hidden.has(s.id));
  const allDates = Array.from(new Set(visible.flatMap((s) => s.points.map((p) => p.day.getTime())))).sort((a, b) => a - b);
  const firstData = series.length ? Math.min(...series.flatMap((s) => s.points.map((p) => p.day.getTime()))) : null;

  const legendTexts = series.map((s) => `@${s.username}${s.isOwn ? " (cliente)" : ""} · ${isFollowers ? `${number(s.points.at(-1)!.value)} · ${growth(s, s.points.at(-1)!.value) >= 0 ? "+" : ""}${growth(s, s.points.at(-1)!.value).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%` : `última semana: ${formatValue(metric, s.points.at(-1)!.value)}`}`);
  const left = 64;
  const right = 20;
  const top = 14;
  const plotW = width - left - right;
  const legend = legendLayout(legendTexts, plotW);
  const bottom = 30 + legend.height + 10;
  const plotH = Math.max(120, height - top - bottom);

  const values = visible.flatMap((s) => s.points.map((p) => growth(s, p.value)));
  const yTicks = niceTicks(isFollowers ? Math.min(0, ...values) : 0, Math.max(isFollowers ? 0 : 1, ...values));
  const yMin = yTicks[0]!;
  const yMax = yTicks.at(-1)!;
  const x = (ts: number) => left + ((ts - start) / Math.max(1, end - start)) * plotW;
  const y = (v: number) => top + ((yMax - v) / Math.max(1e-9, yMax - yMin)) * plotH;
  const tickLabel = (v: number) => (isFollowers ? `${v > 0 ? "+" : ""}${v.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%` : formatValue(metric, v));
  const spanDays = (end - start) / 86_400_000;
  const dense = allDates.length > plotW / 10;

  function onMove(e: React.PointerEvent<SVGSVGElement>) {
    if (!allDates.length) return;
    const r = e.currentTarget.getBoundingClientRect();
    const ts = start + ((e.clientX - r.left - left) / plotW) * (end - start);
    let best = allDates[0]!;
    for (const d of allDates) if (Math.abs(d - ts) < Math.abs(best - ts)) best = d;
    setHover(best);
  }
  const hoverRows = hover === null ? [] : visible
    .map((s) => ({ s, p: s.points.find((p) => p.day.getTime() === hover) }))
    .filter((r): r is { s: (typeof visible)[number]; p: { day: Date; value: number } } => Boolean(r.p))
    .sort((a, b) => growth(b.s, b.p.value) - growth(a.s, a.p.value));
  const toggle = (id: string) => setHidden((h) => { const next = new Set(h); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  return (
    <div className="relative" style={{ width, height: top + plotH + bottom }}>
      <svg data-chart width={width} height={top + plotH + bottom} viewBox={`0 0 ${width} ${top + plotH + bottom}`} role="img" aria-label={METRIC_LABEL[metric]} onPointerMove={onMove} onPointerLeave={() => setHover(null)} fontFamily="Inter, Arial, sans-serif">
        {yTicks.map((t) => (
          <g key={t}>
            <line x1={left} x2={width - right} y1={y(t)} y2={y(t)} stroke={GRID} />
            <text x={left - 8} y={y(t) + 4} textAnchor="end" fill={AXIS_TEXT} fontSize="11">{tickLabel(t)}</text>
          </g>
        ))}
        {dateTicks(start, end, plotW).map((t, i, all) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={top + plotH} y2={top + plotH + 4} stroke={AXIS_TEXT} />
            <text x={x(t)} y={top + plotH + 17} textAnchor={i === 0 ? "start" : i === all.length - 1 ? "end" : "middle"} fill={AXIS_TEXT} fontSize="11">{dateLabel(t, spanDays)}</text>
          </g>
        ))}
        {firstData === null ? (
          <text x={left + plotW / 2} y={top + plotH / 2} textAnchor="middle" fill={AXIS_TEXT} fontSize="13">Sem registros neste período.</text>
        ) : firstData - start > 2 * 86_400_000 ? (
          <g>
            <rect x={left} y={top} width={Math.max(0, x(firstData) - left)} height={plotH} fill="rgba(152, 162, 179, 0.10)" />
            {x(firstData) - left > 110 ? <text x={left + (x(firstData) - left) / 2} y={top + plotH / 2} textAnchor="middle" fill={AXIS_TEXT} fontSize="11">Sem registros antes de {dateLabel(firstData, 0)}</text> : null}
          </g>
        ) : null}
        {visible.map((s) => {
          const path = s.points.map((p, i) => `${i ? "L" : "M"} ${x(p.day.getTime())} ${y(growth(s, p.value))}`).join(" ");
          const faded = hover !== null && hoverRows[0]?.s.id !== s.id && !s.isOwn;
          return (
            <g key={s.id} opacity={faded ? 0.75 : 1}>
              {s.points.length > 1 && <path d={path} fill="none" stroke={s.color} strokeWidth={s.isOwn ? 3 : 2} strokeLinecap="round" strokeLinejoin="round" />}
              {(!dense || s.points.length === 1) && s.points.map((p) => <circle key={p.day.getTime()} cx={x(p.day.getTime())} cy={y(growth(s, p.value))} r={s.isOwn ? 3.5 : 2.5} fill={s.color} />)}
            </g>
          );
        })}
        {hover !== null ? (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={top} y2={top + plotH} stroke={AXIS_TEXT} strokeDasharray="3 3" />
            {hoverRows.map(({ s, p }) => <circle key={s.id} cx={x(hover)} cy={y(growth(s, p.value))} r={5} fill={s.color} stroke="#ffffff" strokeWidth={1.5} />)}
          </g>
        ) : null}
        <g transform={`translate(${left}, ${top + plotH + 32})`}>
          {series.map((s, i) => {
            const pos = legend.pos[i]!;
            const off = hidden.has(s.id);
            return (
              <g key={s.id} transform={`translate(${pos.x}, ${pos.y})`} onClick={() => toggle(s.id)} style={{ cursor: "pointer" }} opacity={off ? 0.35 : 1}>
                <title>{off ? "Clique para mostrar" : "Clique para esconder"}</title>
                <rect x={-2} y={-11} width={pos.w + 4} height={16} fill="transparent" />
                <circle cx={5} cy={-3} r={5} fill={s.color} />
                <text x={15} y={1} fill={s.isOwn ? s.color : AXIS_TEXT} fontSize="11" fontWeight={s.isOwn ? 600 : 400}>{legendTexts[i]}</text>
              </g>
            );
          })}
        </g>
      </svg>
      {hover !== null && hoverRows.length ? (
        <div className="pointer-events-none absolute z-10 min-w-[180px] rounded-lg border border-[#E4E7EC] bg-white px-3 py-2 text-xs shadow-lg" style={{ top: top + 4, ...(x(hover) > width / 2 ? { right: width - x(hover) + 12 } : { left: x(hover) + 12 }) }}>
          <p className="mb-1 font-semibold text-[#101828]">{isFollowers ? dateLabel(hover, 0) : `Semana de ${dateLabel(hover, 0)}`}</p>
          {hoverRows.map(({ s, p }) => (
            <p key={s.id} className="flex items-center justify-between gap-3 text-[#475467]">
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} />@{s.username}</span>
              <b className="text-[#101828]">{show(s, p.value)}</b>
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}


export function ClientCompetitorComparison({ comparison, profiles, days }: { comparison: ComparisonData; profiles: ChartProfile[]; days: number }) {
  const [metric, setMetric] = useState<Metric>("followers");
  const opportunityCount = comparison.opportunities.hashtags.length + comparison.opportunities.formats.length + comparison.opportunities.timeRanges.length;
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-[#E4E7EC] bg-white p-4">
      <div>
        <h2 className="text-base font-semibold text-[#101828]">Cliente frente aos concorrentes</h2>
        <p className="text-xs text-[#667085]">Posição e oportunidades encontradas nos últimos {days} dias.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {comparison.rankings.map((ranking) => (
          <div key={ranking.key} className="rounded-lg border border-[#EAECF0] bg-[#F9FAFB] p-3">
            <p className="text-xs text-[#667085]">{ranking.label}</p>
            <div className="mt-1 flex items-end justify-between gap-3">
              <p className="text-2xl font-semibold text-[#101828]">{ranking.rank ? `${ranking.rank}º` : "—"} <span className="text-sm font-normal text-[#667085]">de {ranking.total}</span></p>
              <p className="text-sm font-semibold text-[#FF2B00]">{rankingValue(ranking)}</p>
            </div>
            {ranking.rank === 1 ? <p className="mt-1 text-[11px] font-medium text-[#027A48]">O cliente lidera</p> : ranking.rank > 1 ? <p className="mt-1 text-[11px] text-[#98A2B3]">Líder: @{ranking.leader}{ranking.leaderValue != null ? ` (${rankingValue({ ...ranking, value: ranking.leaderValue })})` : ""}</p> : null}
          </div>
        ))}
      </div>

      <div className="border-t border-[#EAECF0] pt-4">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#101828]">{METRIC_LABEL[metric]}</h3>
          <select aria-label="Métrica do gráfico" value={metric} onChange={(event) => setMetric(event.target.value as Metric)} className="h-8 rounded-lg border border-[#D0D5DD] bg-white px-2 text-xs font-medium text-[#344054] outline-none focus:border-[#FF2B00]">
            <option value="followers">Evolução de seguidores</option>
            <option value="engagement">Engajamento por semana</option>
            <option value="interactions">Interações por semana</option>
            <option value="posts">Posts por semana</option>
          </select>
        </div>
        <p className="mb-3 text-xs text-[#667085]">{METRIC_HINT[metric]}</p>
        <ChartFrame title={`${METRIC_LABEL[metric]} · últimos ${days} dias`} height={360}>{(size) => <TrendChart metric={metric} profiles={profiles} days={days} width={size.width} height={size.height} />}</ChartFrame>
      </div>

      <HotPosts posts={comparison.hotPosts} />
      <ScatterMap points={comparison.scatter} />
      <RateTables formats={comparison.formatPerformance} times={comparison.timePerformance} />

      <div className="border-t border-[#EAECF0] pt-4">
        <h3 className="text-sm font-semibold text-[#101828]">O que os concorrentes fazem e o cliente não</h3>
        <p className="mb-3 text-xs text-[#667085]">Pistas para testar. Os números mostram frequência, não garantem resultado.</p>
        {opportunityCount === 0 ? (
          <p className="rounded-lg bg-[#F9FAFB] px-3 py-4 text-sm text-[#667085]">Ainda não há uma diferença forte com dados suficientes neste período.</p>
        ) : (
          <div className="grid gap-3 lg:grid-cols-3">
            <div className="rounded-lg border border-[#EAECF0] p-3">
              <h4 className="text-sm font-semibold text-[#101828]">Hashtags em comum</h4>
              <p className="mb-2 text-[11px] text-[#98A2B3]">Usadas por {comparison.hashtagMin} ou mais concorrentes.</p>
              {comparison.opportunities.hashtags.length === 0 && <p className="text-xs text-[#667085]">Nenhuma encontrada.</p>}
              <div className="flex flex-wrap gap-1.5">
                {comparison.opportunities.hashtags.map((item) => (
                  <span key={item.tag} className="rounded-full bg-[#EFF8FF] px-2 py-1 text-xs text-[#175CD3]" title={`${item.uses} usos`}>
                    {item.tag} · {item.competitorCount} perfis
                  </span>
                ))}
              </div>
            </div>
            <div className="rounded-lg border border-[#EAECF0] p-3">
              <h4 className="text-sm font-semibold text-[#101828]">Formatos mais explorados</h4>
              <p className="mb-2 text-[11px] text-[#98A2B3]">Diferença de pelo menos 20 pontos percentuais.</p>
              {comparison.opportunities.formats.length === 0 && <p className="text-xs text-[#667085]">Nenhum encontrado.</p>}
              {comparison.opportunities.formats.map((item) => (
                <div key={item.format} className="mb-2 last:mb-0">
                  <p className="flex justify-between text-xs text-[#344054]"><span className="font-medium">{item.format}</span><span>+{decimal(item.gap)} p.p.</span></p>
                  <p className="text-[11px] text-[#98A2B3]">Concorrentes {decimal(item.competitorShare)}% · cliente {decimal(item.ownShare)}%</p>
                </div>
              ))}
            </div>
            <div className="rounded-lg border border-[#EAECF0] p-3">
              <h4 className="text-sm font-semibold text-[#101828]">Faixas de horário</h4>
              <p className="mb-2 text-[11px] text-[#98A2B3]">Usadas pelos concorrentes e ainda não pelo cliente.</p>
              {comparison.opportunities.timeRanges.length === 0 && <p className="text-xs text-[#667085]">Nenhuma encontrada.</p>}
              {comparison.opportunities.timeRanges.map((item) => (
                <p key={item.label} className="flex items-center justify-between border-t border-[#F2F4F7] py-1.5 text-xs first:border-0">
                  <span className="font-medium text-[#344054]">{item.label} ({item.start}h–{item.end}h)</span>
                  <span className="text-[#667085]">{item.posts} posts</span>
                </p>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}


const pct = (value: number | null) => (value == null ? "—" : `${value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`);

function HotPosts({ posts }: { posts: ComparisonData["hotPosts"] }) {
  return (
    <div className="border-t border-[#EAECF0] pt-4">
      <h3 className="text-sm font-semibold text-[#101828]">Em alta nos concorrentes (últimos 7 dias)</h3>
      <p className="mb-3 text-xs text-[#667085]">Posts que renderam acima da média dos últimos 30 dias do próprio perfil (não muda com o período escolhido). Bons candidatos para adaptar.</p>
      {posts.length === 0 ? (
        <p className="rounded-lg bg-[#F9FAFB] px-3 py-4 text-sm text-[#667085]">Nenhum post dos concorrentes ficou acima da média nesta semana.</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {posts.map((post) => (
            <a key={post.id} href={post.permalink ?? undefined} target="_blank" rel="noopener noreferrer" className="flex flex-col gap-1 rounded-lg border border-[#EAECF0] p-2 hover:border-[#FF2B00]/60">
              {post.thumbnailUrl ? <img src={post.thumbnailUrl} alt="" className="aspect-square w-full rounded-md object-cover" /> : <div className="aspect-square w-full rounded-md bg-[#F2F4F7]" />}
              <span className="text-[11px] font-medium text-[#344054]">@{post.username} · {post.format}</span>
              <span className="line-clamp-2 text-[11px] text-[#667085]">{post.caption || "Sem legenda"}</span>
              <span className="text-[11px] text-[#475467]">{number(post.engagement)} interações · <b className="text-[#027A48]">{post.lift.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}x a média</b></span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function ScatterMap({ points }: { points: ComparisonData["scatter"] }) {
  const valid = points.filter((p): p is typeof p & { engagementRate: number } => p.engagementRate !== null);
  if (valid.length < 2) return null;
  const avgX = valid.reduce((a, p) => a + p.postsPerWeek, 0) / valid.length;
  const avgY = valid.reduce((a, p) => a + p.engagementRate, 0) / valid.length;
  const own = valid.find((p) => p.isOwn);
  const quadrant = own ? (own.postsPerWeek >= avgX ? (own.engagementRate >= avgY ? "posta mais e engaja mais que a média" : "posta mais, mas engaja menos que a média") : own.engagementRate >= avgY ? "posta menos, mas engaja mais que a média: dá para aumentar a frequência" : "posta menos e engaja menos que a média") : null;
  return (
    <div className="border-t border-[#EAECF0] pt-4">
      <h3 className="text-sm font-semibold text-[#101828]">Frequência x engajamento</h3>
      <p className="mb-1 text-xs text-[#667085]">Cada ponto numerado é um perfil (ordem de engajamento, veja a legenda). As linhas tracejadas são a média do grupo. Passe o mouse para ver os números.{quadrant ? <> O cliente <b className="text-[#344054]">{quadrant}</b>.</> : null}</p>
      <ChartFrame title="Frequência x engajamento" height={380}>{(size) => <ScatterChart points={points} width={size.width} height={size.height} />}</ChartFrame>
    </div>
  );
}

function ScatterChart({ points, width, height }: { points: ComparisonData["scatter"]; width: number; height: number }) {
  const [hover, setHover] = useState<string | null>(null);
  const valid = points.filter((p): p is typeof p & { engagementRate: number } => p.engagementRate !== null).sort((a, b) => b.engagementRate - a.engagementRate);
  const left = 60;
  const right = 20;
  const top = 14;
  const plotW = width - left - right;
  const texts = valid.map((p, i) => `${i + 1}. @${p.username}${p.isOwn ? " (cliente)" : ""} · ${decimal(p.postsPerWeek)}/sem · ${pct(p.engagementRate)}`);
  const legend = legendLayout(texts, plotW, 11, 22);
  const bottom = 44 + legend.height + 8;
  const plotH = Math.max(160, height - top - bottom);
  const xTicks = niceTicks(0, Math.max(1, ...valid.map((p) => p.postsPerWeek)) * 1.08);
  const yTicks = niceTicks(0, Math.max(0.5, ...valid.map((p) => p.engagementRate)) * 1.08);
  const x = (v: number) => left + (v / xTicks.at(-1)!) * plotW;
  const y = (v: number) => top + (1 - v / yTicks.at(-1)!) * plotH;
  const avgX = valid.reduce((a, p) => a + p.postsPerWeek, 0) / valid.length;
  const avgY = valid.reduce((a, p) => a + p.engagementRate, 0) / valid.length;
  const current = valid.find((p) => p.username === hover);
  const corner = (text: string, cx: number, cy: number, anchor: "start" | "end") => <text x={cx} y={cy} textAnchor={anchor} fill={AXIS_TEXT} fontSize="10" opacity={0.8}>{text}</text>;
  return (
    <div className="relative" style={{ width, height: top + plotH + bottom }}>
      <svg data-chart width={width} height={top + plotH + bottom} role="img" aria-label="Frequência x engajamento" fontFamily="Inter, Arial, sans-serif" onPointerLeave={() => setHover(null)}>
        {yTicks.map((t) => <g key={`y${t}`}><line x1={left} x2={width - right} y1={y(t)} y2={y(t)} stroke={GRID} /><text x={left - 8} y={y(t) + 4} textAnchor="end" fill={AXIS_TEXT} fontSize="11">{pct(t)}</text></g>)}
        {xTicks.map((t) => <g key={`x${t}`}><line x1={x(t)} x2={x(t)} y1={top} y2={top + plotH} stroke={GRID} /><text x={x(t)} y={top + plotH + 16} textAnchor="middle" fill={AXIS_TEXT} fontSize="11">{decimal(t)}</text></g>)}
        <text x={left + plotW / 2} y={top + plotH + 34} textAnchor="middle" fill={AXIS_TEXT} fontSize="11">Posts por semana →</text>
        <text x={14} y={top + plotH / 2} textAnchor="middle" fill={AXIS_TEXT} fontSize="11" transform={`rotate(-90 14 ${top + plotH / 2})`}>Engajamento →</text>
        <line x1={x(avgX)} x2={x(avgX)} y1={top} y2={top + plotH} stroke="#98A2B3" strokeDasharray="4 4" />
        <line x1={left} x2={width - right} y1={y(avgY)} y2={y(avgY)} stroke="#98A2B3" strokeDasharray="4 4" />
        {corner("Posta menos, engaja mais", left + 6, top + 12, "start")}
        {corner("Posta mais, engaja mais", width - right - 6, top + 12, "end")}
        {corner("Posta menos, engaja menos", left + 6, top + plotH - 6, "start")}
        {corner("Posta mais, engaja menos", width - right - 6, top + plotH - 6, "end")}
        {[...valid].reverse().map((p) => {
          const i = valid.indexOf(p);
          const r = p.isOwn ? 12 : 10;
          return (
            <g key={p.username} onPointerEnter={() => setHover(p.username)} style={{ cursor: "default" }}>
              <circle cx={x(p.postsPerWeek)} cy={y(p.engagementRate)} r={r} fill={p.isOwn ? "#FF2B00" : "#175CD3"} stroke="#ffffff" strokeWidth={hover === p.username ? 2.5 : 1.5} />
              <text x={x(p.postsPerWeek)} y={y(p.engagementRate) + 4} textAnchor="middle" fontSize="11" fontWeight={700} fill="#ffffff" pointerEvents="none">{i + 1}</text>
            </g>
          );
        })}
        <g transform={`translate(${left}, ${top + plotH + 54})`}>
          {valid.map((p, i) => {
            const pos = legend.pos[i]!;
            return (
              <g key={p.username} transform={`translate(${pos.x}, ${pos.y})`} onPointerEnter={() => setHover(p.username)}>
                <circle cx={5} cy={-3} r={5} fill={p.isOwn ? "#FF2B00" : "#175CD3"} />
                <text x={15} y={1} fill={p.isOwn ? "#FF2B00" : AXIS_TEXT} fontSize="11" fontWeight={p.isOwn || hover === p.username ? 600 : 400}>{texts[i]}</text>
              </g>
            );
          })}
        </g>
      </svg>
      {current ? (
        <div className="pointer-events-none absolute z-10 rounded-lg border border-[#E4E7EC] bg-white px-3 py-2 text-xs shadow-lg" style={{ top: Math.max(0, y(current.engagementRate) - 60), ...(x(current.postsPerWeek) > width / 2 ? { right: width - x(current.postsPerWeek) + 16 } : { left: x(current.postsPerWeek) + 16 }) }}>
          <p className="font-semibold text-[#101828]">@{current.username}{current.isOwn ? " (cliente)" : ""}</p>
          <p className="text-[#475467]">{decimal(current.postsPerWeek)} posts por semana</p>
          <p className="text-[#475467]">{pct(current.engagementRate)} de engajamento</p>
        </div>
      ) : null}
    </div>
  );
}

function RateTables({ formats, times }: { formats: ComparisonData["formatPerformance"]; times: ComparisonData["timePerformance"] }) {
  if (!formats.length && !times.length) return null;
  const table = (title: string, hint: string, rows: (RatePerf & { name: string })[]) => (
    <div className="rounded-lg border border-[#EAECF0] p-3">
      <h4 className="text-sm font-semibold text-[#101828]">{title}</h4>
      <p className="mb-2 text-[11px] text-[#98A2B3]">{hint}</p>
      <table className="w-full text-left text-xs text-[#344054]">
        <thead className="text-[11px] text-[#667085]"><tr><th className="py-1 font-medium" /><th className="py-1 font-medium">Concorrentes</th><th className="py-1 font-medium">Cliente</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const better = r.ownRate != null && r.competitorRate != null ? r.ownRate >= r.competitorRate : null;
            return (
              <tr key={r.name} className="border-t border-[#F2F4F7]">
                <td className="py-1.5 pr-2 font-medium">{r.name}</td>
                <td className="py-1.5 pr-2">{pct(r.competitorRate)} <span className="text-[#98A2B3]">({r.competitorPosts})</span></td>
                <td className="py-1.5">
                  {r.ownPosts === 0 ? <span className="text-[#B54708]">não usa</span> : <><span className={better === null ? "" : better ? "font-semibold text-[#027A48]" : "font-semibold text-[#B42318]"}>{pct(r.ownRate)}</span> <span className="text-[#98A2B3]">({r.ownPosts})</span></>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
  return (
    <div className="border-t border-[#EAECF0] pt-4">
      <h3 className="text-sm font-semibold text-[#101828]">O que rende mais</h3>
      <p className="mb-3 text-xs text-[#667085]">Engajamento médio por post (curtidas + comentários ÷ seguidores), entre parênteses o número de posts. Verde: o cliente rende mais que os concorrentes; vermelho: rende menos.</p>
      <div className="grid gap-3 lg:grid-cols-2">
        {formats.length ? table("Por formato", "Qual formato dá mais resultado para cada lado.", formats.map((f) => ({ ...f, name: f.format }))) : null}
        {times.length ? table("Por horário (Brasília)", "Faixa do dia em que os posts rendem mais.", times.map((t) => ({ ...t, name: `${t.label} (${t.start}h–${t.end}h)` }))) : null}
      </div>
    </div>
  );
}
