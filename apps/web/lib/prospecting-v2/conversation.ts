/**
 * Prospecção V2 × Milena (fatia 4): liga a conversa do WhatsApp à empresa da V2, dá o contexto da campanha
 * pra Milena, cria o lead quando a empresa responde e trata "agora não" e "pediu pra sair".
 * Não importa `lib/assistant/agent` (o agente importa daqui).
 */
import { prisma, type OutreachProspect } from "@zenite-mkt/db";
import { phoneVariants } from "@/lib/assistant/form-outreach";
import { upsertLeadSubmission } from "@/lib/lead-contact";
import { diagnosisText } from "./enrich-rules";
import { STEP_LABEL, outreachBrief, returnDays, type ManualStep } from "./cadence";

export const OUTREACH_LEAD_SOURCE = "Prospecção V2";

async function audit(agencyId: string, actorUserId: string | null, action: string, resourceId: string, metadata?: Record<string, unknown>) {
  await prisma.auditLog.create({ data: { agencyId, actorUserId, actorType: actorUserId ? "user" : "system", action, resourceType: "outreach_prospect", resourceId, metadata: metadata as never } });
}

const OUTREACH_NOTE = (company: string, step: ManualStep) =>
  `[sistema] Prospecção V2: mandamos pelo celular da equipe a mensagem de ${STEP_LABEL[step]} para a ${company} (a mensagem aparece logo depois desta nota, como sua). A pessoa não pediu contato. Se ela responder, siga as instruções de "Conversa da Prospecção V2" sem se apresentar de novo.`;

/**
 * "✓ Enviado" no WhatsApp (D0 ou D7) da Fila do dia: a conversa fica ligada à empresa e em modo Milena
 * (o eco do celular conta como fala dela, como no "Já enviei" da V1). Conversa de outra origem (V1 ou lead)
 * não é tocada.
 */
export async function linkOutreachConversation(p: OutreachProspect & { campaign: { name: string } }, step: ManualStep, text: string, now = new Date()): Promise<void> {
  if (!p.phone || step === "direct") return;
  const existing = await prisma.assistantConversation.findFirst({ where: { agencyId: p.agencyId, phone: { in: phoneVariants(p.phone) } } });
  if (existing && (existing.prospectId || (existing.leadId && existing.outreachProspectId !== p.id))) return;
  const profileName = p.decisionMaker ? `${p.decisionMaker} (${p.name})` : p.name;
  const linking = { outreachProspectId: p.id, profileName: existing?.profileName ?? profileName, mode: "bot", autoTakeoverAt: now, replyDueAt: null, failures: 0, followUpStage: 0 };
  const conv = existing
    ? await prisma.assistantConversation.update({ where: { id: existing.id }, data: linking })
    : await prisma.assistantConversation.create({ data: { agencyId: p.agencyId, phone: p.phone, ...linking } });

  // Eco do celular que chegou antes do clique: passa a contar como fala da Milena.
  await prisma.assistantMessage.updateMany({ where: { conversationId: conv.id, role: "partner", createdAt: { gte: new Date(now.getTime() - 30 * 60_000) } }, data: { role: "assistant" } });
  await prisma.assistantMessage.create({ data: { conversationId: conv.id, role: "user", createdAt: new Date(now.getTime() - 1), content: OUTREACH_NOTE(p.name, step) } });
  const recentOutbound = await prisma.assistantMessage.count({ where: { conversationId: conv.id, role: "assistant", createdAt: { gte: new Date(now.getTime() - 30 * 60_000) } } });
  // O eco ainda não chegou: registra o texto preparado (o eco depois só ganha o id da Meta).
  if (recentOutbound === 0 && text.trim()) await prisma.assistantMessage.create({ data: { conversationId: conv.id, role: "assistant", createdAt: now, content: text.trim().slice(0, 4000) } });
}

