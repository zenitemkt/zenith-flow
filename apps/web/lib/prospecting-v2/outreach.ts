import { randomBytes } from "node:crypto";
import { prisma, type OutreachCampaign, type OutreachProspect } from "@zenite-mkt/db";
import { phoneVariants } from "@/lib/assistant/form-outreach";
import { loadAssistant } from "@/lib/assistant/agent";
import { notifyPartners } from "@/lib/assistant/notify";
import { isEmailConfigured, sendEmail } from "@/lib/email";
import { getAppBaseUrl } from "@/lib/meta-ads";
import { raiseSystemAlert, resolveSystemAlert } from "@/lib/system-alerts";
import { mergeProspectingConfig } from "@/lib/prospecting/config";
import { emailHtmlToText, textToEmailHtml, wrapProspectEmail } from "@/lib/prospecting/email-html";
import { checkCampaignSearches } from "./search";
import { v1AlreadyTouched } from "./rules";
import { diagnosisText } from "./enrich-rules";
import { linkOutreachConversation } from "./conversation";
import {
  DAILY_EMAIL_LIMIT,
  DAILY_START_HARD_CAP,
  DAILY_START_LIMIT,
  startRoom,
  cadenceFinished,
  dayKey,
  emailDue,
  manualStepDue,
  RETURN_HOOK,
  parseInstagram,
  renderText,
  textFor,
  type DueStep,
  type ManualStep,
  type TextContext,
} from "./cadence";

/**
 * Cadência da Prospecção V2 (com banco). WhatsApp e Direct são manuais (fila do dia, pelo celular): o
 * primeiro contato pela API exige modelo aprovado e opt-in, e o número é o mesmo da Milena. O e-mail do
 * D+3 sai sozinho (cron das 9h) ou pelo botão da fila. A V1 é só lida.
 */

const EMAIL_CHANNEL = "v2-email";
const ALERT_KEY = "prospecting:v2-email";
type Result<T = { ok: true }> = { error: string; status?: number } | T;

/** Dia de Brasília como meia-noite UTC (mesmo formato das colunas `@db.Date` do contador). */
const dayDate = (now: Date) => new Date(`${dayKey(now)}T00:00:00.000Z`);

export function textContext(p: OutreachProspect, campaign: OutreachCampaign, agency: string): TextContext {
  return { company: p.name, city: p.city, segment: campaign.segment, offer: campaign.offer, agency, personName: p.decisionMaker, hook: p.hook, diagnosis: diagnosisText(p.diagnosis) };
}

async function agencyName(agencyId: string): Promise<string> {
  return (await prisma.agency.findUnique({ where: { id: agencyId }, select: { name: true } }))?.name ?? "nossa agência";
}

async function audit(agencyId: string, actorUserId: string | null, action: string, resourceId: string, metadata?: Record<string, unknown>) {
  await prisma.auditLog.create({ data: { agencyId, actorUserId, actorType: actorUserId ? "user" : "system", action, resourceType: "outreach_prospect", resourceId, metadata: metadata as never } });
}

// ---------------------------------------------------------------- entrar na cadência

export async function startedToday(agencyId: string, now = new Date()): Promise<number> {
  const start = new Date(`${dayKey(now)}T03:00:00.000Z`); // 0h de Brasília
  return prisma.outreachProspect.count({ where: { agencyId, cadenceStartedAt: { gte: start } } });
}

/**
 * Coloca empresas na cadência (vão pra fila do WhatsApp de hoje). Até o planejado do dia entra direto;
 * acima dele só com `beyondPlanned` (o usuário confirmou), até o teto de segurança. Com
 * `preferDecisionMaker`, as N melhores começam por quem já tem decisor e completam com o resto.
 */
