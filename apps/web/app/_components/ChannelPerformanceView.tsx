import { Facebook, Instagram } from "lucide-react";
import { PLATFORM_LABEL, variation, type ChannelPerformance, type PerformanceData, type PerformancePlatform } from "@/lib/channel-metrics";

/**
 * Aba Desempenho (equipe e portal do cliente). Só mostra os canais que o
 * cliente tem conectados; compara o cliente só com ele mesmo.
 */
const THEMES = {
  light: {
    panel: "rounded-xl border border-[#E4E7EC] bg-white p-4",
    tile: "rounded-lg border border-[#EEF0F3] bg-[#FCFCFD] p-3",
    title: "text-[#101828]",
    text: "text-[#344054]",
    muted: "text-[#667085]",
    bar: "bg-[#FDB8A3]",
    barNow: "bg-[#FF2B00]",
    track: "bg-[#F2F4F7]",
    up: "text-[#067647]",
    down: "text-[#B42318]",
  },
  dark: {
    panel: "rounded-[22px] border border-white/[0.07] bg-[#13141C]/80 p-5",
    tile: "rounded-2xl border border-white/[0.06] bg-white/[0.025] p-3",
    title: "text-[#F5F2EE]",
    text: "text-[#D6D3CF]",
    muted: "text-[#A3A5B2]",
    bar: "bg-[#FF2B00]/35",
    barNow: "bg-[#FF2B00]",
    track: "bg-white/[0.06]",
    up: "text-[#5EE0A6]",
    down: "text-[#FF8A7A]",
  },
} as const;

type Theme = (typeof THEMES)[keyof typeof THEMES];

const ICON: Record<PerformancePlatform, typeof Instagram> = { INSTAGRAM: Instagram, FACEBOOK: Facebook };
const ICON_COLOR: Record<PerformancePlatform, string> = { INSTAGRAM: "text-[#E1306C]", FACEBOOK: "text-[#1877F2]" };

const fmt = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString("pt-BR"));

