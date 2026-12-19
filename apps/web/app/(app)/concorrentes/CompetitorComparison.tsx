"use client";

import { useEffect, useMemo, useRef, useState } from "react";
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

function TrendChart({ metric, profiles }: { metric: Metric; profiles: ChartProfile[] }) {
  const isFollowers = metric === "followers";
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
  const all = series.flatMap((profile) => profile.points);
  const distinctDates = new Set(all.map((point) => point.day.getTime())).size;
  const ready = distinctDates >= 2;
  const box = useRef<HTMLDivElement>(null);
  const [boxWidth, setBoxWidth] = useState(900);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setBoxWidth(Math.max(680, Math.round(entry!.contentRect.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ready]);
  if (!ready) {
    return <p className="py-8 text-center text-sm text-[#667085]">O gráfico aparecerá depois de pelo menos dois registros {isFollowers ? "diários" : "semanais"}.</p>;
  }

  const width = boxWidth;
  const height = 300;
  const left = 64;
  const right = 20;
  const top = 18;
  const bottom = 42;
  const minDate = Math.min(...all.map((point) => point.day.getTime()));
  const maxDate = Math.max(...all.map((point) => point.day.getTime()));
  const growth = (profile: (typeof series)[number], value: number) => {
    if (!isFollowers) return value;
    const base = profile.points[0]?.value ?? 0;
    return base > 0 ? ((value - base) / base) * 100 : 0;
  };
  const changes = series.flatMap((profile) => profile.points.map((point) => growth(profile, point.value)));
  const rawMin = Math.min(0, ...changes);
  const rawMax = Math.max(0, ...changes);
  const padding = isFollowers ? Math.max(0.25, (rawMax - rawMin) * 0.12) : Math.max(rawMax * 0.15, metric === "posts" ? 1 : 0.2);
  const minChange = isFollowers ? rawMin - padding : 0;
  const maxChange = rawMax + padding;
  const x = (date: Date) => left + ((date.getTime() - minDate) / Math.max(1, maxDate - minDate)) * (width - left - right);
  const y = (change: number) => top + ((maxChange - change) / Math.max(0.01, maxChange - minChange)) * (height - top - bottom);
  const ticks = Array.from({ length: 5 }, (_, index) => minChange + ((maxChange - minChange) * index) / 4).reverse();
  const shortDate = (timestamp: number) => new Date(timestamp).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", timeZone: "UTC" });
  const dateLabel = (timestamp: number) => (isFollowers ? shortDate(timestamp) : `Semana de ${shortDate(timestamp)}`);
  const tickLabel = (value: number) => (isFollowers ? `${value > 0 ? "+" : ""}${value.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 2 })}%` : formatValue(metric, value));

  return (
    <div>
      <div ref={box} className="overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={METRIC_LABEL[metric]}>
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} stroke="#EAECF0" strokeWidth="1" />
              <text x={left - 10} y={y(tick) + 4} textAnchor="end" fill="#667085" fontSize="11">{tickLabel(tick)}</text>
            </g>
          ))}
          {series.map((profile) => {
            const path = profile.points.map((point, index) => `${index === 0 ? "M" : "L"} ${x(point.day)} ${y(growth(profile, point.value))}`).join(" ");
            return (
              <g key={profile.id}>
                {profile.points.length > 1 && <path d={path} fill="none" stroke={profile.color} strokeWidth={profile.isOwn ? 3 : 2} strokeLinecap="round" strokeLinejoin="round" />}
                {profile.points.map((point) => <circle key={point.day.toISOString()} cx={x(point.day)} cy={y(growth(profile, point.value))} r={profile.isOwn ? 3.5 : 2.5} fill={profile.color} />)}
              </g>
            );
          })}
          <text x={left} y={height - 12} fill="#667085" fontSize="11">{dateLabel(minDate)}</text>
          <text x={width - right} y={height - 12} textAnchor="end" fill="#667085" fontSize="11">{dateLabel(maxDate)}</text>
        </svg>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
        {series.map((profile) => (
          <span key={profile.id} className="flex items-center gap-1.5 text-xs text-[#475467]">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: profile.color }} />
            @{profile.username}
            {profile.isOwn ? " (cliente)" : ""} ·{" "}
            {isFollowers
              ? `${number(profile.points.at(-1)?.value ?? 0)} · ${tickLabel(growth(profile, profile.points.at(-1)?.value ?? 0))}`
              : `última semana: ${formatValue(metric, profile.points.at(-1)?.value ?? 0)}`}
          </span>
        ))}
      </div>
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
        <TrendChart metric={metric} profiles={profiles} />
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
  const width = 640;
  const height = 300;
  const pad = { left: 56, right: 24, top: 16, bottom: 40 };
  const maxX = Math.max(1, ...valid.map((p) => p.postsPerWeek)) * 1.15;
  const maxY = Math.max(0.5, ...valid.map((p) => p.engagementRate)) * 1.15;
  const avgX = valid.reduce((a, p) => a + p.postsPerWeek, 0) / valid.length;
  const avgY = valid.reduce((a, p) => a + p.engagementRate, 0) / valid.length;
  const x = (v: number) => pad.left + (v / maxX) * (width - pad.left - pad.right);
  const y = (v: number) => pad.top + (1 - v / maxY) * (height - pad.top - pad.bottom);
  const own = valid.find((p) => p.isOwn);
  const quadrant = own ? (own.postsPerWeek >= avgX ? (own.engagementRate >= avgY ? "posta mais e engaja mais que a média" : "posta mais, mas engaja menos que a média") : own.engagementRate >= avgY ? "posta menos, mas engaja mais que a média: dá para aumentar a frequência" : "posta menos e engaja menos que a média") : null;
  return (
    <div className="border-t border-[#EAECF0] pt-4">
      <h3 className="text-sm font-semibold text-[#101828]">Frequência x engajamento</h3>
      <p className="mb-3 text-xs text-[#667085]">Cada ponto é um perfil. As linhas tracejadas são a média do grupo.{quadrant ? <> O cliente <b className="text-[#344054]">{quadrant}</b>.</> : null}</p>
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label="Frequência x engajamento" className="max-w-full">
          <line x1={pad.left} x2={pad.left} y1={pad.top} y2={height - pad.bottom} stroke="#D0D5DD" />
          <line x1={pad.left} x2={width - pad.right} y1={height - pad.bottom} y2={height - pad.bottom} stroke="#D0D5DD" />
          <line x1={x(avgX)} x2={x(avgX)} y1={pad.top} y2={height - pad.bottom} stroke="#98A2B3" strokeDasharray="4 4" />
          <line x1={pad.left} x2={width - pad.right} y1={y(avgY)} y2={y(avgY)} stroke="#98A2B3" strokeDasharray="4 4" />
          <text x={(width + pad.left) / 2} y={height - 8} textAnchor="middle" fill="#667085" fontSize="11">Posts por semana</text>
          <text x={14} y={(height - pad.bottom) / 2} textAnchor="middle" fill="#667085" fontSize="11" transform={`rotate(-90 14 ${(height - pad.bottom) / 2})`}>Engajamento</text>
          <text x={pad.left - 6} y={pad.top + 4} textAnchor="end" fill="#667085" fontSize="10">{pct(maxY)}</text>
          <text x={width - pad.right} y={height - pad.bottom + 14} textAnchor="end" fill="#667085" fontSize="10">{decimal(maxX)}</text>
          {valid.map((p) => (
            <g key={p.username}>
              <circle cx={x(p.postsPerWeek)} cy={y(p.engagementRate)} r={p.isOwn ? 7 : 5} fill={p.isOwn ? "#FF2B00" : "#175CD3"} fillOpacity={p.isOwn ? 1 : 0.75} />
              <text x={x(p.postsPerWeek) + 9} y={y(p.engagementRate) + 4} fill={p.isOwn ? "#FF2B00" : "#475467"} fontSize="11" fontWeight={p.isOwn ? 600 : 400}>@{p.username}</text>
            </g>
          ))}
        </svg>
      </div>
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