export async function startCadence(
  agencyId: string,
  input: { ids?: string[]; campaignId?: string; best?: number; beyondPlanned?: boolean; preferDecisionMaker?: boolean },
  actorUserId: string,
  now = new Date(),
): Promise<Result<{ started: number; withDecisionMaker: number; remaining: number }>> {
  const started = await startedToday(agencyId, now);
  const room = startRoom(started, Boolean(input.beyondPlanned));
  if (room <= 0) {
    return input.beyondPlanned || started >= DAILY_START_HARD_CAP
      ? { error: `Hoje já entraram ${started} empresas, o máximo do dia (${DAILY_START_HARD_CAP}). Amanhã tem mais.` }
      : { error: `Hoje já entraram ${started} de ${DAILY_START_LIMIT} empresas planejadas.`, status: 409 };
  }
  const ids = Array.isArray(input.ids) ? input.ids.filter((id) => typeof id === "string").slice(0, 100) : [];
  const best = Math.max(0, Math.min(Number(input.best) || 0, room));
  if (!ids.length && !best) return { error: "Escolha as empresas." };

  const where = { agencyId, stage: "novo", ...(ids.length ? { id: { in: ids } } : {}), ...(input.campaignId ? { campaignId: input.campaignId } : {}), campaign: { status: "active" } };
  const orderBy = [{ score: "desc" as const }, { createdAt: "asc" as const }];
  const take = ids.length ? Math.min(ids.length, room) : best;
  const select = { id: true, phone: true, decisionMaker: true };
  // Decisor primeiro (quem você preencheu ou o enriquecimento achou); se faltar, completa com os melhores sem decisor.
  const withDecisor = input.preferDecisionMaker && !ids.length ? await prisma.outreachProspect.findMany({ where: { ...where, decisionMaker: { not: null }, NOT: { decisionMaker: "" } }, orderBy, take, select }) : [];
  const rest =
    withDecisor.length < take
      ? await prisma.outreachProspect.findMany({ where: { ...where, ...(withDecisor.length ? { id: { notIn: withDecisor.map((c) => c.id) } } : {}) }, orderBy, take: take - withDecisor.length, select })
      : [];
  const candidates = [...withDecisor, ...rest];
  if (!candidates.length) return { error: ids.length ? "Nenhuma empresa disponível (já em cadência, descartada ou campanha pausada)." : "Nenhuma empresa nova na lista." };

  for (const c of candidates) {
    // Sem telefone o WhatsApp do D0 já nasce pulado; o Direct passa a ser o primeiro contato (no dia seguinte).
    const noPhone = !c.phone;
    await prisma.outreachProspect.update({
      where: { id: c.id },
      data: { stage: "em_cadencia", cadenceStartedAt: now, ...(noPhone ? { whatsappAt: now, whatsappSkipped: true } : {}) },
    });
  }
  await prisma.auditLog.create({ data: { agencyId, actorUserId, actorType: "user", action: "outreach.cadence.started", resourceType: "outreach_prospect", metadata: { count: candidates.length, ids: candidates.map((c) => c.id), beyondPlanned: started + candidates.length > DAILY_START_LIMIT, preferDecisionMaker: Boolean(input.preferDecisionMaker) } } });
  const withDecisionMaker = candidates.filter((c) => c.decisionMaker?.trim()).length;
  return { started: candidates.length, withDecisionMaker, remaining: startRoom(started + candidates.length, false) };
}

// ---------------------------------------------------------------- fila do dia

export interface QueueItem extends DueStep {
  id: string;
  name: string;
  city: string;
  campaign: string;
  phone: string | null;
  instagram: string | null;
  mapsUrl: string | null;
  text: string;
}

/** Para a cadência de quem a V1 abordou depois que a empresa entrou na V2 (evita contato duplo). */
async function stopIfV1Touched(agencyId: string, p: Pick<OutreachProspect, "id" | "placeId" | "phone" | "email">): Promise<boolean> {
  const keys = [...(p.placeId ? [`place:${p.placeId}`] : []), ...(p.phone ? phoneVariants(p.phone) : []), ...(p.email ? [p.email] : [])];
  if (!keys.length) return false;
  const contacts = await prisma.prospectContact.findMany({
    where: { agencyId, normalizedValue: { in: keys } },
    select: { prospect: { select: { status: true, optOut: true, whatsappSentAt: true, ownerWhatsappSentAt: true, emailStep: true, ownerEmailStep: true, emailExportedAt: true, ownerEmailExportedAt: true } } },
  });
  if (!contacts.some((c) => v1AlreadyTouched(c.prospect))) return false;
  await prisma.outreachProspect.update({ where: { id: p.id }, data: { stage: "descartado", endedAt: new Date() } });
  await audit(agencyId, null, "outreach.cadence.stopped_v1", p.id);
  return true;
}

