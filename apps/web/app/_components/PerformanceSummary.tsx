"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Facebook, Instagram, Linkedin, MapPin, Trophy, Youtube } from "lucide-react";
import { TikTokIcon } from "@/components/TikTokIcon";
import type { ChannelPerformance, PerformancePlatform } from "@/lib/channel-metrics";

/**
 * Resumo do topo da aba Desempenho: navega pelos meses, soma os canais com a métrica
 * equivalente de cada rede, mostra quanto cada canal pesou e destaca o melhor.
 */
export interface SummaryTheme { panel: string; tile: string; title: string; text: string; muted: string; barNow: string; track: string; up: string; down: string }

type Vals = Record<string, number | null | undefined>;

const LABEL: Record<PerformancePlatform, string> = { INSTAGRAM: "Instagram", FACEBOOK: "Facebook", GOOGLE_BUSINESS: "Google Meu Negócio", YOUTUBE: "YouTube", LINKEDIN: "LinkedIn", TIKTOK: "TikTok" };
const ICON: Record<PerformancePlatform, typeof Instagram> = { INSTAGRAM: Instagram, FACEBOOK: Facebook, GOOGLE_BUSINESS: MapPin, YOUTUBE: Youtube, LINKEDIN: Linkedin, TIKTOK: TikTokIcon as unknown as typeof Instagram };
const ICON_COLOR: Record<PerformancePlatform, string> = { INSTAGRAM: "text-[#E1306C]", FACEBOOK: "text-[#1877F2]", GOOGLE_BUSINESS: "text-[#34A853]", YOUTUBE: "text-[#FF0000]", LINKEDIN: "text-[#0A66C2]", TIKTOK: "text-[#FE2C55]" };

/** Qual número de cada rede entra em cada total (cada rede mede de um jeito). */
const REACH: Record<PerformancePlatform, { keys: string[]; source: string }> = {
  INSTAGRAM: { keys: ["reach"], source: "alcance" },
  FACEBOOK: { keys: ["reach"], source: "alcance" },
  YOUTUBE: { keys: ["views"], source: "visualizações" },
  TIKTOK: { keys: ["views"], source: "visualizações" },
  LINKEDIN: { keys: ["views"], source: "impressões" },
  GOOGLE_BUSINESS: { keys: ["searchViews", "mapsViews"], source: "aparições na Busca e no Maps" },
};
const INTERACTIONS: Record<PerformancePlatform, { keys: string[]; source: string }> = {
  INSTAGRAM: { keys: ["interactions"], source: "curtidas, comentários, salvamentos e compartilhamentos" },
  FACEBOOK: { keys: ["interactions"], source: "reações, comentários e compartilhamentos" },
  YOUTUBE: { keys: ["interactions"], source: "curtidas e comentários" },
  TIKTOK: { keys: ["interactions"], source: "curtidas, comentários e compartilhamentos" },
  LINKEDIN: { keys: ["interactions"], source: "curtidas, comentários e compartilhamentos" },
  GOOGLE_BUSINESS: { keys: ["calls", "directions", "websiteClicks", "messages"], source: "ligações, rotas, cliques no site e conversas" },
};

const pick = (v: Vals | undefined, keys: string[]) => {
  const present = keys.map((k) => v?.[k]).filter((n): n is number => typeof n === "number");
  return present.length ? present.reduce((a, b) => a + b, 0) : null;
};
const sum = (list: (number | null)[]) => { const v = list.filter((n): n is number => n != null); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
const fmt = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString("pt-BR"));
const num1 = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
const signed = (n: number) => `${n >= 0 ? "+" : ""}${fmt(n)}`;

interface Row { platform: PerformancePlatform; value: number | null; extra?: string; source?: string }

