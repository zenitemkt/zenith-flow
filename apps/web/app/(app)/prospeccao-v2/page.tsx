import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@zenite-mkt/db";
import { requireSessionAndMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { CAMPAIGN_STATUS_LABEL, type CampaignStatus } from "@/lib/prospecting-v2/rules";
import { DAILY_START_HARD_CAP, DAILY_START_LIMIT, STAGE_LABEL, STEP_LABEL, renderText, textFor, type ManualStep } from "@/lib/prospecting-v2/cadence";
import type { Diagnosis } from "@/lib/prospecting-v2/enrich-rules";
import { getDailyQueue, textContext } from "@/lib/prospecting-v2/outreach";
import { loadDashboard, rate, type DashboardGroup, type Funnel } from "@/lib/prospecting-v2/dashboard";
import { EnrichAllButton, ProspectReview, type ReviewData } from "./ProspectReview";
import { CARD, dateShort, formatPhone, tempOf } from "../prospeccao/shared";
import { CampaignForm } from "./CampaignForm";
import { CampaignActions } from "./CampaignActions";
import { CampaignTexts } from "./CampaignTexts";
import { ProspectStageActions, SendEmailsButton, StartBestForm } from "./CadenceControls";
import { QueueRow } from "./QueueRow";
import { SearchWatcher } from "./SearchWatcher";

export const dynamic = "force-dynamic";

type Tab = "campanhas" | "empresas" | "fila" | "painel";
/** Filtros da aba Empresas, na ordem do funil. */
const STAGE_FILTERS = ["novo", "em_cadencia", "respondeu", "agora_nao", "sem_resposta", "saiu", "descartado"] as const;

const TABS: { id: Tab; label: string }[] = [
  { id: "campanhas", label: "Campanhas" },
  { id: "empresas", label: "Empresas" },
  { id: "fila", label: "Fila do dia" },
  { id: "painel", label: "Painel" },
];

/** O método inteiro, com o que já funciona e o que vem nas próximas entregas. */
const FLOW: { label: string; detail: string; ready: boolean }[] = [
  { label: "Alvo", detail: "Nicho + cidades + oferta, busca no Google Maps", ready: true },
  { label: "Enriquecer", detail: "IA acha o decisor, faz o mini-diagnóstico e escreve a mensagem", ready: true },
  { label: "Revisar", detail: "Você aprova, edita ou descarta", ready: true },
  { label: "Cadência", detail: "D0 WhatsApp · D1 Direct · D3 e-mail · D7 último toque", ready: true },
  { label: "Conversa", detail: "A Milena responde e marca a reunião", ready: true },
  { label: "Fechamento", detail: "Você liga só para quem respondeu positivo", ready: true },
  { label: "Retorno", detail: '"Agora não" volta em 60 a 90 dias', ready: true },
];

export default async function ProspeccaoV2Page({ searchParams }: { searchParams: { aba?: string; campanha?: string; filtro?: string } }) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership) redirect("/login");
  if (isClientRole(membership.role)) redirect("/");
  const agencyId = membership.agencyId;
  const tab: Tab = TABS.find((t) => t.id === searchParams.aba)?.id ?? "campanhas";

  const [campaigns, settings] = await Promise.all([
    prisma.outreachCampaign.findMany({ where: { agencyId }, orderBy: [{ status: "asc" }, { createdAt: "desc" }] }),
    prisma.prospectingSettings.findUnique({ where: { agencyId }, select: { apifyTokenEnc: true } }),
  ]);
  const searching = campaigns.some((c) => Array.isArray(c.pendingRuns) && c.pendingRuns.length > 0);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-lg font-semibold text-[#101828]">Prospecção V2</h1>
        <p className="text-sm text-[#667085]">Campanhas por nicho com oferta da época, focadas em falar com quem decide. A Prospecção automática (V1) continua funcionando como antes.</p>
      </div>

      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-7">
        {FLOW.map((step, i) => (
          <li key={step.label} className={`rounded-lg border px-3 py-2 ${step.ready ? "border-[#ABEFC6] bg-[#ECFDF3]" : "border-[#E4E7EC] bg-white"}`}>
            <p className="text-xs font-semibold text-[#101828]">
              {i + 1}. {step.label}
            </p>
            <p className="mt-0.5 text-[11px] leading-snug text-[#667085]">{step.detail}</p>
            <p className={`mt-1 text-[10px] font-semibold ${step.ready ? "text-[#027A48]" : "text-[#98A2B3]"}`}>{step.ready ? "Pronto" : "Em desenvolvimento"}</p>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap gap-1 border-b border-[#E4E7EC]">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={t.id === "campanhas" ? "/prospeccao-v2" : `/prospeccao-v2?aba=${t.id}`}
            className={`-mb-px rounded-t-lg border-b-2 px-3 py-2 text-sm font-medium ${tab === t.id ? "border-[#FF2B00] text-[#FF2B00]" : "border-transparent text-[#667085] hover:text-[#344054]"}`}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {searching && <SearchWatcher />}

      {tab === "campanhas" && <CampanhasTab agencyId={agencyId} campaigns={campaigns} hasToken={Boolean(settings?.apifyTokenEnc)} />}
      {tab === "empresas" && <EmpresasTab agencyId={agencyId} campaigns={campaigns} campanha={searchParams.campanha} filtro={searchParams.filtro} />}
      {tab === "fila" && <FilaTab agencyId={agencyId} campaigns={campaigns} />}
      {tab === "painel" && <PainelTab agencyId={agencyId} />}
    </div>
  );
}

type Campaign = Awaited<ReturnType<typeof prisma.outreachCampaign.findMany>>[number];

async function CampanhasTab({ agencyId, campaigns, hasToken }: { agencyId: string; campaigns: Campaign[]; hasToken: boolean }) {
  const counts = await prisma.outreachProspect.groupBy({ by: ["campaignId", "stage"], where: { agencyId }, _count: { _all: true } });
  const countOf = (campaignId: string, stage: string) => counts.find((c) => c.campaignId === campaignId && c.stage === stage)?._count._all ?? 0;

  return (
    <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
      <section className="flex flex-col gap-3">
        {!hasToken && (
          <p className="rounded-lg bg-[#FFFAEB] px-3 py-2 text-xs text-[#B54708]">
            A busca usa a mesma chave do Apify da Prospecção automática.{" "}
            <Link href="/prospeccao" className="font-semibold underline">
              Cadastre a chave lá
            </Link>{" "}
            para buscar empresas.
          </p>
        )}
        {campaigns.length === 0 && (
          <div className={`${CARD} text-center`}>
            <p className="text-sm font-semibold text-[#101828]">Nenhuma campanha ainda</p>
            <p className="mt-1 text-xs text-[#667085]">Crie a primeira ao lado. Ex.: escolinhas em Americana com a Campanha de Matrículas 2027.</p>
          </div>
        )}
        {campaigns.map((c) => {
          const pending = Array.isArray(c.pendingRuns) ? c.pendingRuns.length : 0;
          const status = c.status as CampaignStatus;
          return (
            <article key={c.id} className={`${CARD} ${status === "archived" ? "opacity-70" : ""}`}>
              <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#101828]">{c.name}</h3>
                  <p className="text-xs text-[#667085]">
                    “{c.segment}” em {c.cities.join(" · ")}
                  </p>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${status === "active" ? "bg-[#ECFDF3] text-[#027A48]" : "bg-[#F2F4F7] text-[#475467]"}`}>{CAMPAIGN_STATUS_LABEL[status] ?? c.status}</span>
              </div>
              <p className="mb-3 rounded-lg bg-[#F9FAFB] px-3 py-2 text-xs text-[#344054]">
                <span className="font-semibold">Oferta:</span> {c.offer}
              </p>
              <div className="mb-3 flex flex-wrap gap-3 text-xs text-[#475467]">
                <Link href={`/prospeccao-v2?aba=empresas&campanha=${c.id}`} className="font-semibold text-[#FF2B00] hover:underline">
                  {countOf(c.id, "novo")} empresa(s) na lista
                </Link>
                <span>{countOf(c.id, "em_cadencia")} em cadência</span>
                <span>{countOf(c.id, "respondeu")} respondeu</span>
                <span>{countOf(c.id, "descartado")} descartada(s)</span>
                <span>{c.lastSearchAt ? `Última busca em ${dateShort(c.lastSearchAt)}` : "Ainda sem busca"}</span>
                {pending > 0 && <span className="font-semibold text-[#C4320A]">Buscando ({pending} cidade(s))</span>}
              </div>
              {c.lastSearchError && <p className="mb-3 rounded-lg bg-[#FEF3F2] px-3 py-2 text-xs text-[#B42318]">{c.lastSearchError}</p>}
              <div className="flex flex-wrap items-start gap-1.5">
                <CampaignActions
                  campaign={{ id: c.id, name: c.name, segment: c.segment, cities: c.cities, offer: c.offer, maxPerSearch: c.maxPerSearch }}
                  status={c.status}
                  searching={pending > 0}
                  hasToken={hasToken}
                />
                <CampaignTexts campaignId={c.id} initial={{ whatsappBody: c.whatsappBody, directBody: c.directBody, emailSubject: c.emailSubject, emailBody: c.emailBody, lastTouchBody: c.lastTouchBody }} />
              </div>
            </article>
          );
        })}
      </section>
      <section className={`${CARD} h-fit`}>
        <h2 className="mb-1 text-sm font-semibold text-[#101828]">Nova campanha</h2>
        <p className="mb-3 text-xs text-[#667085]">Um nicho, as cidades e a oferta com urgência. Empresas que a V1 já abordou, leads e quem pediu pra sair ficam de fora da busca.</p>
        <CampaignForm />
      </section>
    </div>
  );
}

async function EmpresasTab({ agencyId, campaigns, campanha, filtro }: { agencyId: string; campaigns: Campaign[]; campanha?: string; filtro?: string }) {
  const campaign = campaigns.find((c) => c.id === campanha) ?? null;
  const stage = STAGE_FILTERS.find((st) => st === filtro) ?? "novo";
  const scope = { agencyId, ...(campaign ? { campaignId: campaign.id } : {}) };
  const [prospects, notEnriched, agency, conversations] = await Promise.all([
    prisma.outreachProspect.findMany({ where: { ...scope, stage }, orderBy: [{ score: "desc" }, { createdAt: "desc" }], take: 300, include: { campaign: true } }),
    stage === "novo" ? prisma.outreachProspect.count({ where: { ...scope, stage: "novo", enrichedAt: null } }) : Promise.resolve(0),
    prisma.agency.findUnique({ where: { id: agencyId }, select: { name: true } }),
    ["em_cadencia", "respondeu", "agora_nao", "sem_resposta"].includes(stage)
      ? prisma.assistantConversation.findMany({ where: { agencyId, outreachProspectId: { not: null } }, select: { id: true, outreachProspectId: true } })
      : Promise.resolve([]),
  ]);
  const conversationOf = new Map(conversations.map((c) => [c.outreachProspectId!, c.id]));
  const review = (p: (typeof prospects)[number]): ReviewData => {
    const diagnosis = (p.diagnosis as Diagnosis | null)?.items;
    return {
      id: p.id,
      decisionMaker: p.decisionMaker,
      decisionMakerRole: p.decisionMakerRole,
      decisionMakerSource: p.decisionMakerSource,
      decisionMakerEvidence: p.decisionMakerEvidence,
      diagnosis: Array.isArray(diagnosis) ? diagnosis : [],
      hook: p.hook,
      enrichedAt: p.enrichedAt?.toISOString() ?? null,
      enrichError: p.enrichError,
      preview: renderText(textFor(p.campaign, "whatsappBody"), textContext(p, p.campaign, agency?.name ?? "nossa agência")),
    };
  };
  const href = (next: { campanha?: string | null; filtro?: string | null }) => {
    const params = new URLSearchParams({ aba: "empresas" });
    const c = next.campanha === undefined ? campaign?.id : next.campanha;
    const f = next.filtro === undefined ? (stage === "novo" ? null : stage) : next.filtro;
    if (c) params.set("campanha", c);
    if (f) params.set("filtro", f);
    return `/prospeccao-v2?${params.toString()}`;
  };
  const chip = (active: boolean) => `rounded-full border px-3 py-1 text-xs font-medium ${active ? "border-[#FF2B00] bg-[#FFF1EC] text-[#C4320A]" : "border-[#E4E7EC] bg-white text-[#475467] hover:bg-[#F9FAFB]"}`;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1.5">
        <Link href={href({ campanha: null })} className={chip(!campaign)}>
          Todas as campanhas
        </Link>
        {campaigns.map((c) => (
          <Link key={c.id} href={href({ campanha: c.id })} className={chip(campaign?.id === c.id)}>
            {c.name}
          </Link>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {STAGE_FILTERS.map((st) => (
          <Link key={st} href={href({ filtro: st === "novo" ? null : st })} className={chip(stage === st)}>
            {STAGE_LABEL[st]}
          </Link>
        ))}
      </div>

      {stage === "novo" && <EnrichAllButton campaignId={campaign?.id ?? null} pending={notEnriched} />}

      <section className={`${CARD} overflow-x-auto p-0`}>
        {prospects.length === 0 ? (
          <p className="p-6 text-center text-sm text-[#667085]">{stage === "novo" ? "Nenhuma empresa na lista. Crie uma campanha e clique em Buscar empresas." : `Nenhuma empresa em "${STAGE_LABEL[stage]}".`}</p>
        ) : (
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="border-b border-[#E4E7EC] bg-[#F9FAFB] text-[11px] uppercase text-[#667085]">
              <tr>
                <th className="px-3 py-2 font-semibold">Empresa</th>
                <th className="px-3 py-2 font-semibold">Contato</th>
                <th className="px-3 py-2 font-semibold">Google</th>
                {stage === "novo" && <th className="px-3 py-2 font-semibold">Decisor e diagnóstico</th>}
                <th className="px-3 py-2 font-semibold">{stage === "novo" ? "Potencial" : "Cadência"}</th>
                <th className="px-3 py-2 font-semibold" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F4F7]">
              {prospects.map((p) => {
                const temp = tempOf(p.temperature);
                return (
                  <tr key={p.id} className="align-top">
                    <td className="px-3 py-2">
                      <p className="font-semibold text-[#101828]">{p.mapsUrl ? <a href={p.mapsUrl} target="_blank" rel="noreferrer" className="hover:underline">{p.name}</a> : p.name}</p>
                      <p className="text-[#667085]">
                        {p.city}
                        {!campaign && ` · ${p.campaign.name}`}
                      </p>
                    </td>
                    <td className="px-3 py-2 text-[#475467]">
                      <p>{formatPhone(p.phone)}</p>
                      {p.email && <p>{p.email}</p>}
                      {p.website ? (
                        <a href={p.website} target="_blank" rel="noreferrer" className="text-[#175CD3] hover:underline">
                          site
                        </a>
                      ) : (
                        <p className="text-[#98A2B3]">sem site</p>
                      )}
                    </td>
                    <td className="px-3 py-2 text-[#475467]">{p.rating != null ? `★ ${p.rating.toFixed(1)} (${p.reviewCount ?? 0})` : "—"}</td>
                    {stage === "novo" && (
                      <td className="px-3 py-2">
                        <ProspectReview data={review(p)} />
                      </td>
                    )}
                    <td className="px-3 py-2">
                      {stage === "novo" ? (
                        <>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${temp.className}`}>{temp.label}</span>
                          <p className="mt-1 text-[11px] text-[#667085]">{p.potential}</p>
                          {p.returnedAt && <p className="mt-1 text-[11px] font-semibold text-[#B54708]">Voltou do “agora não” em {dateShort(p.returnedAt)}</p>}
                        </>
                      ) : (
                        <CadenceProgress p={p} />
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <ProspectStageActions id={p.id} stage={p.stage} conversationId={conversationOf.get(p.id) ?? null} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

type ProgressFields = { whatsappAt: Date | null; whatsappSkipped: boolean; directAt: Date | null; directSkipped: boolean; emailAt: Date | null; emailSkipped: boolean; lastTouchAt: Date | null; lastTouchSkipped: boolean; repliedAt: Date | null; replyChannel: string | null; returnAt: Date | null };

/** D0 · D1 · D3 · D7 com ✓ (enviado), – (pulado) ou · (ainda não). */
function CadenceProgress({ p }: { p: ProgressFields }) {
  const steps: { label: string; at: Date | null; skipped: boolean }[] = [
    { label: "D0", at: p.whatsappAt, skipped: p.whatsappSkipped },
    { label: "D1", at: p.directAt, skipped: p.directSkipped },
    { label: "D3", at: p.emailAt, skipped: p.emailSkipped },
    { label: "D7", at: p.lastTouchAt, skipped: p.lastTouchSkipped },
  ];
  return (
    <div className="flex flex-col gap-1">
      <div className="flex gap-1">
        {steps.map((st) => (
          <span
            key={st.label}
            title={st.at ? `${st.skipped ? "Pulado" : "Enviado"} em ${dateShort(st.at)}` : "Ainda não"}
            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${st.at ? (st.skipped ? "bg-[#F2F4F7] text-[#98A2B3] line-through" : "bg-[#ECFDF3] text-[#027A48]") : "bg-white text-[#98A2B3] ring-1 ring-[#E4E7EC]"}`}
          >
            {st.label}
          </span>
        ))}
      </div>
      {p.repliedAt && <p className="text-[11px] font-medium text-[#027A48]">Respondeu em {dateShort(p.repliedAt)}{p.replyChannel && p.replyChannel !== "manual" ? ` (${p.replyChannel})` : ""}</p>}
      {p.returnAt && <p className="text-[11px] font-medium text-[#B54708]">Volta pra lista em {dateShort(p.returnAt)}</p>}
    </div>
  );
}

async function FilaTab({ agencyId, campaigns }: { agencyId: string; campaigns: Campaign[] }) {
  const { items, emailsDue, startedToday } = await getDailyQueue(agencyId);
  const active = campaigns.filter((c) => c.status === "active").map((c) => ({ id: c.id, name: c.name }));
  // Empresas na lista com decisor, por campanha ativa ("" = todas), pro "Priorizar quem tem decisor".
  const decisorRows = await prisma.outreachProspect.groupBy({
    by: ["campaignId"],
    where: { agencyId, stage: "novo", campaign: { status: "active" }, decisionMaker: { not: null }, NOT: { decisionMaker: "" } },
    _count: { _all: true },
  });
  const decisorAvailable: Record<string, number> = { "": 0 };
  for (const r of decisorRows) {
    decisorAvailable[r.campaignId] = r._count._all;
    decisorAvailable[""] = (decisorAvailable[""] ?? 0) + r._count._all;
  }
  const groups: { step: ManualStep; title: string; hint: string }[] = [
    { step: "whatsapp", title: "WhatsApp · Dia 0", hint: "Abra, envie pelo celular e marque Enviado." },
    { step: "direct", title: "Direct do Instagram · Dia 1", hint: "Abre o Direct com o texto copiado: cole, envie e marque." },
    { step: "last_touch", title: "Último toque no WhatsApp · Dia 7", hint: "Mensagem curta de despedida pra quem não respondeu." },
  ];

  return (
    <div className="grid gap-4 lg:grid-cols-[3fr_1fr]">
      <div className="flex flex-col gap-4">
        {items.length === 0 && (
          <div className={`${CARD} text-center`}>
            <p className="text-sm font-semibold text-[#101828]">Nada pra enviar agora 🎉</p>
            <p className="mt-1 text-xs text-[#667085]">Adicione empresas à cadência ao lado. Elas entram na fila do WhatsApp de hoje.</p>
          </div>
        )}
        {groups.map((g) => {
          const list = items.filter((i) => i.step === g.step);
          if (!list.length) return null;
          const late = list.filter((i) => i.late).length;
          return (
            <section key={g.step} className="flex flex-col gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#101828]">
                  {g.title} <span className="font-normal text-[#667085]">· {list.length} pendente(s){late ? `, ${late} atrasada(s)` : ""}</span>
                </h2>
                <p className="text-[11px] text-[#667085]">{g.hint}</p>
              </div>
              <ul className="flex flex-col gap-2">
                {list.map((item) => (
                  <QueueRow key={`${item.id}-${item.step}`} item={{ ...item }} />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <aside className="flex flex-col gap-4">
        <section className={CARD}>
          <h2 className="mb-1 text-sm font-semibold text-[#101828]">Começar cadência</h2>
          <p className="mb-3 text-xs text-[#667085]">
            {startedToday} de {DAILY_START_LIMIT} planejadas hoje. As melhores da lista (pela nota) entram na fila do WhatsApp. Dá pra passar do planejado, em blocos ao longo do dia.
          </p>
          <StartBestForm campaigns={active} started={startedToday} planned={DAILY_START_LIMIT} hardCap={DAILY_START_HARD_CAP} decisorAvailable={decisorAvailable} />
        </section>
        <section className={CARD}>
          <h2 className="mb-1 text-sm font-semibold text-[#101828]">{STEP_LABEL.email}</h2>
          <p className="mb-3 text-xs text-[#667085]">
            {emailsDue > 0 ? `${emailsDue} e-mail(s) vencido(s).` : "Nenhum e-mail vencido."} Saem sozinhos às 9h nos dias úteis, com o link de sair da lista.
          </p>
          <SendEmailsButton due={emailsDue} />
        </section>
        <section className={`${CARD} text-[11px] text-[#667085]`}>
          <p className="mb-1 font-semibold text-[#344054]">Como a fila funciona</p>
          <p>Dias contam a partir do WhatsApp enviado. Quem responde em qualquer canal sai da fila sozinho (WhatsApp e e-mail) ou pelo botão Respondeu (Instagram). Itens não feitos continuam no dia seguinte como atrasados. Ao marcar Enviado no WhatsApp, a conversa fica com a Milena: se a empresa responder, ela conversa com o contexto da campanha, tenta marcar a reunião e registra o “agora não”.</p>
        </section>
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------- painel

const CHANNEL_LABEL: Record<string, string> = { whatsapp: "WhatsApp", email: "e-mail", manual: "marcado à mão" };

async function PainelTab({ agencyId }: { agencyId: string }) {
  const { total, campaigns, segments } = await loadDashboard(agencyId);
  if (total.found === 0) {
    return (
      <div className={`${CARD} text-center`}>
        <p className="text-sm font-semibold text-[#101828]">Ainda sem números</p>
        <p className="mt-1 text-xs text-[#667085]">O painel enche conforme as campanhas buscam empresas e a cadência roda.</p>
      </div>
    );
  }
  const tiles: { label: string; value: number; note: string }[] = [
    { label: "Empresas encontradas", value: total.found, note: `${total.withDecisionMaker} com decisor (${rate(total.withDecisionMaker, total.found)})` },
    { label: "Abordadas", value: total.inCadence, note: `${total.whatsapp} WhatsApp · ${total.direct} Direct · ${total.email} e-mail` },
    { label: "Responderam", value: total.replied, note: `${rate(total.replied, total.inCadence)} das abordadas` },
    { label: "Reuniões marcadas", value: total.meetings, note: `${rate(total.meetings, total.replied)} de quem respondeu` },
    { label: "Fechados", value: total.closed, note: `${rate(total.closed, total.meetings)} das reuniões` },
  ];
  const channels = Object.entries(total.repliedBy).map(([k, v]) => `${v} por ${CHANNEL_LABEL[k] ?? k}`);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {tiles.map((t) => (
          <div key={t.label} className={CARD}>
            <p className="text-xs text-[#667085]">{t.label}</p>
            <p className="mt-1 text-2xl font-semibold text-[#101828]">{t.value.toLocaleString("pt-BR")}</p>
            <p className="mt-0.5 text-[11px] text-[#667085]">{t.note}</p>
          </div>
        ))}
      </div>
      <p className="text-xs text-[#667085]">
        {channels.length ? `Respostas: ${channels.join(", ")}. ` : ""}
        {total.notNow} em “agora não” (voltam pra lista sozinhas), {total.noReply} sem resposta ao fim da sequência, {total.optOut} pediram pra sair.
      </p>
      <FunnelTable title="Por campanha" groups={campaigns} />
      <FunnelTable title="Por nicho" groups={segments} />
      <p className="text-[11px] text-[#98A2B3]">
        Abordadas = entraram na cadência. Reuniões = marcadas na conversa da V2 (sem as canceladas). Fechados = lead da V2 convertido no Comercial.
      </p>
    </div>
  );
}

function FunnelTable({ title, groups }: { title: string; groups: DashboardGroup[] }) {
  const cols: { label: string; value: (f: Funnel) => string | number }[] = [
    { label: "Encontradas", value: (f) => f.found },
    { label: "Com decisor", value: (f) => f.withDecisionMaker },
    { label: "Abordadas", value: (f) => f.inCadence },
    { label: "Responderam", value: (f) => `${f.replied} (${rate(f.replied, f.inCadence)})` },
    { label: "Reuniões", value: (f) => f.meetings },
    { label: "Fechados", value: (f) => f.closed },
    { label: "Agora não", value: (f) => f.notNow },
    { label: "Saíram", value: (f) => f.optOut },
  ];
  return (
    <section className={`${CARD} overflow-x-auto p-0`}>
      <h2 className="px-3 pt-3 text-sm font-semibold text-[#101828]">{title}</h2>
      <table className="mt-2 w-full min-w-[760px] text-left text-xs">
        <thead className="border-b border-[#E4E7EC] bg-[#F9FAFB] text-[11px] uppercase text-[#667085]">
          <tr>
            <th className="px-3 py-2 font-semibold">{title === "Por nicho" ? "Nicho" : "Campanha"}</th>
            {cols.map((c) => (
              <th key={c.label} className="px-3 py-2 text-right font-semibold">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#F2F4F7]">
          {groups.map((g) => (
            <tr key={g.key}>
              <td className="px-3 py-2">
                <p className="font-semibold text-[#101828]">{g.label}</p>
                <p className="text-[#667085]">{g.detail}</p>
              </td>
              {cols.map((c) => (
                <td key={c.label} className="px-3 py-2 text-right tabular-nums text-[#344054]">
                  {c.value(g.funnel)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
