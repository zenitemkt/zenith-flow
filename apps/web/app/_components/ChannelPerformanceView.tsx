import { Facebook, Instagram, Linkedin, MapPin, Youtube } from "lucide-react";
import { TikTokIcon } from "@/components/TikTokIcon";
import { PLATFORM_LABEL, variation, type ChannelPerformance, type MetricDef, type PerformanceData, type PerformancePlatform } from "@/lib/channel-metrics";

/**
 * Aba Desempenho (equipe e portal do cliente). Só mostra os canais que o
 * cliente tem conectados; compara o cliente só com ele mesmo.
 */
const THEMES = {
  light: {
    panel: "rounded-xl border border-[#E4E7EC] bg-white p-4",
    tile: "rounded-lg border border-[#E4E7EC] bg-[#F9FAFB] p-3",
    title: "text-[#101828]",
    text: "text-[#344054]",
    muted: "text-[#667085]",
    bar: "bg-[#FF2B00]/40",
    barNow: "bg-[#FF2B00]",
    track: "bg-[#F2F4F7]",
    up: "text-[#16A36A]",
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

const ICON: Record<PerformancePlatform, typeof Instagram> = { INSTAGRAM: Instagram, FACEBOOK: Facebook, GOOGLE_BUSINESS: MapPin, YOUTUBE: Youtube, LINKEDIN: Linkedin, TIKTOK: TikTokIcon as unknown as typeof Instagram };
const ICON_COLOR: Record<PerformancePlatform, string> = { INSTAGRAM: "text-[#E1306C]", FACEBOOK: "text-[#1877F2]", GOOGLE_BUSINESS: "text-[#34A853]", YOUTUBE: "text-[#FF0000]", LINKEDIN: "text-[#0A66C2]", TIKTOK: "text-[#FE2C55]" };

const fmt = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString("pt-BR"));

const num1 = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
const seconds = (n: number) => { const r = Math.round(n); return r >= 60 ? `${Math.floor(r / 60)}min${String(r % 60).padStart(2, "0")}s` : `${r}s`; };

/** Valor de uma métrica (taxas em % ou segundos). */
function fmtMetric(def: MetricDef, n: number | null | undefined) {
  if (n == null) return "—";
  if (def.unit === "%") return `${num1(n)}%`;
  if (def.unit === "s") return seconds(n);
  return fmt(n);
}

/** Comparação: % para números; diferença em pontos (p.p.) ou segundos para taxas. */
function Delta({ now, base, label, t, def, estimated }: { now: number | null | undefined; base: number | null | undefined; label: string; t: Theme; def?: MetricDef; estimated?: boolean }) {
  const rate = def?.kind === "rate";
  const value = rate ? (now != null && base != null ? now - base : null) : variation(now, base);
  if (value == null) return <span className={`text-[11px] ${t.muted}`}>{label}: sem dados para comparar</span>;
  const up = value >= 0;
  const text = rate ? (def?.unit === "s" ? `${up ? "+" : "−"}${seconds(Math.abs(value))}` : `${up ? "+" : ""}${num1(value)} p.p.`) : `${up ? "+" : ""}${num1(value)}%`;
  return (
    <span className={`text-[11px] ${t.muted}`} title={estimated ? "Comparação aproximada: o mês de base só tem o total do mês (ou poucos dias), então o mesmo período foi estimado pela média por dia." : undefined}>
      {label}: <b className={up ? t.up : t.down}>{text}</b>{estimated ? <span> (estimado)</span> : null}
    </span>
  );
}

function Bars({ points, t, def }: { points: { label: string; value: number | null }[]; t: Theme; def?: MetricDef }) {
  if (points.length < 2) return <p className={`mt-3 text-[11px] ${t.muted}`}>O gráfico aparece a partir do 2º mês com dados.</p>;
  const max = Math.max(1, ...points.map((p) => p.value ?? 0));
  return (
    <div className="mt-3">
      <div className="flex h-14 items-end gap-1">
        {points.map((p, i) => (
          <div key={p.label} title={`${p.label}: ${def ? fmtMetric(def, p.value) : fmt(p.value)}`} className={`flex-1 rounded-sm ${p.value == null ? t.track : i === points.length - 1 ? t.barNow : t.bar}`} style={{ height: `${p.value == null ? 6 : Math.max(6, (p.value / max) * 100)}%` }} />
        ))}
      </div>
      <div className={`mt-1 flex gap-1 text-[9px] ${t.muted}`}>
        {points.map((p) => <span key={p.label} className="flex-1 truncate text-center">{p.label.slice(0, 3)}</span>)}
      </div>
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
          {PLATFORM_LABEL[channel.platform]} <span className={`font-normal ${t.muted}`}>{channel.username ? `@${channel.username.replace(/^@/, "")}` : channel.name}</span>
        </h3>
        <span className={`text-[11px] ${t.muted}`}>{channel.lastDay ? `Dados até ${channel.lastDay.split("-").reverse().join("/")} (último dia completo)${channel.readAt ? ` · lidos em ${new Date(channel.readAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : ""}` : "Aguardando a primeira leitura"}</span>
      </div>
      {channel.platform === "FACEBOOK" && (channel.current.values.followers ?? 0) < 100 && channel.current.values.reach == null ? (
        <p className={`-mt-1 mb-3 text-xs ${t.muted}`}>A Meta só libera alcance, visualizações e interações de Páginas com 100 seguidores ou mais. Os números aparecem sozinhos quando a Página passar disso.</p>
      ) : null}
      {channel.since ? <p className={`-mt-1 mb-2 text-xs ${t.muted}`}>Contando a partir de {channel.since.split("-").reverse().join("/")}.</p> : null}
      {channel.partialDay ? <p className={`-mt-1 mb-3 text-xs ${t.muted}`}>Mês em andamento: as comparações usam o mesmo período (dias 1 a {channel.partialDay}) dos outros meses.</p> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {channel.metrics.filter((def) => !(channel.since && def.key === "totalViews")).map((def) => {
          const now = channel.current.values[def.key];
          const goal = channel.goals[def.key];
          const pct = goal && now != null ? Math.min(100, (now / goal) * 100) : null;
          return (
            <div key={def.key} className={t.tile} title={def.hint}>
              <p className={`text-xs font-medium ${t.muted}`}>{def.label}{def.kind === "flow" ? " no mês" : ""}</p>
              <p className={`text-xl font-semibold ${t.title}`}>{fmtMetric(def, now)}</p>
              <div className="flex flex-col">
                <Delta now={now} base={channel.prevSame[def.key]} label={`vs ${channel.prevLabel}`} t={t} def={def} estimated={channel.prevEstimated[def.key]} />
                <Delta now={now} base={channel.lastYearSame[def.key]} label={`vs ${channel.lastYearLabel}`} t={t} def={def} estimated={channel.lastYearEstimated[def.key]} />
              </div>
              {goal ? (
                <div className="mt-2">
                  <div className={`h-1.5 overflow-hidden rounded-full ${t.track}`}><div className="h-full rounded-full bg-[#FF2B00]" style={{ width: `${pct ?? 0}%` }} /></div>
                  <p className={`mt-1 text-[11px] ${t.muted}`}>Meta: {fmt(goal)} ({fmt(pct)}%)</p>
                </div>
              ) : null}
              <Bars points={channel.months.filter((m) => channel.firstMonth != null && m.key >= channel.firstMonth).map((m) => ({ label: m.label, value: m.values[def.key] ?? null }))} t={t} def={def} />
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
    return <div className={t.panel}><p className={`text-sm ${t.muted}`}>Nenhum canal conectado ainda. Quando Instagram, Facebook, Google Meu Negócio, YouTube ou LinkedIn forem conectados, os números aparecem aqui.</p></div>;
  }

  const sum = (values: (number | null | undefined)[]) => {
    const v = values.filter((n): n is number => typeof n === "number");
    return v.length ? v.reduce((a, b) => a + b, 0) : null;
  };
  // A comparação só usa os canais que têm número nos dois meses, para não comparar conjuntos diferentes.
  const line = (label: string, key: string) => {
    const both = data.channels.filter((c) => c.current.values[key] != null && c.prevSame[key] != null);
    return { label, now: sum(data.channels.map((c) => c.current.values[key])), base: sum(both.map((c) => c.current.values[key])), prev: sum(both.map((c) => c.prevSame[key])), estimated: both.some((c) => c.prevEstimated[key]), partial: both.length > 0 && both.length < data.channels.filter((c) => c.current.values[key] != null).length };
  };
  const summary = [line("Público total", "followers"), line("Alcance no mês", "reach"), line("Interações no mês", "interactions")];

  return (
    <div className="flex flex-col gap-5">
      <section className={t.panel}>
        <h3 className={`mb-3 text-sm font-semibold ${t.title}`}>Resumo de {data.monthLabel}, todos os canais</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {summary.map((s) => (
            <div key={s.label} className={t.tile}>
              <p className={`text-xs font-medium ${t.muted}`}>{s.label}</p>
              <p className={`text-2xl font-semibold ${t.title}`}>{fmt(s.now)}</p>
              <Delta now={s.base} base={s.prev} label={`vs mesmo período de ${data.channels[0]?.prevLabel ?? "mês anterior"}`} t={t} estimated={s.estimated} />
              {s.partial ? <p className={`text-[10px] ${t.muted}`}>Comparação só dos canais com dados nos dois meses.</p> : null}
            </div>
          ))}
        </div>
      </section>

      {data.channels.map((c) => <ChannelCard key={c.platform} channel={c} t={t} />)}

      <FormatsSection data={data} t={t} />
      <WhenSection data={data} t={t} />
      <AudienceSection data={data} t={t} />
      <KeywordsSection data={data} t={t} />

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

function FormatsSection({ data, t }: { data: PerformanceData; t: Theme }) {
  if (data.formats.length === 0) return null;
  return (
    <section className={t.panel}>
      <h3 className={`mb-1 text-sm font-semibold ${t.title}`}>Desempenho por formato</h3>
      <p className={`mb-3 text-xs ${t.muted}`}>Média por publicação nos últimos 60 dias.</p>
      <div className="overflow-x-auto">
        <table className={`w-full text-left text-xs ${t.text}`}>
          <thead className={t.muted}>
            <tr><th className="py-1 pr-3 font-medium">Rede e formato</th><th className="py-1 pr-3 font-medium">Publicações</th><th className="py-1 pr-3 font-medium">Alcance</th><th className="py-1 pr-3 font-medium">Visualizações</th><th className="py-1 pr-3 font-medium">Interações</th><th className="py-1 font-medium">Engajamento</th></tr>
          </thead>
          <tbody>
            {data.formats.map((f) => {
              const Icon = ICON[f.platform];
              return (
                <tr key={`${f.platform}-${f.format}`} className="border-t border-current/10">
                  <td className="py-1.5 pr-3"><span className="flex items-center gap-1.5"><Icon size={12} className={ICON_COLOR[f.platform]} />{PLATFORM_LABEL[f.platform]} · {f.format}</span></td>
                  <td className="py-1.5 pr-3">{f.posts}</td>
                  <td className="py-1.5 pr-3">{fmt(f.reach)}</td>
                  <td className="py-1.5 pr-3">{fmt(f.views)}</td>
                  <td className="py-1.5 pr-3">{fmt(f.interactions)}</td>
                  <td className="py-1.5">{f.engagement == null ? "—" : `${num1(f.engagement)}%`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function WhenSection({ data, t }: { data: PerformanceData; t: Theme }) {
  const hours = data.onlineHours;
  if (!hours && data.postHours.length === 0) return null;
  const max = Math.max(1, ...(hours ?? []));
  const peaks = hours ? hours.map((n, h) => ({ h, n })).sort((a, b) => b.n - a.n).slice(0, 3).map((p) => p.h).sort((a, b) => a - b) : [];
  return (
    <section className={t.panel}>
      <h3 className={`mb-3 text-sm font-semibold ${t.title}`}>Quando publicar</h3>
      {hours ? (
        <div className="mb-4">
          <p className={`mb-2 text-xs ${t.muted}`}>Seguidores do Instagram online por hora (média dos últimos 7 dias, horário de Brasília). Picos: <b className={t.text}>{peaks.map((h) => `${h}h`).join(", ")}</b>.</p>
          <div className="flex h-16 items-end gap-0.5">
            {hours.map((n, h) => <div key={h} title={`${h}h: ${fmt(n)} seguidores online`} className={`flex-1 rounded-sm ${peaks.includes(h) ? t.barNow : t.bar}`} style={{ height: `${Math.max(4, (n / max) * 100)}%` }} />)}
          </div>
          <div className={`mt-1 flex gap-0.5 text-[9px] ${t.muted}`}>{hours.map((_, h) => <span key={h} className="flex-1 text-center">{h % 3 === 0 ? h : ""}</span>)}</div>
        </div>
      ) : null}
      {data.postHours.length ? (
        <p className={`text-xs ${t.muted}`}>
          Horários em que as publicações dos últimos 60 dias tiveram mais engajamento:{" "}
          <b className={t.text}>{data.postHours.map((h) => `${h.hour}h (${num1(h.engagement)}%, ${h.posts} posts)`).join(" · ")}</b>.
        </p>
      ) : null}
      <p className={`mt-2 text-[11px] ${t.muted}`}>Use esses horários para configurar os Horários da fila do cliente.</p>
    </section>
  );
}

const GENDER: Record<string, string> = { F: "Mulheres", M: "Homens", U: "Não informado" };

function AudienceSection({ data, t }: { data: PerformanceData; t: Theme }) {
  const d = data.demographics;
  if (!d) return null;
  const share = (list: { name: string; value: number }[]) => { const total = list.reduce((a, b) => a + b.value, 0) || 1; return list.map((r) => ({ ...r, pct: (r.value / total) * 100 })); };
  const block = (title: string, list: { name: string; value: number }[], label: (n: string) => string = (n) => n) => list.length ? (
    <div className={t.tile}>
      <p className={`mb-2 text-xs font-medium ${t.muted}`}>{title}</p>
      {share(list).map((r) => (
        <div key={r.name} className="mb-1.5">
          <div className={`flex justify-between text-[11px] ${t.text}`}><span className="truncate pr-2">{label(r.name)}</span><span>{num1(r.pct)}%</span></div>
          <div className={`h-1 overflow-hidden rounded-full ${t.track}`}><div className={`h-full rounded-full ${t.barNow}`} style={{ width: `${r.pct}%` }} /></div>
        </div>
      ))}
    </div>
  ) : null;
  return (
    <section className={t.panel}>
      <h3 className={`mb-1 text-sm font-semibold ${t.title}`}>Público do Instagram</h3>
      <p className={`mb-3 text-xs ${t.muted}`}>Quem segue o perfil, segundo a Meta.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {block("Cidades", d.city, (n) => n.split(",")[0] ?? n)}
        {block("Idade", d.age, (n) => `${n} anos`)}
        {block("Gênero", d.gender, (n) => GENDER[n] ?? n)}
      </div>
    </section>
  );
}

function KeywordsSection({ data, t }: { data: PerformanceData; t: Theme }) {
  const k = data.keywords;
  if (!k || k.items.length === 0) return null;
  return (
    <section className={t.panel}>
      <h3 className={`mb-1 text-sm font-semibold ${t.title}`}>Como encontram o perfil no Google ({k.label})</h3>
      <p className={`mb-3 text-xs ${t.muted}`}>Pesquisas que mostraram o perfil do Google Meu Negócio. Pesquisas com pouco volume o Google mostra só como &ldquo;menos de N&rdquo;.</p>
      <div className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
        {k.items.map((i) => {
          const before = k.prev?.[i.keyword];
          const v = !i.threshold && before ? variation(i.value, before) : null;
          return (
            <div key={i.keyword} className={`flex items-center justify-between border-b border-current/10 py-1 text-xs ${t.text}`}>
              <span className="truncate pr-2">{i.keyword}</span>
              <span className="shrink-0">
                {i.threshold ? `menos de ${fmt(i.value)}` : fmt(i.value)}
                {v != null ? <b className={`ml-1.5 text-[11px] ${v >= 0 ? t.up : t.down}`}>{v >= 0 ? "+" : ""}{num1(v)}%</b> : null}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