function Breakdown({ rows, t, unit = "" }: { rows: Row[]; t: SummaryTheme; unit?: string }) {
  const shown = rows.filter((r) => r.value != null).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  if (!shown.length) return null;
  const total = unit ? Math.max(...shown.map((r) => r.value ?? 0)) || 1 : shown.reduce((a, r) => a + (r.value ?? 0), 0) || 1;
  return (
    <div className="mt-3 flex flex-col gap-1.5">
      {shown.map((r) => {
        const Icon = ICON[r.platform];
        const pct = ((r.value ?? 0) / total) * 100;
        return (
          <div key={r.platform} title={r.source ? `${LABEL[r.platform]}: ${r.source}` : undefined}>
            <div className={`flex items-center justify-between gap-2 text-[11px] ${t.text}`}>
              <span className="flex min-w-0 items-center gap-1.5 truncate"><Icon size={11} className={ICON_COLOR[r.platform]} />{LABEL[r.platform]}{r.source ? <span className={t.muted}> · {r.source}</span> : null}</span>
              <span className="shrink-0">{unit ? `${num1(r.value ?? 0)}${unit}` : fmt(r.value)}{r.extra ? <span className={t.muted}> {r.extra}</span> : !unit ? <span className={t.muted}> ({num1(pct)}%)</span> : null}</span>
            </div>
            <div className={`mt-0.5 h-1 overflow-hidden rounded-full ${t.track}`}><div className={`h-full rounded-full ${t.barNow}`} style={{ width: `${Math.max(2, pct)}%` }} /></div>
          </div>
        );
      })}
    </div>
  );
}

function Compare({ now, base, label, t, points, estimated }: { now: number | null; base: number | null; label: string; t: SummaryTheme; points?: boolean; estimated?: boolean }) {
  if (now == null || base == null || (!points && base === 0)) return <p className={`text-[11px] ${t.muted}`}>{label}: sem dados para comparar</p>;
  const v = points ? now - base : ((now - base) / base) * 100;
  return (
    <p className={`text-[11px] ${t.muted}`} title={estimated ? "Comparação aproximada: o mês de base foi estimado pela média por dia." : undefined}>
      {label}: <b className={v >= 0 ? t.up : t.down}>{v >= 0 ? "+" : ""}{num1(v)}{points ? " p.p." : "%"}</b>{estimated ? " (estimado)" : ""}
    </p>
  );
}

function Highlight({ text, t }: { text: string | null; t: SummaryTheme }) {
  if (!text) return null;
  return <p className={`mt-2 flex items-start gap-1.5 text-xs font-medium ${t.title}`}><Trophy size={13} className="mt-0.5 shrink-0 text-[#FFB020]" />{text}</p>;
}