export async function getDailyQueue(agencyId: string, now = new Date()): Promise<{ items: QueueItem[]; emailsDue: number; startedToday: number }> {
  const today = dayKey(now);
  const [rows, agency, started] = await Promise.all([
    prisma.outreachProspect.findMany({ where: { agencyId, stage: "em_cadencia" }, include: { campaign: true }, orderBy: [{ cadenceStartedAt: "asc" }], take: 500 }),
    agencyName(agencyId),
    startedToday(agencyId, now),
  ]);
  const items: QueueItem[] = [];
  let emailsDue = 0;
  for (const p of rows) {
    if (emailDue(p, today)) emailsDue++;
    const due = manualStepDue(p, dayKey(p.cadenceStartedAt ?? now), today);
    if (!due) continue;
    if (await stopIfV1Touched(agencyId, p)) continue;
    const key = due.step === "whatsapp" ? "whatsappBody" : due.step === "direct" ? "directBody" : "lastTouchBody";
    items.push({ ...due, id: p.id, name: p.name, city: p.city, campaign: p.campaign.name, phone: p.phone, instagram: p.instagram, mapsUrl: p.mapsUrl, text: renderText(textFor(p.campaign, key), textContext(p, p.campaign, agency)) });
  }
  const order: Record<ManualStep, number> = { whatsapp: 0, direct: 1, last_touch: 2 };
  items.sort((a, b) => Number(b.late) - Number(a.late) || order[a.step] - order[b.step] || a.dueDay.localeCompare(b.dueDay));
  return { items, emailsDue, startedToday: started };
}

/** Cadência terminada sem resposta: sai da fila. */
async function finishIfDone(p: OutreachProspect): Promise<void> {
  if (p.stage === "em_cadencia" && cadenceFinished(p)) await prisma.outreachProspect.update({ where: { id: p.id }, data: { stage: "sem_resposta", endedAt: new Date() } });
}

const STEP_FIELDS: Record<ManualStep, { at: "whatsappAt" | "directAt" | "lastTouchAt"; skipped: "whatsappSkipped" | "directSkipped" | "lastTouchSkipped" }> = {
  whatsapp: { at: "whatsappAt", skipped: "whatsappSkipped" },
  direct: { at: "directAt", skipped: "directSkipped" },
  last_touch: { at: "lastTouchAt", skipped: "lastTouchSkipped" },
};

/** "✓ Enviado" ou "Pular" numa etapa manual. Só vale para a etapa que está vencida agora (evita clique duplo/atrasado). */
export async function resolveStep(agencyId: string, prospectId: string, step: ManualStep, action: "sent" | "skip", actorUserId: string, now = new Date()): Promise<Result> {
  if (!STEP_FIELDS[step] || (action !== "sent" && action !== "skip")) return { error: "Ação inválida." };
  const p = await prisma.outreachProspect.findFirst({ where: { id: prospectId, agencyId }, include: { campaign: true } });
  if (!p) return { error: "Empresa não encontrada.", status: 404 };
  if (p.stage !== "em_cadencia") return { error: "Esta empresa não está mais na cadência (respondeu, saiu ou terminou)." };
  const due = manualStepDue(p, dayKey(p.cadenceStartedAt ?? now), dayKey(now));
  if (due?.step !== step) return { error: "Esta etapa já foi resolvida ou ainda não venceu." };
  const f = STEP_FIELDS[step];
  const updated = await prisma.outreachProspect.update({ where: { id: p.id }, data: { [f.at]: now, [f.skipped]: action === "skip" } });
  await audit(agencyId, actorUserId, `outreach.step.${action}`, p.id, { step });
  // WhatsApp enviado: a conversa fica com a Milena, que responde com o contexto da campanha.
  if (action === "sent" && step !== "direct") {
    const text = renderText(textFor(p.campaign, step === "whatsapp" ? "whatsappBody" : "lastTouchBody"), textContext(p, p.campaign, await agencyName(agencyId)));
    await linkOutreachConversation(p, step, text, now).catch((e) => console.error("outreach_link_conversation_failed", p.id, e));
  }
  await finishIfDone(updated);
  return { ok: true };
}

