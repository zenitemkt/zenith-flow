import { prisma } from "@zenite-mkt/db";

/** Mesmo prefixo do encerramento manual (/api/leads/:id/status): reabrir o lead devolve a oportunidade. */
export const LEAD_CLOSED_PREFIX = "Lead encerrado";

/**
 * A pessoa dispensou o atendimento: lead ENCERRADO e oportunidades abertas fechadas (somem das
 * pendências e do funil). Lead convertido, desqualificado ou já encerrado fica como está.
 */
export async function closeDeclinedLead(agencyId: string, leadId: string | null, reason: string): Promise<void> {
  if (!leadId) return;
  const lead = await prisma.lead.findFirst({ where: { id: leadId, agencyId }, select: { status: true } });
  if (!lead || lead.status === "CONVERTIDO") return;
  const lostReason = `${LEAD_CLOSED_PREFIX}: ${reason}`.slice(0, 500);
  await prisma.$transaction(async (tx) => {
    const open = await tx.opportunity.findMany({ where: { agencyId, leadId, status: "OPEN" }, select: { id: true } });
    for (const opportunity of open) {
      await tx.opportunity.update({ where: { id: opportunity.id }, data: { status: "LOST", lostReason } });
      await tx.opportunityStatusHistory.create({ data: { opportunityId: opportunity.id, toStatus: "LOST", reason: lostReason } });
    }
    if (lead.status === "ENCERRADO" || lead.status === "DESQUALIFICADO") return;
    await tx.lead.update({ where: { id: leadId }, data: { status: "ENCERRADO" } });
    await tx.leadStatusHistory.create({ data: { leadId, fromStatus: lead.status, toStatus: "ENCERRADO", reason: reason.slice(0, 500) } });
  });
}