/** Contexto da V2 para o prompt da Milena (null se a conversa não é da V2). */
export async function outreachContext(outreachProspectId: string | null, agencyId: string, phone: string): Promise<string | null> {
  if (!outreachProspectId) return null;
  const p = await prisma.outreachProspect.findFirst({ where: { id: outreachProspectId, agencyId }, include: { campaign: true } });
  if (!p) return null;
  const sentSteps = [p.whatsappAt && !p.whatsappSkipped && "WhatsApp", p.directAt && !p.directSkipped && "Direct no Instagram", p.emailAt && !p.emailSkipped && "e-mail", p.lastTouchAt && !p.lastTouchSkipped && "último toque no WhatsApp"].filter(Boolean) as string[];
  const isCompanyPhone = Boolean(p.phone && phoneVariants(p.phone).includes(phone));
  return outreachBrief({
    company: p.name,
    city: p.city,
    segment: p.campaign.segment,
    campaign: p.campaign.name,
    offer: p.campaign.offer,
    decisionMaker: p.decisionMaker,
    decisionMakerRole: p.decisionMakerRole,
    talkingTo: isCompanyPhone ? "o número da empresa no Google (pode ser a recepção ou o próprio dono)" : "um número que não é o da empresa",
    diagnosis: diagnosisText(p.diagnosis),
    hook: p.hook,
    sentSteps,
  });
}

/** A empresa respondeu no WhatsApp: vira lead no Comercial (uma vez) e a conversa fica ligada a ele. */
export async function ensureOutreachLead(conv: { id: string; agencyId: string; outreachProspectId: string | null; leadId: string | null }): Promise<string | null> {
  if (!conv.outreachProspectId || conv.leadId) return conv.leadId;
  const p = await prisma.outreachProspect.findFirst({ where: { id: conv.outreachProspectId, agencyId: conv.agencyId }, include: { campaign: true } });
  if (!p) return null;
  if (p.leadId) {
    await prisma.assistantConversation.update({ where: { id: conv.id }, data: { leadId: p.leadId } });
    return p.leadId;
  }
  const diagnosis = diagnosisText(p.diagnosis);
  const { lead } = await prisma.$transaction((tx) =>
    upsertLeadSubmission(tx, {
      agencyId: p.agencyId,
      name: p.decisionMaker?.trim() || p.name,
      company: p.name,
      phone: p.phone,
      email: p.email,
      city: p.city,
      interest: p.campaign.segment,
      source: OUTREACH_LEAD_SOURCE,
      summary: [`Prospecção V2, campanha "${p.campaign.name}": ${p.campaign.offer}`, p.decisionMaker && `Decisor: ${p.decisionMaker}${p.decisionMakerRole ? ` (${p.decisionMakerRole})` : ""}`, diagnosis && `Diagnóstico:\n${diagnosis}`].filter(Boolean).join("\n"),
      actorUserId: null,
    }),
  );
  await prisma.$transaction([
    prisma.outreachProspect.update({ where: { id: p.id }, data: { leadId: lead.id } }),
    prisma.assistantConversation.update({ where: { id: conv.id }, data: { leadId: lead.id } }),
  ]);
  await audit(p.agencyId, null, "outreach.lead_created", p.id, { leadId: lead.id });
  return lead.id;
}

type Result = { error: string; status?: number } | { ok: true; returnAt: Date };

/** "Agora não": sai da cadência e volta pra lista daqui a 60–90 dias. Sem retomada automática da Milena até lá. */
export async function markNotNow(agencyId: string, prospectId: string, days: unknown, actorUserId: string | null, now = new Date()): Promise<Result> {
  const p = await prisma.outreachProspect.findFirst({ where: { id: prospectId, agencyId }, select: { id: true, stage: true } });
  if (!p) return { error: "Empresa não encontrada.", status: 404 };
  if (!["em_cadencia", "sem_resposta", "respondeu", "agora_nao"].includes(p.stage)) return { error: "Esta empresa não está em contato." };
  const returnAt = new Date(now.getTime() + returnDays(days) * 86_400_000);
  await prisma.outreachProspect.update({ where: { id: p.id }, data: { stage: "agora_nao", returnAt, endedAt: now } });
  await prisma.assistantConversation.updateMany({ where: { agencyId, outreachProspectId: p.id }, data: { followUpOptOut: true } });
  await audit(agencyId, actorUserId, "outreach.not_now", p.id, { returnAt: returnAt.toISOString() });
  return { ok: true, returnAt };
}

/** Pediu pra parar na conversa (stop_follow_up da Milena): sai da V2 de vez. */
export async function optOutFromConversation(agencyId: string, outreachProspectId: string | null): Promise<void> {
  if (!outreachProspectId) return;
  const updated = await prisma.outreachProspect.updateMany({ where: { id: outreachProspectId, agencyId, stage: { not: "saiu" } }, data: { stage: "saiu", endedAt: new Date(), returnAt: null } });
  if (updated.count) await audit(agencyId, null, "outreach.opt_out", outreachProspectId, { channel: "whatsapp_conversation" });
}