export function PerformanceSummary({ channels, t }: { channels: ChannelPerformance[]; t: SummaryTheme }) {
  const keys = channels[0]?.months ?? [];
  const hasData = (i: number) => channels.some((c) => Object.values(c.months[i]?.values ?? {}).some((v) => v != null));
  const first = Math.max(0, keys.findIndex((_, i) => hasData(i)));
  const [sel, setSel] = useState(keys.length - 1);
  const isCurrent = sel === keys.length - 1;
  const month = keys[sel];
  const prevMonth = keys[sel - 1];
  const partialDay = channels.find((c) => c.partialDay)?.partialDay ?? null;

  const view = useMemo(() => channels.map((c) => ({
    platform: c.platform,
    now: (isCurrent ? c.current.values : c.months[sel]?.values) ?? {},
    base: (isCurrent ? c.prevSame : c.months[sel - 1]?.values) as Vals | undefined,
    lastMonthEnd: c.months[sel - 1]?.values as Vals | undefined,
    estimated: isCurrent ? c.prevEstimated : {},
  })), [channels, sel, isCurrent]);

  const compareLabel = isCurrent ? `vs mesmo período de ${prevMonth?.label ?? "mês anterior"}` : `vs ${prevMonth?.label ?? "mês anterior"}`;

  /** Total, comparação (só canais com número nos dois meses) e linhas por canal. */
  const total = (map: Record<PerformancePlatform, { keys: string[]; source: string }>) => {
    const rows: Row[] = view.map((v) => ({ platform: v.platform, value: pick(v.now, map[v.platform].keys), source: map[v.platform].source }));
    const both = view.filter((v) => pick(v.now, map[v.platform].keys) != null && pick(v.base, map[v.platform].keys) != null);
    return {
      rows,
      now: sum(rows.map((r) => r.value)),
      cmpNow: sum(both.map((v) => pick(v.now, map[v.platform].keys))),
      cmpBase: sum(both.map((v) => pick(v.base, map[v.platform].keys))),
      estimated: both.some((v) => map[v.platform].keys.some((k) => v.estimated[k])),
      partial: both.length > 0 && both.length < rows.filter((r) => r.value != null).length,
    };
  };
  const reach = total(REACH);
  const inter = total(INTERACTIONS);

  // Público: total de seguidores e quanto cada canal ganhou no mês.
  const audienceRows: Row[] = view.filter((v) => typeof v.now.followers === "number").map((v) => {
    const end = v.lastMonthEnd?.followers;
    const gain = typeof end === "number" ? (v.now.followers as number) - end
      : typeof v.now.newFollowers === "number" ? v.now.newFollowers
      : typeof v.now.subsGained === "number" ? v.now.subsGained - (v.now.subsLost ?? 0) : null;
    return { platform: v.platform, value: v.now.followers as number, extra: gain == null ? "" : `(${signed(gain)} no mês)`, gain } as Row & { gain: number | null };
  });
  const audienceBoth = view.filter((v) => typeof v.now.followers === "number" && typeof v.base?.followers === "number");
  const topGain = [...(audienceRows as (Row & { gain: number | null })[])].filter((r) => (r.gain ?? 0) > 0).sort((a, b) => (b.gain ?? 0) - (a.gain ?? 0))[0];

  // Engajamento geral: interações ÷ alcance, só dos canais que têm os dois números.
  const engRows: Row[] = view.map((v) => {
    const i = pick(v.now, INTERACTIONS[v.platform].keys);
    const r = pick(v.now, REACH[v.platform].keys);
    return { platform: v.platform, value: i != null && r ? (i / r) * 100 : null, extra: i != null && r ? `(${fmt(i)} ÷ ${fmt(r)})` : "" };
  });
  const engOf = (side: "now" | "base") => {
    const ok = view.filter((v) => pick(v.now, INTERACTIONS[v.platform].keys) != null && pick(v.now, REACH[v.platform].keys) && (side === "now" || (pick(v.base, INTERACTIONS[v.platform].keys) != null && pick(v.base, REACH[v.platform].keys))));
    const i = sum(ok.map((v) => pick(v[side], INTERACTIONS[v.platform].keys)));
    const r = sum(ok.map((v) => pick(v[side], REACH[v.platform].keys)));
    return i != null && r ? (i / r) * 100 : null;
  };
  const bestEng = view
    .map((v) => ({ platform: v.platform, i: pick(v.now, INTERACTIONS[v.platform].keys), r: pick(v.now, REACH[v.platform].keys) }))
    .filter((x) => x.i != null && (x.r ?? 0) >= 50)
    .map((x) => ({ platform: x.platform, rate: (x.i! / x.r!) * 100 }))
    .sort((a, b) => b.rate - a.rate)[0];

  const top = (rows: Row[]) => { const r = rows.filter((x) => (x.value ?? 0) > 0).sort((a, b) => (b.value ?? 0) - (a.value ?? 0))[0]; return r; };
  const reachTop = top(reach.rows);
  const interTop = top(inter.rows);
  const share = (r: Row | undefined, all: number | null) => (r && all ? num1(((r.value ?? 0) / all) * 100) : "0");

  const cards = [
    {
      title: "Público total",
      value: fmt(sum(audienceRows.map((r) => r.value))),
      compare: <Compare now={sum(audienceBoth.map((v) => v.now.followers as number))} base={sum(audienceBoth.map((v) => v.base!.followers as number))} label={compareLabel} t={t} />,
      highlight: topGain ? `${LABEL[topGain.platform]} foi quem mais ganhou público: ${signed((topGain as Row & { gain: number }).gain)} no mês.` : null,
      how: "Soma dos seguidores (inscritos no YouTube) de cada canal no fim do período. O Google Meu Negócio não tem seguidores.",
      rows: audienceRows,
    },
    {
      title: "Alcance no mês",
      value: fmt(reach.now),
      compare: <Compare now={reach.cmpNow} base={reach.cmpBase} label={compareLabel} t={t} estimated={reach.estimated} />,
      highlight: reachTop ? `${LABEL[reachTop.platform]} foi o que mais alcançou: ${share(reachTop, reach.now)}% do total.` : null,
      how: "Cada rede mede de um jeito, então somamos o número equivalente de cada uma (veja ao lado de cada canal). A mesma pessoa pode ser contada em mais de um canal e em mais de um dia.",
      rows: reach.rows,
    },
    {
      title: "Interações no mês",
      value: fmt(inter.now),
      compare: <Compare now={inter.cmpNow} base={inter.cmpBase} label={compareLabel} t={t} estimated={inter.estimated} />,
      highlight: interTop ? `${LABEL[interTop.platform]} gerou mais interações: ${share(interTop, inter.now)}% do total.` : null,
      how: "Soma das interações de cada canal. No Google Meu Negócio contam ligações, pedidos de rota, cliques no site e conversas.",
      rows: inter.rows,
    },
    {
      title: "Engajamento geral",
      value: engOf("now") == null ? "—" : `${num1(engOf("now")!)}%`,
      compare: <Compare now={engOf("now")} base={engOf("base")} label={compareLabel} t={t} points estimated={reach.estimated || inter.estimated} />,
      highlight: bestEng ? `${LABEL[bestEng.platform]} tem o público mais engajado: ${num1(bestEng.rate)}%.` : null,
      how: "Interações ÷ alcance, de todos os canais juntos. Mostra a qualidade da resposta, independente do tamanho de cada canal (canais com menos de 50 de alcance não disputam o destaque).",
      rows: engRows,
      unit: "%",
    },
  ];

  return (
    <section className={t.panel}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className={`text-sm font-semibold ${t.title}`}>
          Resumo de {month?.label ?? ""}, todos os canais
          {isCurrent && partialDay ? <span className={`ml-1.5 font-normal ${t.muted}`}>(dias 1 a {partialDay}, mês em andamento)</span> : null}
        </h3>
        <div className={`flex items-center gap-1 text-xs ${t.text}`}>
          <button type="button" aria-label="Mês anterior" disabled={sel <= first} onClick={() => setSel((s) => Math.max(first, s - 1))} className="rounded-md p-1 hover:bg-[#98A2B3]/15 disabled:opacity-30"><ChevronLeft size={16} /></button>
          <select value={sel} onChange={(e) => setSel(Number(e.target.value))} className="h-8 rounded-lg border border-[#98A2B3]/40 bg-transparent px-2 text-xs">
            {keys.map((k, i) => (i >= first ? <option key={k.key} value={i} className="text-black">{k.label}{i === keys.length - 1 ? " (atual)" : ""}</option> : null))}
          </select>
          <button type="button" aria-label="Próximo mês" disabled={isCurrent} onClick={() => setSel((s) => Math.min(keys.length - 1, s + 1))} className="rounded-md p-1 hover:bg-[#98A2B3]/15 disabled:opacity-30"><ChevronRight size={16} /></button>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        {cards.map((c) => (
          <div key={c.title} className={`${t.tile} flex flex-col`}>
            <p className={`text-xs font-medium ${t.muted}`}>{c.title}</p>
            <p className={`text-2xl font-semibold ${t.title}`}>{c.value}</p>
            {c.compare}
            <Highlight text={c.highlight} t={t} />
            <Breakdown rows={c.rows} t={t} unit={c.unit} />
            <details className={`mt-auto pt-3 text-[11px] ${t.muted}`}>
              <summary className="cursor-pointer select-none">Como calculamos</summary>
              <p className="mt-1">{c.how}</p>
            </details>
          </div>
        ))}
      </div>
    </section>
  );
}
