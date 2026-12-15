import Link from "next/link";
import dynamic from "next/dynamic";
import { redirect } from "next/navigation";
import { prisma } from "@zenite-mkt/db";
import { requireSessionAndMembership } from "@/lib/session";
import { resolvePipelinePeriod } from "@/lib/pipeline-period";
import { resolveTouchpoint } from "@/lib/attribution";
import { TrackingPeriodFilter } from "./TrackingPeriodFilter";
import { BotTrafficToggle } from "./BotTrafficToggle";
import { TrackingSegmentFilter } from "./TrackingSegmentFilter";
import { applySegmentFilters, readSegmentFilters } from "@/lib/tracking-segments";
import { getHiddenClientIds, visibleByOptionalClientWhere } from "@/lib/client-access";

const BarsChart = dynamic(() =>
  import("@/app/_components/charts/BarsChart").then((module) => module.BarsChart),
);

interface PageProps {
  searchParams: { period?: string; year?: string; month?: string; from?: string; to?: string; excludeBots?: string; [key: string]: string | undefined };
}

export default async function TrackingOverviewPage({ searchParams }: PageProps) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership) redirect("/login");
  const hidden = await getHiddenClientIds(membership.agencyId, session.user.id);

  const selectedPeriod = resolvePipelinePeriod({ ...searchParams, period: searchParams.period ?? "today" });
  const range = selectedPeriod.createdAt;
  const agencyId = membership.agencyId;
  // Seção 2.1 (2026-10-22) — filtro de tráfego não humano, ativo por padrão (só desliga com ?excludeBots=0).
  const excludeBots = searchParams.excludeBots !== "0";
  const eventWhereBotFilter = excludeBots ? { session: { isBot: false } } : {};

  const [visitorsCount, sessions, campaigns, leadsCount, totalEventsCount, pageViews, eventGroups, consentDecisions, scrollDepthEvents] =
    await Promise.all([
      // Com o filtro ligado, visitante só conta se tiver ao menos uma sessão humana (antes contava todos).
      prisma.trackingVisitor.count({
        where: { agencyId, ...(range ? { firstSeenAt: range } : {}), ...(excludeBots ? { sessions: { some: { isBot: false } } } : {}) },
      }),
      prisma.trackingSession.findMany({
        where: { visitor: { agencyId }, ...(range ? { startedAt: range } : {}) },
        include: { visitor: { select: { firstSeenAt: true, leadId: true } } },
      }),
      prisma.campaign.findMany({ where: { AND: [visibleByOptionalClientWhere(hidden)], agencyId } }),
      prisma.lead.count({ where: { agencyId, ...(range ? { createdAt: range } : {}) } }),
      prisma.trackingEvent.count({ where: { agencyId, ...eventWhereBotFilter, ...(range ? { occurredAt: range } : {}) } }),
      prisma.trackingEvent.findMany({
        where: { agencyId, eventName: "page_view", ...eventWhereBotFilter, ...(range ? { occurredAt: range } : {}) },
        select: { url: true, sessionId: true },
      }),
      prisma.trackingEvent.groupBy({
        by: ["eventName"],
        where: { agencyId, ...eventWhereBotFilter, ...(range ? { occurredAt: range } : {}) },
        _count: { _all: true },
      }),
      prisma.trackingConsent.findMany({
        where: { agencyId, ...(range ? { createdAt: range } : {}) },
        orderBy: { createdAt: "desc" },
        distinct: ["visitorId"],
        include: {
          visitor: {
            include: {
              lead: { select: { name: true, email: true, phone: true } },
              sessions: { orderBy: { startedAt: "desc" }, take: 1, select: { city: true, region: true, deviceType: true, browser: true, os: true } },
            },
          },
        },
      }),
      prisma.trackingEvent.findMany({
        where: { agencyId, eventName: "scroll_depth", ...eventWhereBotFilter, ...(range ? { occurredAt: range } : {}) },
        select: { sessionId: true, properties: true },
      }),
    ]);

  const botSessionsCount = sessions.filter((trackingSession) => trackingSession.isBot).length;
  const botTrafficPercentage = sessions.length > 0 ? Math.round((botSessionsCount / sessions.length) * 100) : 0;
  const baseSessions = excludeBots ? sessions.filter((trackingSession) => !trackingSession.isBot) : sessions;

  // Filtros de segmento (origem, UTM, página, local, aparelho), por primeiro toque do visitante ou por sessão.
  const { scope: segmentScope, filters: segmentFilters } = readSegmentFilters(searchParams);
  const segmentActive = Object.keys(segmentFilters).length > 0;
  const baseVisitorIds = Array.from(new Set(baseSessions.map((s) => s.visitorId)));
  const firstSessions =
    segmentScope === "primeiro" && baseVisitorIds.length
      ? await prisma.trackingSession.findMany({ where: { visitorId: { in: baseVisitorIds } }, orderBy: { startedAt: "asc" }, distinct: ["visitorId"] })
      : [];
  const segment = applySegmentFilters(baseSessions, new Map(firstSessions.map((s) => [s.visitorId, s])), campaigns, segmentScope, segmentFilters);
  const effectiveSessions = segment.sessions;
  const segmentSessionIds = Array.from(new Set(effectiveSessions.map((s) => s.id)));
  const segmentVisitorIds = new Set(effectiveSessions.map((s) => s.visitorId));
  const [segmentEventGroups, segmentTotalEvents] = segmentActive
    ? await Promise.all([
        prisma.trackingEvent.groupBy({ by: ["eventName"], where: { agencyId, sessionId: { in: segmentSessionIds }, ...(range ? { occurredAt: range } : {}) }, _count: { _all: true } }),
        prisma.trackingEvent.count({ where: { agencyId, sessionId: { in: segmentSessionIds }, ...(range ? { occurredAt: range } : {}) } }),
      ])
    : [eventGroups, totalEventsCount];
  const segmentIdSet = new Set(segmentSessionIds);
  const segmentPageViews = segmentActive ? pageViews.filter((e) => e.sessionId && segmentIdSet.has(e.sessionId)) : pageViews;
  const segmentScrollEvents = segmentActive ? scrollDepthEvents.filter((e) => e.sessionId && segmentIdSet.has(e.sessionId)) : scrollDepthEvents;
  const segmentConsents = segmentActive ? consentDecisions.filter((c) => segmentVisitorIds.has(c.visitorId)) : consentDecisions;
  const segmentVisitorsCount = segmentActive
    ? new Set(effectiveSessions.filter((s) => !range || ((!range.gte || s.visitor.firstSeenAt >= range.gte) && (!range.lt || s.visitor.firstSeenAt < range.lt))).map((s) => s.visitorId)).size
    : visitorsCount;
  const segmentLeadsCount = segmentActive ? new Set(effectiveSessions.map((s) => s.visitor.leadId).filter(Boolean)).size : leadsCount;

  const eventCounts = new Map(segmentEventGroups.map((group) => [group.eventName, group._count._all]));
  const countEvent = (name: string) => eventCounts.get(name) ?? 0;
  const engagedSessions = countEvent("engaged_session");
  const serviceViews = countEvent("service_view");
  const whatsappClicks = countEvent("whatsapp_click");
  const formViews = countEvent("form_view");
  const formStarts = countEvent("form_start");
  const formSubmits = countEvent("form_submit");
  const formAbandons = countEvent("form_abandon");
  const engagementRate = effectiveSessions.length > 0 ? Math.round((engagedSessions / effectiveSessions.length) * 100) : 0;
  const formCompletionRate = formStarts > 0 ? Math.round((formSubmits / formStarts) * 100) : 0;

  const sessions50 = new Set<string>();
  const sessions90 = new Set<string>();
  for (const event of segmentScrollEvents) {
    const percent = typeof (event.properties as Record<string, unknown> | null)?.percent === "number"
      ? ((event.properties as Record<string, unknown>).percent as number)
      : null;
    if (percent === null || !event.sessionId) continue;
    if (percent >= 50) sessions50.add(event.sessionId);
    if (percent >= 90) sessions90.add(event.sessionId);
  }
  const scroll50Rate = effectiveSessions.length > 0 ? Math.round((sessions50.size / effectiveSessions.length) * 100) : 0;
  const scroll90Rate = effectiveSessions.length > 0 ? Math.round((sessions90.size / effectiveSessions.length) * 100) : 0;

  const channelCounts = new Map<string, number>();
  for (const trackingSession of effectiveSessions) {
    const touchpoint = resolveTouchpoint(trackingSession, campaigns);
    channelCounts.set(touchpoint.channel, (channelCounts.get(touchpoint.channel) ?? 0) + 1);
  }
  const topChannels = Array.from(channelCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);
  const maxChannelCount = topChannels.length > 0 ? Math.max(...topChannels.map(([, count]) => count)) : 0;

  // page_view só é gravado com consentimento de analytics; quem recusou ou ignorou o banner (a maioria) entra pela
  // página de entrada da sessão, que é registrada sempre — senão a lista mostra só uma fração das visitas.
  const pagePath = (url: string | null) => {
    if (!url) return "(sem URL)";
    try {
      const path = decodeURIComponent(new URL(url).pathname);
      return path.length > 1 ? path.replace(/\/+$/, "") : path;
    } catch {
      return "(sem URL)";
    }
  };
  const pageCounts = new Map<string, number>();
  const sessionsWithPageView = new Set<string>();
  for (const pageView of segmentPageViews) {
    if (pageView.sessionId) sessionsWithPageView.add(pageView.sessionId);
    const path = pagePath(pageView.url);
    pageCounts.set(path, (pageCounts.get(path) ?? 0) + 1);
  }
  for (const trackingSession of effectiveSessions) {
    if (sessionsWithPageView.has(trackingSession.id)) continue;
    const path = pagePath(trackingSession.landingUrl);
    pageCounts.set(path, (pageCounts.get(path) ?? 0) + 1);
  }
  const topPages = Array.from(pageCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);

  const sessionsByVisitor = new Map<string, number>();
  for (const trackingSession of effectiveSessions) {
    sessionsByVisitor.set(trackingSession.visitorId, (sessionsByVisitor.get(trackingSession.visitorId) ?? 0) + 1);
  }
  const returningVisitorsCount = Array.from(sessionsByVisitor.values()).filter((count) => count > 1).length;

  const cityCounts = new Map<string, number>();
  const deviceCounts = new Map<string, number>();
  const osCounts = new Map<string, number>();
  const browserCounts = new Map<string, number>();
  for (const trackingSession of effectiveSessions) {
    const cityLabel = trackingSession.city
      ? `${trackingSession.city}${trackingSession.region ? ` (${trackingSession.region})` : ""}`
      : null;
    if (cityLabel) cityCounts.set(cityLabel, (cityCounts.get(cityLabel) ?? 0) + 1);
    const deviceLabel = trackingSession.deviceType ?? "desconhecido";
    deviceCounts.set(deviceLabel, (deviceCounts.get(deviceLabel) ?? 0) + 1);
    const osLabel = trackingSession.os ?? "desconhecido";
    osCounts.set(osLabel, (osCounts.get(osLabel) ?? 0) + 1);
    const browserLabel = trackingSession.browser ?? "desconhecido";
    browserCounts.set(browserLabel, (browserCounts.get(browserLabel) ?? 0) + 1);
  }
  const topCities = Array.from(cityCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
  const deviceTotal = effectiveSessions.length;
  const deviceBreakdown = Array.from(deviceCounts.entries()).sort((a, b) => b[1] - a[1]);
  const osBreakdown = Array.from(osCounts.entries()).sort((a, b) => b[1] - a[1]);
  const browserBreakdown = Array.from(browserCounts.entries()).sort((a, b) => b[1] - a[1]);
  const DEVICE_LABELS: Record<string, string> = {
    desktop: "Computador",
    mobile: "Celular",
    tablet: "Tablet",
    desconhecido: "Desconhecido",
  };

  // Visitantes por dia (ou por semana em períodos longos), com todos os dias do filtro no eixo, mesmo os sem visita.
  // Os limites do filtro são dias UTC (resolvePipelinePeriod), então os baldes também usam o dia UTC.
  const DAY_MS = 86_400_000;
  const utcDay = (date: Date) => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const sessionDays = effectiveSessions.map((s) => utcDay(s.startedAt));
  const rangeStart = range?.gte ? utcDay(range.gte) : sessionDays.length ? Math.min(...sessionDays) : utcDay(new Date());
  const rangeEnd = Math.min(range?.lt ? utcDay(range.lt) - DAY_MS : utcDay(new Date()), utcDay(new Date()));
  const weekly = (rangeEnd - rangeStart) / DAY_MS > 62;
  const bucketKey = (date: Date): number => {
    const day = utcDay(date);
    if (!weekly) return day;
    const isoDay = new Date(day).getUTCDay() || 7;
    return day - (isoDay - 1) * DAY_MS;
  };
  const visitorBuckets = new Map<number, { novos: Set<string>; recorrentes: Set<string> }>();
  for (let key = bucketKey(new Date(rangeStart)); key <= rangeEnd; key += weekly ? 7 * DAY_MS : DAY_MS) {
    visitorBuckets.set(key, { novos: new Set<string>(), recorrentes: new Set<string>() });
  }
  for (const trackingSession of effectiveSessions) {
    const key = bucketKey(trackingSession.startedAt);
    const bucket = visitorBuckets.get(key) ?? { novos: new Set<string>(), recorrentes: new Set<string>() };
    const isNew = bucketKey(trackingSession.visitor.firstSeenAt) === key;
    (isNew ? bucket.novos : bucket.recorrentes).add(trackingSession.visitorId);
    visitorBuckets.set(key, bucket);
  }
  // Quem é novo e volta no mesmo dia conta só como novo.
  for (const bucket of visitorBuckets.values()) for (const id of bucket.novos) bucket.recorrentes.delete(id);
  const weeklyVisitorsData = Array.from(visitorBuckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([key, bucket]) => ({
      label: (weekly ? "sem. " : "") + new Date(key).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" }),
      novos: bucket.novos.size,
      recorrentes: bucket.recorrentes.size,
    }));

  const allAcceptedConsents = segmentConsents.filter((decision) => decision.categories.length > 0);
  const acceptedConsents = allAcceptedConsents.slice(0, 50);
  const rejectedConsentsCount = segmentConsents.length - allAcceptedConsents.length;
  // Base = visitantes únicos do período (não só quem respondeu o banner): quem ignorou o banner também entra na conta.
  const consentBase = Math.max(segmentVisitorsCount, segmentConsents.length);
  const acceptedConsentsRatePct = consentBase > 0 ? Math.round((allAcceptedConsents.length / consentBase) * 100) : 0;
  const noConsentAnswerCount = Math.max(0, consentBase - segmentConsents.length);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-lg font-semibold text-[#101828]">Traqueamento</h1><Link href="/comercial/relatorios" className="text-sm font-semibold text-[#FF2B00] hover:underline">Ver conversões comerciais →</Link></div>
        <p className="text-sm text-[#667085]">
          Acessos ao site e o que eles viraram no comercial de {membership.agency.name} (seções 34/36/39 do manual).
          Saúde do coletor, eventos brutos e conexão com Meta/Google Ads ficam em{" "}
          <span className="font-medium">Sistema → Integrações</span>.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <TrackingPeriodFilter
          initialPeriod={selectedPeriod.period}
          initialYear={searchParams.year}
          initialMonth={searchParams.month}
          initialFrom={searchParams.from}
          initialTo={searchParams.to}
        />
        <BotTrafficToggle active={excludeBots} />
        <TrackingSegmentFilter scope={segmentScope} active={segmentFilters} options={segment.options} />
      </div>

      <section className="rounded-xl border border-[#E4E7EC] bg-white p-4">
        <div className="mb-4">
          <h2 className="text-sm font-semibold text-[#101828]">Visão geral de acessos</h2>
          <p className="text-xs text-[#667085]">{selectedPeriod.label}.</p>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <div className="rounded-lg border border-[#EEF0F3] p-3">
            <p className="text-xl font-semibold text-[#101828]">{segmentVisitorsCount}</p>
            <p className="text-xs text-[#667085]">visitantes únicos</p>
          </div>
          <div className="rounded-lg border border-[#EEF0F3] p-3">
            <p className="text-xl font-semibold text-[#101828]">{returningVisitorsCount}</p>
            <p className="text-xs text-[#667085]">visitantes recorrentes</p>
          </div>
          <div className="rounded-lg border border-[#EEF0F3] p-3">
            <p className="text-xl font-semibold text-[#101828]">{effectiveSessions.length}</p>
            <p className="text-xs text-[#667085]">sessões</p>
          </div>
          <div className="rounded-lg border border-[#EEF0F3] p-3">
            <p className="text-xl font-semibold text-[#101828]">{segmentTotalEvents}</p>
            <p className="text-xs text-[#667085]">eventos registrados</p>
          </div>
          <div className="rounded-lg border border-[#EEF0F3] p-3">
            <p className="text-xl font-semibold text-[#101828]">{segmentLeadsCount}</p>
            <p className="text-xs text-[#667085]">leads no período</p>
          </div>
          <div className="rounded-lg border border-[#EEF0F3] p-3">
            <p className="text-xl font-semibold text-[#101828]">{botTrafficPercentage}%</p>
            <p className="text-xs text-[#667085]">
              tráfego não humano detectado ({botSessionsCount} de {sessions.length} sessões)
              {excludeBots ? " · já removido dos números abaixo" : " · incluído nos números abaixo"}
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-[#E4E7EC] bg-white p-4">
        <div className="mb-4">
          <h2 className="text-sm font-semibold text-[#101828]">Comportamento e formulários</h2>
          <p className="text-xs text-[#667085]">Sinais de interesse e avanço dos visitantes no site durante {selectedPeriod.label.toLowerCase()}.</p>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            [serviceViews, "serviços visualizados", "interesse em oferta"],
            [whatsappClicks, "cliques no WhatsApp", "contato direto"],
            [formViews, "visualizações do formulário", "chegaram ao orçamento"],
            [formStarts, "formulários iniciados", "começaram a preencher"],
            [formSubmits, "formulários enviados", formCompletionRate + "% de conclusão"],
            [formAbandons, "formulários abandonados", "iniciaram e não enviaram"],
            [countEvent("form_error"), "erros de formulário", "campos inválidos"],
          ].map(([value, label, detail]) => (
            <div key={String(label)} className="rounded-lg border border-[#EEF0F3] p-3">
              <p className="text-xl font-semibold text-[#101828]">{value}</p>
              <p className="text-xs font-medium text-[#344054]">{label}</p>
              <p className="mt-0.5 text-[11px] text-[#98A2B3]">{detail}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-[#E4E7EC] bg-white p-4">
          <h2 className="text-sm font-semibold text-[#101828]">Páginas mais vistas</h2>
          <p className="mb-3 text-xs text-[#667085]">Quem não aceitou cookies conta pela página de entrada.</p>
          {topPages.length === 0 ? (
            <p className="py-6 text-center text-sm text-[#667085]">Nenhuma página vista neste período.</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {topPages.map(([path, count]) => (
                <div key={path} className="flex items-center justify-between gap-2 text-sm">
                  <span className="truncate text-[#344054]" title={path}>{path}</span>
                  <span className="shrink-0 font-semibold text-[#101828]">{count}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#E4E7EC] bg-white p-4">
          <h2 className="mb-3 text-sm font-semibold text-[#101828]">Por cidade</h2>
          {topCities.length === 0 ? (
            <p className="py-6 text-center text-sm text-[#667085]">Nenhuma cidade identificada neste período.</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {topCities.map(([city, count]) => (
                <div key={city} className="flex items-center justify-between gap-2 text-sm">
                  <span className="truncate text-[#344054]">{city}</span>
                  <span className="shrink-0 font-semibold text-[#101828]">{count}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#E4E7EC] bg-white p-4">
          <h2 className="mb-3 text-sm font-semibold text-[#101828]">Dispositivo</h2>
          {deviceBreakdown.length > 0 && (
            <div className="mb-4 flex flex-wrap gap-2">
              {deviceBreakdown.map(([device, count]) => (
                <span key={device} className="rounded-full bg-[#F2F4F7] px-2.5 py-1 text-xs font-medium text-[#344054]">
                  {DEVICE_LABELS[device] ?? device}: {deviceTotal > 0 ? Math.round((count / deviceTotal) * 100) : 0}%
                </span>
              ))}
            </div>
          )}
          {browserBreakdown.length > 0 && (
            <div className="mb-4">
              <p className="mb-1.5 text-xs font-medium text-[#98A2B3]">Navegador</p>
              <div className="flex flex-col gap-1.5">
                {browserBreakdown.map(([browser, count]) => (
                  <div key={browser} className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate text-[#344054]">{browser === "desconhecido" ? "Desconhecido" : browser}</span>
                    <span className="shrink-0 font-semibold text-[#101828]">{count}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {osBreakdown.length > 0 && (
            <div>
              <p className="mb-1.5 text-xs font-medium text-[#98A2B3]">Sistema operacional</p>
              <div className="flex flex-col gap-1.5">
                {osBreakdown.map(([os, count]) => (
                  <div key={os} className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate text-[#344054]">{os === "desconhecido" ? "Desconhecido" : os}</span>
                    <span className="shrink-0 font-semibold text-[#101828]">{count}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-[#E4E7EC] bg-white p-4">
        <div className="mb-4">
          <h2 className="text-sm font-semibold text-[#101828]">Fontes de tráfego</h2>
          <p className="text-xs text-[#667085]">
            Canal de origem de cada sessão — UTM quando presente, casado com Campanhas (seção 36); senão referrer
            (&quot;Orgânico&quot;) ou acesso direto. Mesma lógica de atribuição usada em Comercial → Campanhas.
          </p>
        </div>
        {topChannels.length === 0 ? (
          <p className="py-6 text-center text-sm text-[#667085]">Nenhuma sessão registrada neste período.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {topChannels.map(([channel, count]) => (
              <div key={channel} className="flex items-center gap-3">
                <span className="w-40 shrink-0 truncate text-sm text-[#344054]" title={channel}>{channel}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#F2F4F7]">
                  <div
                    className="h-full rounded-full bg-[#FF2B00]"
                    style={{ width: `${maxChannelCount > 0 ? (count / maxChannelCount) * 100 : 0}%` }}
                  />
                </div>
                <span className="w-12 shrink-0 text-right text-sm font-semibold text-[#101828]">{count}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-[#E4E7EC] bg-white p-4">
        <div className="mb-4">
          <h2 className="text-sm font-semibold text-[#101828]">Engajamento (quem leu de verdade)</h2>
          <p className="text-xs text-[#667085]">
            Sessão engajada = ficou pelo menos 10s com a aba visível. Rolagem conta quem passou de 50%/90% da página.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-[#EEF0F3] p-3">
            <p className="text-xl font-semibold text-[#101828]">{engagementRate}%</p>
            <p className="text-xs text-[#667085]">Sessões engajadas ({engagedSessions} de {effectiveSessions.length})</p>
          </div>
          <div className="rounded-lg border border-[#EEF0F3] p-3">
            <p className="text-xl font-semibold text-[#101828]">{scroll50Rate}%</p>
            <p className="text-xs text-[#667085]">Rolaram até 50% da página</p>
          </div>
          <div className="rounded-lg border border-[#EEF0F3] p-3">
            <p className="text-xl font-semibold text-[#101828]">{scroll90Rate}%</p>
            <p className="text-xs text-[#667085]">Rolaram até 90% da página</p>
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <div className="rounded-xl border border-[#E4E7EC] bg-white p-4">
          <p className="text-xl font-semibold text-[#101828]">{acceptedConsentsRatePct}%</p>
          <p className="mb-2 text-xs text-[#667085]">aceitaram cookies ({allAcceptedConsents.length} de {consentBase} visitantes)</p>
          <div className="h-1.5 overflow-hidden rounded-full bg-[#F2F4F7]">
            <div className="h-full rounded-full bg-[#17B26A]" style={{ width: `${acceptedConsentsRatePct}%` }} />
          </div>
        </div>
        <div className="rounded-xl border border-[#E4E7EC] bg-white p-4">
          <p className="text-xl font-semibold text-[#101828]">{rejectedConsentsCount}</p>
          <p className="text-xs text-[#667085]">rejeitaram cookies no período</p>
          <p className="mt-1 text-xs text-[#98A2B3]">{noConsentAnswerCount} não responderam ao banner (sem cookies)</p>
        </div>
      </section>

      <section className="rounded-xl border border-[#E4E7EC] bg-white p-4">
        <div className="mb-4">
          <h2 className="text-sm font-semibold text-[#101828]">Visitantes rastreados: novos vs. recorrentes por {weekly ? "semana" : "dia"}</h2>
          <p className="text-xs text-[#667085]">
            Novo rastreado = primeira visita registrada em toda a história. Recorrente rastreado = já havia uma
            visita registrada antes {weekly ? "da semana" : "do dia"}.
          </p>
        </div>
        <BarsChart
          data={weeklyVisitorsData}
          series={[
            { key: "novos", label: "Novos rastreados", color: "#17B26A" },
            { key: "recorrentes", label: "Recorrentes rastreados", color: "#98A2B3" },
          ]}
          stacked
        />
      </section>

      <section className="rounded-xl border border-[#E4E7EC] bg-white p-4">
        <div className="mb-4">
          <h2 className="text-sm font-semibold text-[#101828]">Visitantes que aceitaram cookies</h2>
          <p className="text-xs text-[#667085]">
            {acceptedConsents.length} visitante(s) com a decisão mais recente igual a &quot;aceitar&quot; em{" "}
            {selectedPeriod.label.toLowerCase()} (de até 50 exibidos). Quem recusou ou mudou de ideia depois não
            conta aqui — é sempre a última decisão de cada um.
          </p>
        </div>
        {acceptedConsents.length === 0 ? (
          <p className="py-6 text-center text-sm text-[#667085]">Ninguém aceitou os cookies neste período.</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {acceptedConsents.map((decision) => {
              const lastSession = decision.visitor.sessions[0];
              const cityLabel = lastSession?.city
                ? `${lastSession.city}${lastSession.region ? ` (${lastSession.region})` : ""}`
                : "cidade desconhecida";
              const who = decision.visitor.lead?.name || decision.visitor.lead?.email || decision.visitor.lead?.phone || "Visitante anônimo";
              return (
                <div key={decision.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F2F4F7] py-1.5 text-sm last:border-0">
                  <span className="font-medium text-[#344054]">{who}</span>
                  <span className="text-xs text-[#98A2B3]">
                    {cityLabel} · {DEVICE_LABELS[lastSession?.deviceType ?? "desconhecido"] ?? "aparelho desconhecido"}
                    {lastSession?.os ? ` · ${lastSession.os}` : ""}
                    {lastSession?.browser ? ` · ${lastSession.browser}` : ""} ·{" "}
                    {decision.createdAt.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