export async function setInstagram(agencyId: string, prospectId: string, value: unknown, actorUserId: string): Promise<Result> {
  const handle = value === null || value === "" ? null : parseInstagram(value);
  if (value && !handle) return { error: "Instagram inválido. Cole o @ ou o link do perfil." };
  const result = await prisma.outreachProspect.updateMany({ where: { id: prospectId, agencyId }, data: { instagram: handle } });
  if (!result.count) return { error: "Empresa não encontrada.", status: 404 };
  await audit(agencyId, actorUserId, "outreach.instagram.updated", prospectId, { set: Boolean(handle) });
  return { ok: true };
}

/** Respondeu (em qualquer canal) ou pediu pra sair: a cadência para. */
export async function markOutcome(agencyId: string, prospectId: string, outcome: "replied" | "opt_out", channel: string, actorUserId: string | null, now = new Date()): Promise<Result> {
  const p = await prisma.outreachProspect.findFirst({ where: { id: prospectId, agencyId }, select: { id: true, stage: true } });
  if (!p) return { error: "Empresa não encontrada.", status: 404 };
  if (!["em_cadencia", "sem_resposta", "respondeu"].includes(p.stage) && !(outcome === "opt_out" && p.stage === "novo")) return { error: "Esta empresa não está em contato." };
  if (outcome === "replied" && p.stage === "respondeu") return { ok: true };
  await prisma.outreachProspect.update({
    where: { id: p.id },
    data: outcome === "replied" ? { stage: "respondeu", repliedAt: now, replyChannel: channel, endedAt: now } : { stage: "saiu", endedAt: now },
  });
  await audit(agencyId, actorUserId, outcome === "replied" ? "outreach.replied" : "outreach.opt_out", p.id, { channel });
  return { ok: true };
}

// ---------------------------------------------------------------- e-mail do D+3

async function reserveEmail(agencyId: string, now: Date): Promise<boolean> {
  const day = dayDate(now);
  await prisma.prospectSendLog.upsert({ where: { agencyId_channel_day: { agencyId, channel: EMAIL_CHANNEL, day } }, create: { agencyId, channel: EMAIL_CHANNEL, day }, update: {} });
  const r = await prisma.prospectSendLog.updateMany({ where: { agencyId, channel: EMAIL_CHANNEL, day, count: { lt: DAILY_EMAIL_LIMIT } }, data: { count: { increment: 1 } } });
  return r.count === 1;
}

async function releaseEmail(agencyId: string, now: Date) {
  await prisma.prospectSendLog.updateMany({ where: { agencyId, channel: EMAIL_CHANNEL, day: dayDate(now), count: { gt: 0 } }, data: { count: { decrement: 1 } } });
}

export interface EmailRunResult {
  sent: number;
  failed: number;
  skipped: number;
  limitReached: boolean;
}

