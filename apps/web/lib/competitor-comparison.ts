import { analyzeCompetitor, engagementOf, formatOf, type AnalyticsPost } from "@/lib/competitor-analytics";

export interface ComparisonSnapshot {
  day: Date;
  followers: number | null;
}

export interface ComparisonProfile {
  id: string;
  username: string;
  isOwn: boolean;
  category?: "DIRECT" | "REFERENCE";
  followers: number | null;
  posts: AnalyticsPost[];
  snapshots: ComparisonSnapshot[];
}

export interface RankingResult {
  key: "engagementRate" | "postsPerWeek" | "avgEngagement" | "followerGrowth";
  label: string;
  rank: number;
  total: number;
  value: number | null;
  leader: string;
  leaderValue: number | null;
}

const TIME_RANGES = [
  { label: "Madrugada", start: 0, end: 5 },
  { label: "Manhã", start: 6, end: 11 },
  { label: "Tarde", start: 12, end: 17 },
  { label: "Noite", start: 18, end: 23 },
] as const;

function hashtagsOf(posts: AnalyticsPost[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const post of posts) {
    const tags = new Set((post.caption?.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((tag) => tag.toLowerCase()));
    for (const tag of tags) result.set(tag, (result.get(tag) ?? 0) + 1);
  }
  return result;
}

function hourInSaoPaulo(date: Date): number {
  return new Date(date.getTime() - 3 * 60 * 60 * 1000).getUTCHours();
}

function timeRangeOf(date: Date): (typeof TIME_RANGES)[number] {
  const hour = hourInSaoPaulo(date);
  return TIME_RANGES.find((range) => hour >= range.start && hour <= range.end)!;
}

/** Variação % dos seguidores entre o primeiro e o último registro do período. */
function followerGrowth(profile: ComparisonProfile): number | null {
  const known = profile.snapshots.filter((s) => s.followers !== null);
  const first = known[0]?.followers;
  const last = profile.followers ?? known.at(-1)?.followers ?? null;
  if (!first || last === null || known.length < 2) return null;
  return ((last - first) / first) * 100;
}

/** Engajamento de um post sobre os seguidores do perfil (null se curtidas ocultas ou sem seguidores). */
function postRate(post: AnalyticsPost, followers: number | null): number | null {
  if (post.likeCount === null || !followers) return null;
  return (engagementOf(post) / followers) * 100;
}

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

export function compareClientWithCompetitors(profiles: ComparisonProfile[], periodDays: number) {
  const competitiveProfiles = profiles.filter((profile) => profile.isOwn || profile.category !== "REFERENCE");
  const own = competitiveProfiles.find((profile) => profile.isOwn);
  if (!own) return null;
  const competitors = competitiveProfiles.filter((profile) => !profile.isOwn);
  const analyzed = competitiveProfiles.map((profile) => ({ profile, stats: analyzeCompetitor(profile.posts, profile.followers, periodDays) }));
  const ownAnalyzed = analyzed.find(({ profile }) => profile.id === own.id)!;

  const metrics = [
    { key: "engagementRate" as const, label: "Engajamento", value: (item: (typeof analyzed)[number]) => item.stats.engagementRate },
    { key: "postsPerWeek" as const, label: "Posts por semana", value: (item: (typeof analyzed)[number]) => item.stats.postsPerWeek },
    { key: "avgEngagement" as const, label: "Média de interações", value: (item: (typeof analyzed)[number]) => item.stats.avgEngagement },
    { key: "followerGrowth" as const, label: "Crescimento de seguidores", value: (item: (typeof analyzed)[number]) => followerGrowth(item.profile) },
  ];
  const rankings: RankingResult[] = metrics.map((metric) => {
    const values = analyzed
      .map((item) => ({ username: item.profile.username, value: metric.value(item) }))
      .filter((item): item is { username: string; value: number } => item.value !== null && Number.isFinite(item.value))
      .sort((a, b) => b.value - a.value);
    const ownValue = metric.value(ownAnalyzed);
    return {
      key: metric.key,
      label: metric.label,
      rank: ownValue === null ? 0 : 1 + values.filter((item) => item.value > ownValue).length,
      // Só conta quem tem número (perfil sem posts no período não entra na disputa).
      total: values.length + (ownValue === null ? 1 : 0),
      value: ownValue,
      leader: values[0]?.username ?? own.username,
      leaderValue: values[0]?.value ?? null,
    };
  });

  const ownHashtags = hashtagsOf(own.posts);
  // Com poucos concorrentes, exigir 3 perfis nunca mostraria nada: metade deles, no mínimo 2, no máximo 3.
  const hashtagMin = Math.min(3, Math.max(2, Math.ceil(competitors.length / 2)));
  const competitorHashtags = new Map<string, { profiles: Set<string>; uses: number }>();
  for (const competitor of competitors) {
    for (const [tag, uses] of hashtagsOf(competitor.posts)) {
      const entry = competitorHashtags.get(tag) ?? { profiles: new Set<string>(), uses: 0 };
      entry.profiles.add(competitor.id);
      entry.uses += uses;
      competitorHashtags.set(tag, entry);
    }
  }
  const hashtags = Array.from(competitorHashtags, ([tag, entry]) => ({ tag, competitorCount: entry.profiles.size, uses: entry.uses }))
    .filter((item) => item.competitorCount >= hashtagMin && !ownHashtags.has(item.tag))
    .sort((a, b) => b.competitorCount - a.competitorCount || b.uses - a.uses)
    .slice(0, 12);

  const formatCounts = (posts: AnalyticsPost[]) => {
    const counts = new Map<string, number>();
    for (const post of posts) counts.set(formatOf(post), (counts.get(formatOf(post)) ?? 0) + 1);
    return counts;
  };
  const ownFormats = formatCounts(own.posts);
  const competitorFormats = formatCounts(competitors.flatMap((profile) => profile.posts));
  const competitorPostCount = competitors.reduce((total, profile) => total + profile.posts.length, 0);
  const formats = Array.from(competitorFormats, ([format, count]) => {
    const competitorShare = competitorPostCount ? (count / competitorPostCount) * 100 : 0;
    const ownShare = own.posts.length ? ((ownFormats.get(format) ?? 0) / own.posts.length) * 100 : 0;
    return { format, competitorShare, ownShare, gap: competitorShare - ownShare };
  })
    .filter((item) => item.gap >= 20)
    .sort((a, b) => b.gap - a.gap);

  const ownRanges = new Set<string>(own.posts.map((post) => timeRangeOf(post.timestamp).label));
  const competitorRanges = new Map<string, { profiles: Set<string>; posts: number; start: number; end: number }>();
  for (const competitor of competitors) {
    for (const post of competitor.posts) {
      const range = timeRangeOf(post.timestamp);
      const entry = competitorRanges.get(range.label) ?? { profiles: new Set<string>(), posts: 0, start: range.start, end: range.end };
      entry.profiles.add(competitor.id);
      entry.posts += 1;
      competitorRanges.set(range.label, entry);
    }
  }
  const timeRanges = Array.from(competitorRanges, ([label, entry]) => ({
    label,
    start: entry.start,
    end: entry.end,
    competitorCount: entry.profiles.size,
    posts: entry.posts,
  }))
    .filter((item) => !ownRanges.has(item.label))
    .sort((a, b) => b.competitorCount - a.competitorCount || b.posts - a.posts);

  // Engajamento por formato e por faixa de horário: média da taxa de cada post (normaliza o tamanho do perfil).
  const ratesBy = (profilesList: ComparisonProfile[], keyOf: (post: AnalyticsPost) => string) => {
    const map = new Map<string, { rates: number[]; posts: number }>();
    for (const profile of profilesList) {
      for (const post of profile.posts) {
        const key = keyOf(post);
        const entry = map.get(key) ?? { rates: [], posts: 0 };
        entry.posts += 1;
        const rate = postRate(post, profile.followers);
        if (rate !== null) entry.rates.push(rate);
        map.set(key, entry);
      }
    }
    return map;
  };
  const ownByFormat = ratesBy([own], formatOf);
  const compByFormat = ratesBy(competitors, formatOf);
  const formatPerformance = Array.from(new Set([...ownByFormat.keys(), ...compByFormat.keys()]), (format) => ({
    format,
    ownPosts: ownByFormat.get(format)?.posts ?? 0,
    ownRate: mean(ownByFormat.get(format)?.rates ?? []),
    competitorPosts: compByFormat.get(format)?.posts ?? 0,
    competitorRate: mean(compByFormat.get(format)?.rates ?? []),
  })).sort((a, b) => (b.competitorRate ?? 0) - (a.competitorRate ?? 0));

  const rangeOf = (post: AnalyticsPost) => timeRangeOf(post.timestamp).label;
  const ownByRange = ratesBy([own], rangeOf);
  const compByRange = ratesBy(competitors, rangeOf);
  const timePerformance = TIME_RANGES.map((range) => ({
    label: range.label,
    start: range.start,
    end: range.end,
    ownPosts: ownByRange.get(range.label)?.posts ?? 0,
    ownRate: mean(ownByRange.get(range.label)?.rates ?? []),
    competitorPosts: compByRange.get(range.label)?.posts ?? 0,
    competitorRate: mean(compByRange.get(range.label)?.rates ?? []),
  })).filter((item) => item.ownPosts + item.competitorPosts > 0);

  // Posts em alta: últimos 7 dias, acima da média dos últimos 30 dias do próprio perfil.
  // Base fixa de 30 dias (o menor período do filtro): o resultado não muda com o período escolhido.
  const weekAgo = Date.now() - 7 * 86_400_000;
  const monthAgo = Date.now() - 30 * 86_400_000;
  const hotPosts = analyzed
    .filter(({ profile }) => !profile.isOwn)
    .flatMap(({ profile }) => {
      const baseline = mean(profile.posts.filter((post) => post.timestamp.getTime() >= monthAgo && post.likeCount !== null).map(engagementOf)) ?? 0;
      return profile.posts
        .filter((post) => post.timestamp.getTime() >= weekAgo && post.likeCount !== null && baseline > 0)
        .map((post) => ({ username: profile.username, id: post.id, permalink: post.permalink, thumbnailUrl: post.thumbnailUrl, caption: post.caption, format: formatOf(post), timestamp: post.timestamp, engagement: engagementOf(post), lift: engagementOf(post) / baseline }));
    })
    .filter((post) => post.lift >= 1.2)
    .sort((a, b) => b.lift - a.lift)
    .slice(0, 5);

  // Mapa: frequência x engajamento de cada perfil.
  const scatter = analyzed.map(({ profile, stats }) => ({ username: profile.username, isOwn: profile.isOwn, postsPerWeek: stats.postsPerWeek, engagementRate: stats.engagementRate }));

  return { own, competitors, rankings, hashtagMin, formatPerformance, timePerformance, hotPosts, scatter, opportunities: { hashtags, formats, timeRanges } };
}

