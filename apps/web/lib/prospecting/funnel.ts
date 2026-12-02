import { prisma } from "@zenite-mkt/db";
import { PAIN_LABEL, type ProspectPain } from "./copy";

/**
 * Funil do WhatsApp da prospecção: de quem recebeu a saudação, quantos responderam, quantos viraram lead
 * aquecido, quantos foram desqualificados e quantos viraram cliente. Agrupado por nicho, por modelo e por
 * dor (qual mensagem 3 saiu), pra saber qual texto funciona. Só conta envios desde que o modelo e a dor
 * passaram a ser gravados (os anteriores entram como "Sem registro").
 */
export interface FunnelRow {
  label: string;
  sent: number;
  replied: number;
  warm: number;
  disqualified: number;
  clients: number;
}

export interface WhatsappFunnel {
  byNiche: FunnelRow[];
  byTemplate: FunnelRow[];
  byPain: FunnelRow[];
  total: FunnelRow;
}

interface Outcome {
  segment: string;
  templateId: string | null;
  pain: string | null;
  replied: boolean;
  warm: boolean;
  disqualified: boolean;
  client: boolean;
}

/** Agrupa os resultados (função pura, testável). */
export function buildFunnel(outcomes: Outcome[], templateName: (id: string | null) => string): WhatsappFunnel {
  const group = (key: (o: Outcome) => string) => {
    const rows = new Map<string, FunnelRow>();
    for (const o of outcomes) {
      const label = key(o);
      const row = rows.get(label) ?? { label, sent: 0, replied: 0, warm: 0, disqualified: 0, clients: 0 };
      row.sent++;
      if (o.replied) row.replied++;
      if (o.warm) row.warm++;
      if (o.disqualified) row.disqualified++;
      if (o.client) row.clients++;
      rows.set(label, row);
    }
    return [...rows.values()].sort((a, b) => b.sent - a.sent);
  };
  return {
    byNiche: group((o) => o.segment),
    byTemplate: group((o) => templateName(o.templateId)),
    byPain: group((o) => (o.pain && o.pain in PAIN_LABEL ? PAIN_LABEL[o.pain as ProspectPain | "reception"] : "Sem registro")),
    total: group(() => "Total")[0] ?? { label: "Total", sent: 0, replied: 0, warm: 0, disqualified: 0, clients: 0 },
  };
}

export async function getWhatsappFunnel(agencyId: string, templateNames: Map<string, string>): Promise<WhatsappFunnel> {
  const prospects = await prisma.prospect.findMany({
    where: { agencyId, OR: [{ whatsappSentAt: { not: null } }, { ownerWhatsappSentAt: { not: null } }] },
    select: { id: true, segment: true, status: true, whatsappTemplateId: true, whatsappPain: true },
  });
  if (!prospects.length) return buildFunnel([], () => "");
  const convs = await prisma.assistantConversation.findMany({
    where: { agencyId, prospectId: { in: prospects.map((p) => p.id) } },
    select: { prospectId: true, lastInboundAt: true, counterpartBot: true, classification: true, leadId: true },
  });
  const leadIds = convs.map((c) => c.leadId).filter((id): id is string => Boolean(id));
  const leads = leadIds.length ? await prisma.lead.findMany({ where: { id: { in: leadIds } }, select: { id: true, status: true } }) : [];
  const converted = new Set(leads.filter((l) => l.status === "CONVERTIDO").map((l) => l.id));
  const byProspect = new Map<string, typeof convs>();
  for (const c of convs) byProspect.set(c.prospectId!, [...(byProspect.get(c.prospectId!) ?? []), c]);

  const outcomes = prospects.map((p) => {
    const cs = byProspect.get(p.id) ?? [];
    const human = cs.filter((c) => !c.counterpartBot);
    return {
      segment: p.segment,
      templateId: p.whatsappTemplateId,
      pain: p.whatsappPain,
      replied: human.some((c) => c.lastInboundAt) || p.status === "VIROU_LEAD",
      warm: human.some((c) => c.classification === "aquecido"),
      disqualified: human.some((c) => c.classification === "desqualificado"),
      client: cs.some((c) => c.leadId && converted.has(c.leadId)),
    };
  });
  return buildFunnel(outcomes, (id) => (id ? (templateNames.get(id) ?? "Modelo excluído") : "Sem registro"));
}
