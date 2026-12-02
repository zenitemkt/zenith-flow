import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma, type ProspectStatus } from "@zenite-mkt/db";
import { requireSessionAndMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { mergeProspectingConfig, type ProspectingConfig } from "@/lib/prospecting/config";
import { MAX_SEARCH_COMBINATIONS } from "@/lib/prospecting/search";
import { countEmailReminders, firstEmailDue, getDailyRoutine, getWhatsappFollowUps, sentToday } from "@/lib/prospecting/outreach";
import { listTemplates } from "@/lib/prospecting/template-store";
import { getWhatsappFunnel } from "@/lib/prospecting/funnel";
import { pickTemplate } from "@/lib/prospecting/templates";
import { ProspectingSettingsForm } from "./ProspectingSettingsForm";
import { ProspectSearchButton } from "./ProspectSearchButton";
import { ProspectRowActions } from "./ProspectRowActions";
import { ProspectOwnerForm } from "./ProspectOwnerForm";
import { RemoveFromRoutineButton, RoutineFillButton, RoutineLimitsForm } from "./RoutineControls";
import { WhatsappWorkspace } from "./WhatsappWorkspace";
import { EmailWorkspace } from "./EmailWorkspace";
import { PendingSearchWatcher } from "./PendingSearchWatcher";
import { CARD, TEMPS, contactSummary, formatPhone, tempOf, toClientProspect } from "./shared";

export const dynamic = "force-dynamic";

type Tab = "busca" | "empresas" | "hoje" | "whatsapp" | "email";
/** Na ordem do fluxo: busca → empresas classificadas → rotina do dia (dados do dono) → WhatsApp → e-mail. */
const TABS: { id: Tab; label: string }[] = [
  { id: "busca", label: "Busca" },
  { id: "empresas", label: "Empresas" },
  { id: "hoje", label: "Rotina do dia" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "email", label: "E-mail" },
];
/** Links antigos (aba Contato) caem na aba E-mail. */
const LEGACY_TABS: Record<string, Tab> = { contato: "email" };
/** Abas que trabalham um nicho por vez (o filtro vai junto ao trocar de aba). */
const NICHO_TABS: Tab[] = ["empresas", "hoje", "whatsapp", "email"];
const FILTERS: Record<string, { label: string; statuses: ProspectStatus[] }> = {
  lista: { label: "Na lista", statuses: ["NOVO", "CONTATADO", "RESPONDEU"] },
  leads: { label: "Viraram lead", statuses: ["VIROU_LEAD"] },
  descartados: { label: "Descartados", statuses: ["DESQUALIFICADO"] },
};
const STATUS_LABEL: Record<ProspectStatus, string> = { NOVO: "Novo", CONTATADO: "Contatado", RESPONDEU: "Respondeu", DESQUALIFICADO: "Descartado", VIROU_LEAD: "Virou lead" };

export default async function ProspeccaoPage({ searchParams }: { searchParams: { aba?: string; filtro?: string; temp?: string; nicho?: string } }) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership) redirect("/login");
  if (isClientRole(membership.role)) redirect("/");
  const agencyId = membership.agencyId;
  const tab: Tab = TABS.find((t) => t.id === searchParams.aba)?.id ?? LEGACY_TABS[searchParams.aba ?? ""] ?? "busca";

  const [settings, niches] = await Promise.all([prisma.prospectingSettings.findUnique({ where: { agencyId } }), loadNiches(agencyId)]);
  const config = mergeProspectingConfig(settings?.config);
  const pendingRuns = Array.isArray(settings?.pendingRuns) ? settings.pendingRuns.length : 0;
  // Nicho = o termo buscado no Google Maps (ex.: "imobiliária"). Cada busca vira uma categoria pra trabalhar separado.
  const nicho = niches.find((n) => n.segment === searchParams.nicho)?.segment ?? null;
  const nicheNames = niches.map((n) => n.segment);
  const tabHref = (id: Tab) => {
    const params = new URLSearchParams();
    if (id !== "busca") params.set("aba", id);
    if (nicho && NICHO_TABS.includes(id)) params.set("nicho", nicho);
    const q = params.toString();
    return q ? `/prospeccao?${q}` : "/prospeccao";
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-lg font-semibold text-[#101828]">Prospecção automática</h1>
        <p className="text-sm text-[#667085]">Empresas do Google Maps que ainda não conhecem a Zenite. Só viram lead no Comercial quando engajam.</p>
      </div>

      <div className="flex flex-wrap gap-1 border-b border-[#E4E7EC]">
        {TABS.map((t, i) => (
          <Link
            key={t.id}
            href={tabHref(t.id)}
            className={`-mb-px rounded-t-lg border-b-2 px-3 py-2 text-sm font-medium ${tab === t.id ? "border-[#FF2B00] text-[#FF2B00]" : "border-transparent text-[#667085] hover:text-[#344054]"}`}
          >
            <span className="mr-1 text-[11px] opacity-60">{i + 1}.</span>
            {t.label}
            {t.id === "busca" && pendingRuns > 0 && <span className="ml-1.5 rounded-full bg-[#FFF4ED] px-1.5 py-0.5 text-[10px] text-[#C4320A]">buscando</span>}
          </Link>
        ))}
      </div>

      {pendingRuns > 0 && tab !== "busca" && <PendingSearchWatcher />}

      {NICHO_TABS.includes(tab) && niches.length > 0 && <NichoFilter niches={niches} current={nicho} tab={tab} />}

      {tab === "busca" && (
        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          <section className={CARD}>
            <h2 className="mb-3 text-sm font-semibold text-[#101828]">Onde buscar</h2>
            <ProspectingSettingsForm config={config} hasToken={Boolean(settings?.apifyTokenEnc)} maxCombinations={MAX_SEARCH_COMBINATIONS} />
          </section>
          <section className={CARD}>
            <h2 className="mb-1 text-sm font-semibold text-[#101828]">Buscar empresas</h2>
            <p className="mb-3 text-xs text-[#667085]">Cada busca leva alguns minutos no Apify. Empresas repetidas e quem já é lead da Zenite ficam de fora.</p>
            <ProspectSearchButton pending={pendingRuns} ready={Boolean(settings?.apifyTokenEnc) && config.segments.length > 0 && config.cities.length > 0} />
            {settings?.lastSearchError && <p className="mt-3 rounded-lg bg-[#FEF3F2] px-3 py-2 text-xs text-[#B42318]">{settings.lastSearchError}</p>}
          </section>
          <NichesCard niches={niches} />
        </div>
      )}

      {tab === "empresas" && <EmpresasTab agencyId={agencyId} nicho={nicho} filtro={searchParams.filtro} temp={searchParams.temp} pendingRuns={pendingRuns} lastSearchAt={settings?.lastSearchAt ?? null} />}

      {tab === "hoje" && <RotinaTab agencyId={agencyId} config={config} nicho={nicho} />}

      {tab === "whatsapp" && <WhatsappTab agencyId={agencyId} config={config} rawConfig={settings?.config ?? null} nicho={nicho} niches={nicheNames} />}

      {tab === "email" && <EmailTab agencyId={agencyId} config={config} rawConfig={settings?.config ?? null} nicho={nicho} niches={nicheNames} />}
    </div>
  );
}