/** Manda os e-mails do D+3 que venceram. Sem e-mail cadastrado, a etapa é marcada como pulada. */
export async function sendDueEmails(agencyId: string, now = new Date()): Promise<EmailRunResult> {
  const today = dayKey(now);
  const rows = await prisma.outreachProspect.findMany({ where: { agencyId, stage: "em_cadencia", emailAt: null, whatsappAt: { not: null } }, include: { campaign: true }, take: 500 });
  const result: EmailRunResult = { sent: 0, failed: 0, skipped: 0, limitReached: false };

  // Sem e-mail: pula a etapa (não bloqueia o fim da cadência).
  for (const p of rows.filter((r) => !r.email)) {
    const updated = await prisma.outreachProspect.update({ where: { id: p.id }, data: { emailAt: now, emailSkipped: true } });
    await finishIfDone(updated);
    result.skipped++;
  }
  const due = rows.filter((r) => emailDue(r, today));
  if (!due.length) return result;
  if (!isEmailConfigured()) throw new Error("O envio de e-mail (Resend) não está configurado no sistema.");

  const [settings, agency] = await Promise.all([prisma.prospectingSettings.findUnique({ where: { agencyId }, select: { config: true } }), agencyName(agencyId)]);
  const { email: mail } = mergeProspectingConfig(settings?.config);
  const baseUrl = getAppBaseUrl();
  for (const p of due) {
    if (await stopIfV1Touched(agencyId, p)) continue;
    if (!(await reserveEmail(agencyId, now))) {
      result.limitReached = true;
      break;
    }
    const token = p.optOutToken ?? randomBytes(18).toString("base64url");
    const optOutUrl = `${baseUrl}/api/public/outreach-optout?t=${token}`;
    const ctx = textContext(p, p.campaign, agency);
    const subject = renderText(textFor(p.campaign, "emailSubject"), ctx).replace(/\s+/g, " ").slice(0, 200);
    const html = wrapProspectEmail(textToEmailHtml(renderText(textFor(p.campaign, "emailBody"), ctx)), optOutUrl, baseUrl);
    try {
      await sendEmail({
        to: p.email!,
        subject,
        html,
        text: emailHtmlToText(html),
        from: mail.fromEmail || undefined,
        replyTo: mail.replyTo || undefined,
        headers: { "List-Unsubscribe": `<${optOutUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      });
    } catch (error) {
      console.error("outreach_email_failed", p.id, error);
      await releaseEmail(agencyId, now);
      result.failed++;
      continue;
    }
    const updated = await prisma.outreachProspect.update({ where: { id: p.id }, data: { emailAt: now, emailSkipped: false, optOutToken: token } });
    await audit(agencyId, null, "outreach.email.sent", p.id);
    await finishIfDone(updated);
    result.sent++;
  }
  return result;
}

// ---------------------------------------------------------------- respostas e saída

const RESPONDING_STAGES = ["em_cadencia", "sem_resposta"];

async function notifyReply(agencyId: string, name: string, channel: string, milena = false) {
  const { config } = await loadAssistant(agencyId);
  const next = milena ? `A ${config.name} já está conversando e avisa quando marcar a reunião.` : "Veja em Conversas e continue o contato.";
  await notifyPartners(config, `Prospecção V2: ${name} respondeu pelo ${channel}. ${next}`).catch(() => false);
}

/**
 * Mensagem recebida no WhatsApp de um número em cadência: respondeu. Chamado pelo webhook da Milena;
 * `milena` = a conversa está com ela (ligada à V2, modo Milena e assistente ligada).
 */
export async function onOutreachWhatsappReply(agencyId: string, phone: string, opts: { milena?: boolean } = {}, now = new Date()): Promise<void> {
  const p = await prisma.outreachProspect.findFirst({ where: { agencyId, phone: { in: phoneVariants(phone) }, stage: { in: RESPONDING_STAGES } }, select: { id: true, name: true } });
  if (!p) return;
  await markOutcome(agencyId, p.id, "replied", "whatsapp", null, now);
  await notifyReply(agencyId, p.name, "WhatsApp", opts.milena);
}

const emailAddress = (raw: string) => (raw.match(/<([^>]+)>/)?.[1] ?? raw).trim().toLowerCase();

/**
 * Resposta por e-mail (webhook do Resend, depois da V1 não reconhecer o remetente). A V1 já encaminha o
 * e-mail pra caixa da equipe; aqui só para a cadência e avisa os sócios.
 */
export async function onOutreachEmailReply(event: { from: string; to: string[] }, now = new Date()): Promise<{ matched: boolean }> {
  const recipients = event.to.map(emailAddress);
  const owners = await prisma.prospectingSettings.findMany({ select: { agencyId: true, config: true } });
  const owner = owners.find((o) => {
    const replyTo = mergeProspectingConfig(o.config).email.replyTo.toLowerCase();
    return replyTo && recipients.includes(replyTo);
  });
  if (!owner) return { matched: false };
  const p = await prisma.outreachProspect.findFirst({ where: { agencyId: owner.agencyId, email: emailAddress(event.from), stage: { in: RESPONDING_STAGES } }, select: { id: true, name: true } });
  if (!p) return { matched: false };
  await markOutcome(owner.agencyId, p.id, "replied", "email", null, now);
  await notifyReply(owner.agencyId, p.name, "e-mail");
  return { matched: true };
}

/** Link "sair da lista" do e-mail da V2. */
export async function optOutByToken(token: string): Promise<boolean> {
  const p = await prisma.outreachProspect.findUnique({ where: { optOutToken: token }, select: { id: true, agencyId: true, stage: true } });
  if (!p) return false;
  if (p.stage !== "saiu") {
    await prisma.outreachProspect.update({ where: { id: p.id }, data: { stage: "saiu", endedAt: new Date() } });
    await audit(p.agencyId, null, "outreach.opt_out", p.id, { channel: "email_link" });
  }
  return true;
}

// ---------------------------------------------------------------- rotina diária (cron)

/** "Agora não" vencido: volta pra lista ("Na lista") com a cadência zerada e um gancho de retorno, pra revisão. */
export async function returnDueProspects(agencyId: string, now = new Date()): Promise<number> {
  const due = await prisma.outreachProspect.findMany({ where: { agencyId, stage: "agora_nao", returnAt: { lte: now } }, select: { id: true } });
  for (const p of due) {
    await prisma.outreachProspect.update({
      where: { id: p.id },
      data: {
        stage: "novo",
        returnAt: null,
        returnedAt: now,
        hook: RETURN_HOOK,
        cadenceStartedAt: null,
        whatsappAt: null,
        whatsappSkipped: false,
        directAt: null,
        directSkipped: false,
        emailAt: null,
        emailSkipped: false,
        lastTouchAt: null,
        lastTouchSkipped: false,
        repliedAt: null,
        replyChannel: null,
        endedAt: null,
      },
    });
    await audit(agencyId, null, "outreach.returned", p.id);
  }
  return due.length;
}

/** Cron das 9h (Brasília): importa buscas que terminaram e manda os e-mails do dia (só em dia útil). */
export async function runDailyOutreach(now = new Date()): Promise<Record<string, unknown>[]> {
  const agencies = await prisma.outreachCampaign.findMany({ distinct: ["agencyId"], select: { agencyId: true } });
  const weekday = new Date(now.getTime() - 3 * 3_600_000).getUTCDay();
  const businessDay = weekday >= 1 && weekday <= 5;
  const report: Record<string, unknown>[] = [];
  for (const { agencyId } of agencies) {
    const entry: Record<string, unknown> = { agencyId };
    entry.search = await checkCampaignSearches(agencyId).catch((e) => ({ error: String(e) }));
    entry.returned = await returnDueProspects(agencyId, now).catch((e) => ({ error: String(e) }));
    if (businessDay) {
      try {
        entry.email = await sendDueEmails(agencyId, now);
        await resolveSystemAlert(agencyId, ALERT_KEY);
      } catch (e) {
        const detail = e instanceof Error ? e.message : String(e);
        entry.email = { error: detail };
        await raiseSystemAlert({ agencyId, key: ALERT_KEY, category: "AUTOMATION", severity: "WARNING", title: "Prospecção V2: e-mails do dia não saíram", detail, href: "/prospeccao-v2?aba=fila" });
      }
    }
    report.push(entry);
  }
  return report;
}
