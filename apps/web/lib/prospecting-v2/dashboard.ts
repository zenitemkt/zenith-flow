/**
 * Painel da Prospecção V2 (fatia 5): funil por campanha e por nicho. `summarize` é puro (testado);
 * `loadDashboard` busca no banco.
 */
import { prisma } from "@zenite-mkt/db";

export interface DashboardRow {
  id: string;
  campaignId: string;
  stage: string;
  enrichedAt: Date | null;
  decisionMaker: string | null;
  cadenceStartedAt: Date | null;
  whatsappAt: Date | null;
  whatsappSkipped: boolean;
  directAt: Date | null;
  directSkipped: boolean;
  emailAt: Date | null;
  emailSkipped: boolean;
  lastTouchAt: Date | null;
  lastTouchSkipped: boolean;
  repliedAt: Date | null;
  replyChannel: string | null;
  returnAt: Date | null;
  leadId: string | null;
}

export interface Funnel {
  found: number;
  enriched: number;
  withDecisionMaker: number;
  inCadence: number;
  whatsapp: number;
  direct: number;
  email: number;
  lastTouch: number;
  replied: number;
  repliedBy: Record<string, number>;
  meetings: number;
  closed: number;
  notNow: number;
  optOut: number;
  noReply: number;
}

const sent = (at: Date | null, skipped: boolean) => Boolean(at && !skipped);

/** Soma o funil de um grupo de empresas. `meetings` e `closed` vêm de fora (conversas e leads). */
export function summarize(rows: DashboardRow[], meetingIds: Set<string>, closedLeadIds: Set<string>): Funnel {
  const f: Funnel = { found: 0, enriched: 0, withDecisionMaker: 0, inCadence: 0, whatsapp: 0, direct: 0, email: 0, lastTouch: 0, replied: 0, repliedBy: {}, meetings: 0, closed: 0, notNow: 0, optOut: 0, noReply: 0 };
  for (const r of rows) {
    f.found++;
    if (r.enrichedAt) f.enriched++;
    if (r.decisionMaker) f.withDecisionMaker++;
    if (r.cadenceStartedAt) f.inCadence++;
    if (sent(r.whatsappAt, r.whatsappSkipped)) f.whatsapp++;
    if (sent(r.directAt, r.directSkipped)) f.direct++;
    if (sent(r.emailAt, r.emailSkipped)) f.email++;
    if (sent(r.lastTouchAt, r.lastTouchSkipped)) f.lastTouch++;
    if (r.repliedAt) {
      f.replied++;
      const channel = r.replyChannel ?? "manual";
      f.repliedBy[channel] = (f.repliedBy[channel] ?? 0) + 1;
    }
    if (meetingIds.has(r.id)) f.meetings++;
    if (r.leadId && closedLeadIds.has(r.leadId)) f.closed++;
    if (r.stage === "agora_nao") f.notNow++;
    if (r.stage === "saiu") f.optOut++;
    if (r.stage === "sem_resposta") f.noReply++;
  }
  return f;
}

/** Percentual inteiro, "—" sem base. */
export const rate = (part: number, total: number) => (total ? `${Math.round((part / total) * 100)}%` : "—");

export interface DashboardGroup {
  key: string;
  label: string;
  detail: string;
  funnel: Funnel;
}

export async function loadDashboard(agencyId: string): Promise<{ total: Funnel; campaigns: DashboardGroup[]; segments: DashboardGroup[] }> {
  const [campaigns, rows, bookings] = await Promise.all([
    prisma.outreachCampaign.findMany({ where: { agencyId }, select: { id: true, name: true, segment: true, status: true }, orderBy: { createdAt: "desc" } }),
    prisma.outreachProspect.findMany({
      where: { agencyId },
      select: {
        id: true,
        campaignId: true,
        stage: true,
        enrichedAt: true,
        decisionMaker: true,
        cadenceStartedAt: true,
        whatsappAt: true,
        whatsappSkipped: true,
        directAt: true,
        directSkipped: true,
        emailAt: true,
        emailSkipped: true,
        lastTouchAt: true,
        lastTouchSkipped: true,
        repliedAt: true,
        replyChannel: true,
        returnAt: true,
        leadId: true,
      },
    }),
    // Reunião marcada pela conversa da V2 (pela Milena ou pela equipe na mesma conversa), sem as canceladas.
    prisma.assistantBooking.findMany({ where: { agencyId, status: { not: "cancelled" }, conversation: { outreachProspectId: { not: null } } }, select: { conversation: { select: { outreachProspectId: true } } } }),
  ]);
  const leadIds = rows.map((r) => r.leadId).filter((id): id is string => Boolean(id));
  const closed = leadIds.length ? await prisma.lead.findMany({ where: { agencyId, id: { in: leadIds }, status: "CONVERTIDO" }, select: { id: true } }) : [];
  const meetingIds = new Set(bookings.map((b) => b.conversation.outreachProspectId!));
  const closedLeadIds = new Set(closed.map((l) => l.id));

  const byCampaign = new Map<string, DashboardRow[]>();
  for (const r of rows) (byCampaign.get(r.campaignId) ?? byCampaign.set(r.campaignId, []).get(r.campaignId)!).push(r);

  const campaignGroups = campaigns.map((c) => ({ key: c.id, label: c.name, detail: c.status === "active" ? c.segment : `${c.segment} · ${c.status === "paused" ? "pausada" : "arquivada"}`, funnel: summarize(byCampaign.get(c.id) ?? [], meetingIds, closedLeadIds) }));

  const bySegment = new Map<string, DashboardRow[]>();
  for (const c of campaigns) {
    const key = c.segment.trim().toLowerCase();
    bySegment.set(key, [...(bySegment.get(key) ?? []), ...(byCampaign.get(c.id) ?? [])]);
  }
  const segmentGroups = [...bySegment.entries()].map(([key, list]) => ({
    key,
    label: campaigns.find((c) => c.segment.trim().toLowerCase() === key)!.segment,
    detail: `${campaigns.filter((c) => c.segment.trim().toLowerCase() === key).length} campanha(s)`,
    funnel: summarize(list, meetingIds, closedLeadIds),
  }));

  return { total: summarize(rows, meetingIds, closedLeadIds), campaigns: campaignGroups, segments: segmentGroups };
}