async function EmpresasTab({ agencyId, nicho, filtro, temp: tempParam, pendingRuns, lastSearchAt }: { agencyId: string; nicho: string | null; filtro?: string; temp?: string; pendingRuns: number; lastSearchAt: Date | null }) {
  const filter = filtro && FILTERS[filtro] ? filtro : "lista";
  const temp = TEMPS.find((t) => t.id === tempParam)?.id ?? null;
  const scope = { agencyId, ...(nicho ? { segment: nicho } : {}) };
  const [prospects, byStatus, hot, bots] = await Promise.all([
    prisma.prospect.findMany({
      where: { ...scope, status: { in: FILTERS[filter]!.statuses }, ...(temp ? { temperature: temp } : {}) },
      orderBy: [{ score: "desc" }, { createdAt: "desc" }],
      take: 300,
    }),
    prisma.prospect.groupBy({ by: ["status"], where: scope, _count: { _all: true } }),
    prisma.prospect.count({ where: { ...scope, temperature: "QUENTE", status: { in: FILTERS.lista!.statuses } } }),
    // Empresas que responderam com robô de atendimento (menu automático): a Milena parou de responder.
    prisma.assistantConversation.findMany({ where: { agencyId, counterpartBot: true, prospectId: { not: null } }, select: { prospectId: true } }),
  ]);
  const botProspects = new Set(bots.map((b) => b.prospectId));
  const countOf = (statuses: ProspectStatus[]) => byStatus.filter((g) => statuses.includes(g.status)).reduce((total, g) => total + g._count._all, 0);
  const href = (next: { filtro?: string; temp?: string | null }) => {
    const params = new URLSearchParams({ aba: "empresas" });
    const f = next.filtro ?? filter;
    const t = next.temp === undefined ? temp : next.temp;
    if (f !== "lista") params.set("filtro", f);
    if (t) params.set("temp", t);
    if (nicho) params.set("nicho", nicho);
    return `/prospeccao?${params.toString()}`;
  };

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-4">
        {[
          { label: "Na lista", value: countOf(FILTERS.lista!.statuses) },
          { label: "Quentes na lista", value: hot },
          { label: "Viraram lead", value: countOf(FILTERS.leads!.statuses) },
          { label: "Última busca", value: lastSearchAt ? lastSearchAt.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }) : "—" },
        ].map((stat) => (
          <div key={stat.label} className={CARD}>
            <p className="text-xs text-[#667085]">{stat.label}</p>
            <p className="mt-1 text-xl font-semibold text-[#101828]">{stat.value}</p>
          </div>
        ))}
      </div>

      {pendingRuns > 0 && (
        <p className="rounded-lg bg-[#FFF4ED] px-3 py-2 text-xs text-[#C4320A]">
          Tem uma busca em andamento. <Link href="/prospeccao?aba=busca" className="font-semibold underline">Acompanhe na aba Busca</Link>.
        </p>
      )}

      <section className={CARD}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1">
            {Object.entries(FILTERS).map(([id, f]) => (
              <Link key={id} href={href({ filtro: id })} className={`rounded-lg px-3 py-1.5 text-xs font-medium ${filter === id ? "bg-[#FF2B00] text-white" : "text-[#475467] hover:bg-[#F2F4F7]"}`}>
                {f.label} ({countOf(f.statuses)})
              </Link>
            ))}
          </div>
          <div className="flex flex-wrap gap-1">
            <Link href={href({ temp: null })} className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${!temp ? "bg-[#101828] text-white" : "text-[#475467] hover:bg-[#F2F4F7]"}`}>Todas</Link>
            {TEMPS.map((t) => (
              <Link key={t.id} href={href({ temp: t.id })} className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${temp === t.id ? t.className : "text-[#475467] hover:bg-[#F2F4F7]"}`}>{t.label}</Link>
            ))}
          </div>
        </div>

        {prospects.length === 0 ? (
          <p className="rounded-lg bg-[#F9FAFB] px-3 py-6 text-center text-sm text-[#667085]">
            Nenhuma empresa aqui ainda. <Link href="/prospeccao?aba=busca" className="font-semibold text-[#FF2B00] hover:underline">Configure a busca</Link>.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-left text-sm">
              <thead className="text-xs text-[#667085]">
                <tr className="border-b border-[#EAECF0]">
                  <th className="py-2 pr-3 font-medium">Empresa / proprietário</th>
                  <th className="py-2 pr-3 font-medium">Nicho / cidade</th>
                  <th className="py-2 pr-3 font-medium">Telefone (Google)</th>
                  <th className="py-2 pr-3 font-medium">Google</th>
                  <th className="py-2 pr-3 font-medium">Site</th>
                  <th className="py-2 pr-3 font-medium">Nota</th>
                  <th className="py-2 pr-3 font-medium">Contato</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {prospects.map((p) => {
                  const t = tempOf(p.temperature);
                  const contact = contactSummary(toClientProspect(p), botProspects.has(p.id));
                  return (
                    <tr key={p.id} className="border-b border-[#F2F4F7] align-top last:border-0">
                      <td className="py-2.5 pr-3">
                        <p className="font-medium text-[#101828]">{p.mapsUrl ? <a href={p.mapsUrl} target="_blank" rel="noopener noreferrer" className="hover:underline">{p.name}</a> : p.name}</p>
                        <p className="text-[11px] text-[#98A2B3]">{p.potential}</p>
                        <div className="mt-1">
                          <ProspectOwnerForm id={p.id} companyName={p.name} city={p.city} owner={p} />
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-xs text-[#475467]">{p.segment}<br />{p.city}</td>
                      <td className="py-2.5 pr-3 text-xs text-[#344054]">{formatPhone(p.phone)}{p.email && <><br /><span className="text-[#667085]">{p.email}</span></>}</td>
                      <td className="py-2.5 pr-3 text-xs text-[#344054]">{p.rating !== null ? `${p.rating.toLocaleString("pt-BR")} (${p.reviewCount ?? 0})` : "—"}</td>
                      <td className="py-2.5 pr-3 text-xs">{p.website ? <a href={p.website} target="_blank" rel="noopener noreferrer" className="text-[#175CD3] hover:underline">Tem</a> : <span className="text-[#B42318]">Não tem</span>}</td>
                      <td className="py-2.5 pr-3"><span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${t.className}`}>{p.score.toLocaleString("pt-BR")} · {t.label}</span></td>
                      <td className="py-2.5 pr-3 text-xs text-[#475467]">{contact.length ? contact.join(" · ") : "—"}</td>
                      <td className="py-2.5 pr-3 text-xs text-[#475467]">{STATUS_LABEL[p.status]}</td>
                      <td className="py-2.5"><ProspectRowActions id={p.id} status={p.status} leadId={p.leadId} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

async function RotinaTab({ agencyId, config, nicho }: { agencyId: string; config: ProspectingConfig; nicho: string | null }) {
  const now = new Date();
  const [routine, total] = await Promise.all([getDailyRoutine(agencyId, now, nicho), nicho ? getDailyRoutine(agencyId, now).then((r) => r.length) : null]);
  const inRoutine = total ?? routine.length;
  const withOwner = routine.filter((p) => p.ownerPhone || p.ownerEmail).length;
  return (
    <div className="flex flex-col gap-4">
      <section className={`${CARD} flex flex-wrap items-center justify-between gap-3`}>
        <div>
          <h2 className="text-sm font-semibold text-[#101828]">
            Rotina de hoje: {inRoutine} de {config.routineSize} empresas{nicho ? ` (${routine.length} em ${nicho})` : ""}
          </h2>
          <p className="max-w-3xl text-xs text-[#667085]">
            Entram as de maior nota que ainda não receberam nada{nicho ? `, do nicho ${nicho}` : " (escolha um nicho acima pra puxar só dele)"}. Consulte o CNPJ, preencha o proprietário e siga pras abas WhatsApp e E-mail.
            {routine.length > 0 && ` ${withOwner} de ${routine.length} com proprietário preenchido.`}
          </p>
        </div>
        <RoutineFillButton count={inRoutine} size={config.routineSize} segment={nicho} />
      </section>

      <section className={CARD}>
        {routine.length ? (
          <ul>
            {routine.map((p) => {
              const t = tempOf(p.temperature);
              const done = contactSummary(toClientProspect(p));
              return (
                <li key={p.id} className="flex flex-col gap-2 border-b border-[#F2F4F7] py-3 last:border-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#101828]">
                        {p.mapsUrl ? <a href={p.mapsUrl} target="_blank" rel="noopener noreferrer" className="hover:underline">{p.name}</a> : p.name}{" "}
                        <span className={`ml-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${t.className}`}>{p.score.toLocaleString("pt-BR")} · {t.label}</span>
                      </p>
                      <p className="text-xs text-[#667085]">
                        {p.segment} · {p.city} · Google: {formatPhone(p.phone)}
                        {p.email ? ` · ${p.email}` : ""}
                        {done.length ? ` · ${done.join(" · ")}` : ""}
                      </p>
                    </div>
                    <RemoveFromRoutineButton id={p.id} />
                  </div>
                  <ProspectOwnerForm id={p.id} companyName={p.name} city={p.city} owner={p} startOpen />
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="py-3 text-sm text-[#667085]">Rotina vazia{nicho ? ` em ${nicho}` : ""}. Clique em Montar rotina do dia.</p>
        )}
      </section>

      <details className={CARD}>
        <summary className="cursor-pointer text-sm font-semibold text-[#101828]">Tamanho da rotina e limites diários</summary>
        <div className="mt-3">
          <RoutineLimitsForm config={config} />
        </div>
      </details>
    </div>
  );
}

async function WhatsappTab({ agencyId, config, rawConfig, nicho, niches }: { agencyId: string; config: ProspectingConfig; rawConfig: unknown; nicho: string | null; niches: string[] }) {
  const now = new Date();
  const [routine, followUps, templates, today] = await Promise.all([
    getDailyRoutine(agencyId, now, nicho),
    getWhatsappFollowUps(agencyId, now, nicho),
    listTemplates(agencyId, "whatsapp", config, rawConfig),
    sentToday(agencyId, now),
  ]);
  const funnel = await getWhatsappFunnel(agencyId, new Map(templates.map((t) => [t.id, t.name])));
  return (
    <WhatsappWorkspace
      funnel={funnel}
      routine={routine.filter((p) => !p.optOut && (p.status === "NOVO" || p.status === "CONTATADO")).map(toClientProspect)}
      followUps={followUps.map(toClientProspect)}
      templates={templates}
      initialTemplateId={pickTemplate(templates, nicho)!.id}
      niches={niches}
      sentToday={today.whatsapp}
      limit={config.dailyLimits.whatsapp}
    />
  );
}

async function EmailTab({ agencyId, config, rawConfig, nicho, niches }: { agencyId: string; config: ProspectingConfig; rawConfig: unknown; nicho: string | null; niches: string[] }) {
  const now = new Date();
  const [routine, reminders, templates, today] = await Promise.all([
    getDailyRoutine(agencyId, now, nicho),
    countEmailReminders(agencyId, now, nicho),
    listTemplates(agencyId, "email", config, rawConfig),
    sentToday(agencyId, now),
  ]);
  const first = { owner: routine.filter((p) => firstEmailDue(p, "owner")).length, company: routine.filter((p) => firstEmailDue(p, "company")).length };
  return <EmailWorkspace templates={templates} niches={niches} segment={nicho} counts={{ first, reminders }} config={config} sentToday={today.email} />;
}

type Niche = { segment: string; total: number; onList: number; leads: number };
const ON_LIST = new Set<ProspectStatus>(FILTERS.lista!.statuses);

/** Nichos = termos já buscados no Google Maps (campo `segment` de cada empresa), com as contagens. */
async function loadNiches(agencyId: string): Promise<Niche[]> {
  const groups = await prisma.prospect.groupBy({ by: ["segment", "status"], where: { agencyId }, _count: { _all: true } });
  const map = new Map<string, Niche>();
  for (const g of groups) {
    const n = map.get(g.segment) ?? { segment: g.segment, total: 0, onList: 0, leads: 0 };
    n.total += g._count._all;
    if (ON_LIST.has(g.status)) n.onList += g._count._all;
    if (g.status === "VIROU_LEAD") n.leads += g._count._all;
    map.set(g.segment, n);
  }
  return [...map.values()].sort((a, b) => b.onList - a.onList || a.segment.localeCompare(b.segment, "pt-BR"));
}

function nichoHref(tab: Tab, segment: string | null) {
  const params = new URLSearchParams({ aba: tab });
  if (segment) params.set("nicho", segment);
  return `/prospeccao?${params.toString()}`;
}

function NichoFilter({ niches, current, tab }: { niches: Niche[]; current: string | null; tab: Tab }) {
  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1 text-xs font-medium ${active ? "border-[#FF2B00] bg-[#FFF4ED] text-[#C4320A]" : "border-[#E4E7EC] bg-white text-[#475467] hover:bg-[#F9FAFB]"}`;
  const allOnList = niches.reduce((sum, n) => sum + n.onList, 0);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-xs font-medium text-[#667085]">Nicho:</span>
      <Link href={nichoHref(tab, null)} className={chip(!current)}>
        Todos ({allOnList})
      </Link>
      {niches.map((n) => (
        <Link key={n.segment} href={nichoHref(tab, n.segment)} className={chip(current === n.segment)}>
          {n.segment} ({n.onList})
        </Link>
      ))}
    </div>
  );
}

function NichesCard({ niches }: { niches: Niche[] }) {
  return (
    <section className={`${CARD} lg:col-span-2`}>
      <h2 className="mb-1 text-sm font-semibold text-[#101828]">Nichos buscados</h2>
      <p className="mb-3 text-xs text-[#667085]">Cada termo buscado vira um nicho. Escolha um pra trabalhar só ele no dia (ex.: odontologia hoje, imobiliárias amanhã).</p>
      {niches.length === 0 ? (
        <p className="rounded-lg bg-[#F9FAFB] px-3 py-4 text-center text-sm text-[#667085]">Nenhuma empresa importada ainda. Salve um nicho e clique em Buscar empresas.</p>
      ) : (
        <ul className="divide-y divide-[#F2F4F7]">
          {niches.map((n) => (
            <li key={n.segment} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div>
                <p className="text-sm font-medium text-[#101828]">{n.segment}</p>
                <p className="text-xs text-[#667085]">
                  {n.onList} na lista · {n.leads} viraram lead · {n.total} no total
                </p>
              </div>
              <div className="flex gap-2">
                <Link href={nichoHref("empresas", n.segment)} className="rounded-lg border border-[#D0D5DD] px-3 py-1.5 text-xs font-semibold text-[#344054] hover:bg-[#F9FAFB]">
                  Ver empresas
                </Link>
                <Link href={nichoHref("hoje", n.segment)} className="rounded-lg bg-[#FF2B00] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#E62700]">
                  Trabalhar hoje
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