function Delta({ value, label, t }: { value: number | null; label: string; t: Theme }) {
  if (value == null) return <span className={`text-[11px] ${t.muted}`}>{label}: sem base</span>;
  const up = value >= 0;
  return (
    <span className={`text-[11px] ${t.muted}`}>
      {label}: <b className={up ? t.up : t.down}>{up ? "+" : ""}{value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%</b>
    </span>
  );
}

function Bars({ values, t }: { values: (number | null)[]; t: Theme }) {
  const max = Math.max(1, ...values.map((v) => v ?? 0));
  return (
    <div className="mt-2 flex h-10 items-end gap-[3px]" aria-hidden>
      {values.map((v, i) => (
        <div key={i} className={`flex-1 rounded-sm ${v == null ? t.track : i === values.length - 1 ? t.barNow : t.bar}`} style={{ height: `${v == null ? 8 : Math.max(8, (v / max) * 100)}%` }} />
      ))}
    </div>
  );
}

function ChannelCard({ channel, t }: { channel: ChannelPerformance; t: Theme }) {
  const Icon = ICON[channel.platform];
  return (
    <section className={t.panel}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className={`flex items-center gap-2 text-sm font-semibold ${t.title}`}>
          <Icon size={16} className={ICON_COLOR[channel.platform]} />
          {PLATFORM_LABEL[channel.platform]} <span className={`font-normal ${t.muted}`}>{channel.username ? `@${channel.username}` : channel.name}</span>
        </h3>
        <span className={`text-[11px] ${t.muted}`}>{channel.lastDay ? `Atualizado até ${channel.lastDay.split("-").reverse().join("/")}` : "Aguardando a primeira leitura"}</span>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {channel.metrics.map((def) => {
          const now = channel.current.values[def.key];
          const goal = channel.goals[def.key];
          const pct = goal && now != null ? Math.min(100, (now / goal) * 100) : null;
          return (
            <div key={def.key} className={t.tile} title={def.hint}>
              <p className={`text-xs font-medium ${t.muted}`}>{def.label}{def.kind === "stock" ? "" : " no mês"}</p>
              <p className={`text-xl font-semibold ${t.title}`}>{fmt(now)}</p>
              <div className="flex flex-col">
                <Delta value={variation(now, channel.previous?.values[def.key])} label="vs mês anterior" t={t} />
                <Delta value={variation(now, channel.lastYear?.values[def.key])} label="vs ano passado" t={t} />
              </div>
              {goal ? (
                <div className="mt-2">
                  <div className={`h-1.5 overflow-hidden rounded-full ${t.track}`}><div className="h-full rounded-full bg-[#FF2B00]" style={{ width: `${pct ?? 0}%` }} /></div>
                  <p className={`mt-1 text-[11px] ${t.muted}`}>Meta: {fmt(goal)} ({fmt(pct)}%)</p>
                </div>
              ) : null}
              <Bars values={channel.months.map((m) => m.values[def.key] ?? null)} t={t} />
              <div className={`mt-0.5 flex justify-between text-[10px] ${t.muted}`}><span>{channel.months[0]?.label}</span><span>{channel.months[channel.months.length - 1]?.label}</span></div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function ChannelPerformanceView({ data, theme = "light" }: { data: PerformanceData; theme?: keyof typeof THEMES }) {
  const t = THEMES[theme];
  if (data.channels.length === 0) {
    return <div className={t.panel}><p className={`text-sm ${t.muted}`}>Nenhum canal conectado ainda. Quando Instagram ou Facebook forem conectados, os números aparecem aqui.</p></div>;
  }

  const sum = (pick: (c: ChannelPerformance) => number | null | undefined) => {
    const values = data.channels.map(pick).filter((v): v is number => typeof v === "number");
    return values.length ? values.reduce((a, b) => a + b, 0) : null;
  };
  const summary = [
    { label: "Público total", now: sum((c) => c.current.values.followers), prev: sum((c) => c.previous?.values.followers) },
    { label: "Alcance no mês", now: sum((c) => c.current.values.reach), prev: sum((c) => c.previous?.values.reach) },
    { label: "Interações no mês", now: sum((c) => c.current.values.interactions), prev: sum((c) => c.previous?.values.interactions) },
  ];

  return (
    <div className="flex flex-col gap-5">
      <section className={t.panel}>
        <h3 className={`mb-3 text-sm font-semibold ${t.title}`}>Resumo de {data.monthLabel}, todos os canais</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {summary.map((s) => (
            <div key={s.label} className={t.tile}>
              <p className={`text-xs font-medium ${t.muted}`}>{s.label}</p>
              <p className={`text-2xl font-semibold ${t.title}`}>{fmt(s.now)}</p>
              <Delta value={variation(s.now, s.prev)} label="vs mês anterior" t={t} />
            </div>
          ))}
        </div>
      </section>

      {data.channels.map((c) => <ChannelCard key={c.platform} channel={c} t={t} />)}

      <section className={t.panel}>
        <h3 className={`mb-3 text-sm font-semibold ${t.title}`}>Melhores publicações de {data.monthLabel}</h3>
        {data.topPosts.length === 0 ? (
          <p className={`text-sm ${t.muted}`}>Nenhuma publicação neste mês ainda.</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {data.topPosts.map((p, i) => {
              const Icon = ICON[p.platform];
              return (
                <a key={i} href={p.permalink ?? undefined} target="_blank" rel="noopener noreferrer" className={`${t.tile} flex flex-col gap-1 hover:opacity-90`}>
                  {p.thumbnailUrl ? <img src={p.thumbnailUrl} alt="" className="aspect-square w-full rounded-md object-cover" /> : <div className={`aspect-square w-full rounded-md ${t.track}`} />}
                  <span className={`flex items-center gap-1 text-[11px] ${t.muted}`}><Icon size={12} className={ICON_COLOR[p.platform]} />{p.format ?? "Post"} · {p.publishedAt.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</span>
                  <span className={`line-clamp-2 text-xs ${t.text}`}>{p.caption || "Sem legenda"}</span>
                  <span className={`text-[11px] ${t.muted}`}>
                    {p.metrics.views != null && <>{fmt(p.metrics.views)} visualizações · </>}
                    {p.metrics.reach != null && <>{fmt(p.metrics.reach)} alcance · </>}
                    {fmt(p.metrics.interactions)} interações
                  </span>
                </a>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
