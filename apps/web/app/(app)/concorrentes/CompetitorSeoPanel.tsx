import { CheckCircle2, Gauge, MapPinned, XCircle } from "lucide-react";

interface Check { id: string; label: string; ok: boolean; detail: string }

function CheckList({ checks }: { checks: Check[] }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {checks.map((check) => (
        <li key={check.id} className="flex items-start gap-2 text-xs">
          {check.ok ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-[#12B76A]" /> : <XCircle size={14} className="mt-0.5 shrink-0 text-[#F04438]" />}
          <span>
            <span className="font-medium text-[#344054]">{check.label}</span>
            <span className="text-[#98A2B3]"> — {check.detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** SEO on-page do site (aba Site), a partir do checklist e da nota do PageSpeed. */
export function WebsiteSeoCard({
  website,
  seoScore,
  seoChecks,
  seoCheckedAt,
  seoError,
}: {
  website: string | null;
  seoScore: number | null;
  seoChecks: Check[] | null;
  seoCheckedAt: string | null;
  seoError: string | null;
}) {
  return (
    <section className="rounded-xl border border-[#E4E7EC] bg-white p-4">
      <div className="mb-2 flex items-center gap-2">
        <Gauge size={16} className="text-[#FF2B00]" />
        <h2 className="text-sm font-semibold text-[#101828]">SEO on-page</h2>
        {seoScore !== null && <span className="ml-auto text-lg font-semibold text-[#101828]">{seoScore}/100</span>}
      </div>
      {!website ? (
        <p className="text-xs text-[#98A2B3]">Este perfil ainda não tem um site definido.</p>
      ) : !seoChecks ? (
        <p className="text-xs text-[#98A2B3]">{seoError ?? 'Ainda não medido. Use o botão "Medir site".'}</p>
      ) : (
        <>
          <CheckList checks={seoChecks} />
          {seoCheckedAt && <p className="mt-2 text-[11px] text-[#98A2B3]">Analisado em {seoCheckedAt}. A nota de SEO é a parte &quot;SEO&quot; do mesmo teste de velocidade do PageSpeed.</p>}
        </>
      )}
    </section>
  );
}

/** Completude pública do perfil do Google (aba Google Meu Negócio). */
export function GoogleProfileCard({ googleLinked, googleProfileChecks }: { googleLinked: boolean; googleProfileChecks: Check[] | null }) {
  return (
    <section className="rounded-xl border border-[#E4E7EC] bg-white p-4">
      <div className="mb-2 flex items-center gap-2">
        <MapPinned size={16} className="text-[#FF2B00]" />
        <h2 className="text-sm font-semibold text-[#101828]">Completude do perfil</h2>
      </div>
      {!googleLinked ? (
        <p className="text-xs text-[#98A2B3]">Vincule um estabelecimento do Google acima para ver a completude do perfil.</p>
      ) : !googleProfileChecks ? (
        <p className="text-xs text-[#98A2B3]">Atualize o Google para carregar a completude do perfil.</p>
      ) : (
        <CheckList checks={googleProfileChecks} />
      )}
    </section>
  );
}

interface Vitals {
  lab: { lcp: number | null; cls: number | null; tbt: number | null; fcp: number | null; si: number | null };
  field: { lcp: number | null; cls: number | null; inp: number | null; category: string | null } | null;
  opportunities: { title: string; savingsMs: number }[];
}

/** Limites do Google: até `good` é bom, acima de `poor` é ruim. */
const VITALS: { key: "lcp" | "cls" | "tbt" | "fcp" | "si" | "inp"; label: string; hint: string; good: number; poor: number; unit: "s" | "ms" | "" }[] = [
  { key: "lcp", label: "Maior elemento na tela (LCP)", hint: "Quando o conteúdo principal aparece.", good: 2500, poor: 4000, unit: "s" },
  { key: "fcp", label: "Primeiro conteúdo (FCP)", hint: "Quando a pessoa vê algo pela primeira vez.", good: 1800, poor: 3000, unit: "s" },
  { key: "si", label: "Velocidade de exibição", hint: "Quão rápido a página vai se completando.", good: 3400, poor: 5800, unit: "s" },
  { key: "tbt", label: "Tempo travado (TBT)", hint: "Quanto tempo a página fica sem responder ao toque.", good: 200, poor: 600, unit: "ms" },
  { key: "cls", label: "Mudança de layout (CLS)", hint: "Quanto a página pula enquanto carrega.", good: 0.1, poor: 0.25, unit: "" },
  { key: "inp", label: "Resposta ao toque (INP)", hint: "Tempo para reagir a um clique.", good: 200, poor: 500, unit: "ms" },
];

const show = (value: number, unit: "s" | "ms" | "") => (unit === "s" ? `${(value / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s` : unit === "ms" ? `${Math.round(value).toLocaleString("pt-BR")} ms` : value.toLocaleString("pt-BR", { maximumFractionDigits: 2 }));
const tone = (value: number, good: number, poor: number) => (value <= good ? "text-[#027A48] bg-[#ECFDF3]" : value <= poor ? "text-[#B54708] bg-[#FFFAEB]" : "text-[#B42318] bg-[#FEF3F2]");
const toneLabel = (value: number, good: number, poor: number) => (value <= good ? "Bom" : value <= poor ? "Precisa melhorar" : "Ruim");

/** Aba Site: o que deixa o site lento (PageSpeed, celular) e como o LCP se compara com os diretos. */
export function WebsiteVitalsCard({ vitals, measuredAt, compare }: { vitals: Vitals | null; measuredAt: string | null; compare: { username: string; isOwn: boolean; current: boolean; lcp: number | null }[] }) {
  if (!vitals) {
    return (
      <section className="rounded-xl border border-[#E4E7EC] bg-white p-4">
        <h2 className="text-sm font-semibold text-[#101828]">O que pesa no carregamento</h2>
        <p className="mt-1 text-xs text-[#98A2B3]">Clique em &quot;Medir site&quot; para ver os indicadores de carregamento.</p>
      </section>
    );
  }
  const row = (source: "lab" | "field") => VITALS.map((def) => {
    const value = source === "lab" ? (def.key === "inp" ? null : vitals.lab[def.key]) : vitals.field ? (def.key === "lcp" || def.key === "cls" || def.key === "inp" ? vitals.field[def.key] : null) : null;
    if (value == null) return null;
    return (
      <div key={`${source}-${def.key}`} className="rounded-lg border border-[#EAECF0] p-2.5" title={def.hint}>
        <p className="text-[11px] text-[#667085]">{def.label}</p>
        <p className="mt-0.5 flex items-center justify-between gap-2"><span className="text-lg font-semibold text-[#101828]">{show(value, def.unit)}</span><span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${tone(value, def.good, def.poor)}`}>{toneLabel(value, def.good, def.poor)}</span></p>
        <p className="mt-0.5 text-[10px] text-[#98A2B3]">{def.hint}</p>
      </div>
    );
  }).filter(Boolean);
  const ranked = compare.filter((c) => c.lcp !== null).sort((a, b) => a.lcp! - b.lcp!);
  return (
    <section className="rounded-xl border border-[#E4E7EC] bg-white p-4">
      <h2 className="text-sm font-semibold text-[#101828]">O que pesa no carregamento</h2>
      <p className="mb-3 text-xs text-[#667085]">Teste do Google no celular{measuredAt ? `, em ${measuredAt}` : ""}. Verde é bom, amarelo precisa melhorar, vermelho é ruim, pelos limites do próprio Google.</p>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">{row("lab")}</div>
      {vitals.field ? (
        <>
          <p className="mb-2 mt-4 text-xs font-semibold text-[#344054]">Visitantes reais (Chrome, últimos 28 dias)</p>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">{row("field")}</div>
        </>
      ) : <p className="mt-3 text-[11px] text-[#98A2B3]">O Google ainda não tem dados de visitantes reais deste site (precisa de mais tráfego).</p>}
      {vitals.opportunities.length > 0 && (
        <div className="mt-4">
          <p className="mb-1.5 text-xs font-semibold text-[#344054]">O que mais atrasa (economia estimada)</p>
          <ul className="flex flex-col gap-1">
            {vitals.opportunities.map((o) => <li key={o.title} className="flex justify-between gap-3 border-t border-[#F2F4F7] pt-1 text-xs text-[#344054] first:border-0 first:pt-0"><span>{o.title}</span><span className="shrink-0 font-semibold text-[#B42318]">−{show(o.savingsMs, "s")}</span></li>)}
          </ul>
        </div>
      )}
      {ranked.length > 1 && (
        <div className="mt-4">
          <p className="mb-1.5 text-xs font-semibold text-[#344054]">Conteúdo principal na tela (LCP), do mais rápido ao mais lento</p>
          {ranked.map((c, i) => (
            <p key={c.username} className={`flex justify-between border-t border-[#F2F4F7] py-1 text-xs first:border-0 ${c.current ? "font-semibold text-[#101828]" : "text-[#475467]"}`}>
              <span>{i + 1}º @{c.username}{c.isOwn ? " (cliente)" : ""}</span><span>{show(c.lcp!, "s")}</span>
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
