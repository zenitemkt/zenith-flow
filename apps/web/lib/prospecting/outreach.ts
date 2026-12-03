import { randomBytes } from "node:crypto";
import { prisma, type Prospect } from "@zenite-mkt/db";
import { brtDateString } from "@/lib/assistant/calendar";
import { isMobileBr, phoneVariants } from "@/lib/assistant/form-outreach";
import { isEmailConfigured, sendEmail } from "@/lib/email";
import { getAppBaseUrl } from "@/lib/meta-ads";
import { EMAIL_FOLLOW_UP_DAYS, WHATSAPP_FOLLOW_UP_DAYS, mergeProspectingConfig } from "./config";
import { emailHook, pickVariant, prospectPain, renderCopy, whatsappHook } from "./copy";
import { emailHtmlToText, renderEmailHtml, renderEmailSubject, wrapProspectEmail } from "./email-html";
import { signProspectMediaRead } from "./media-server";
import { convertProspectToLead } from "./search";
import { listTemplates, resolveTemplate } from "./template-store";
import { thirdMessageFor, type ProspectTemplateData } from "./templates";

type Channel = "whatsapp" | "email";
/** WhatsApp: número do Google Maps (recepção) ou do proprietário. */
export type WhatsappTarget = "maps" | "owner";
/** E-mail: o que veio do Google (empresa) ou o do proprietário. */
export type EmailTarget = "company" | "owner";

/** Dia de Brasília (meia-noite UTC da data), mesmo formato das colunas `@db.Date`. */
export const dayOf = (now: Date) => new Date(`${brtDateString(now)}T00:00:00.000Z`);
const ACTIVE: Prospect["status"][] = ["NOVO", "CONTATADO"];

/** Reserva um envio no limite do dia; false = limite atingido. Devolve a vaga com `releaseSend` se o envio falhar. */
export async function reserveSend(agencyId: string, channel: Channel, limit: number, now = new Date()): Promise<boolean> {
  const day = dayOf(now);
  await prisma.prospectSendLog.upsert({ where: { agencyId_channel_day: { agencyId, channel, day } }, create: { agencyId, channel, day }, update: {} });
  const result = await prisma.prospectSendLog.updateMany({ where: { agencyId, channel, day, count: { lt: limit } }, data: { count: { increment: 1 } } });
  return result.count === 1;
}

async function releaseSend(agencyId: string, channel: Channel, now = new Date()) {
  await prisma.prospectSendLog.updateMany({ where: { agencyId, channel, day: dayOf(now), count: { gt: 0 } }, data: { count: { decrement: 1 } } });
}

export async function sentToday(agencyId: string, now = new Date()): Promise<Record<Channel, number>> {
  const rows = await prisma.prospectSendLog.findMany({ where: { agencyId, day: dayOf(now) }, select: { channel: true, count: true } });
  return { whatsapp: rows.find((r) => r.channel === "whatsapp")?.count ?? 0, email: rows.find((r) => r.channel === "email")?.count ?? 0 };
}

async function loadSettings(agencyId: string) {
  const settings = await prisma.prospectingSettings.findUnique({ where: { agencyId } });
  return { config: mergeProspectingConfig(settings?.config), raw: settings?.config ?? null };
}

// ---------------------------------------------------------------- Rotina do dia

/** Ainda não recebeu nada por nenhum canal: pode entrar na rotina. */
const untouched = {
  status: "NOVO" as const,
  optOut: false,
  whatsappSentAt: null,
  ownerWhatsappSentAt: null,
  emailStep: 0,
  ownerEmailStep: 0,
  emailExportedAt: null,
  ownerEmailExportedAt: null,
};

/** Empresas da rotina de hoje (opcionalmente só de um nicho), maior nota primeiro. */
export async function getDailyRoutine(agencyId: string, now = new Date(), segment?: string | null) {
  return prisma.prospect.findMany({
    where: { agencyId, routineDay: dayOf(now), ...(segment ? { segment } : {}) },
    orderBy: [{ score: "desc" }, { createdAt: "asc" }],
  });
}

/**
 * Monta (ou completa) a rotina de hoje com as empresas de maior nota que ainda não receberam nada.
 * Quem entrou num dia anterior e não foi trabalhado volta a concorrer pela nota. `extra` puxa além do
 * tamanho da rotina (botão "Adicionar mais").
 */
export async function fillDailyRoutine(agencyId: string, now = new Date(), segment?: string | null, extra = 0): Promise<{ added: number }> {
  const { config } = await loadSettings(agencyId);
  const day = dayOf(now);
  const current = await prisma.prospect.count({ where: { agencyId, routineDay: day } });
  const want = Math.min(100, Math.max(0, config.routineSize - current) + Math.max(0, Math.min(50, extra)));
  if (!want) return { added: 0 };
  const candidates = await prisma.prospect.findMany({
    where: { agencyId, ...(segment ? { segment } : {}), ...untouched, OR: [{ routineDay: null }, { routineDay: { lt: day } }] },
    orderBy: [{ score: "desc" }, { createdAt: "asc" }],
    take: want,
    select: { id: true },
  });
  if (!candidates.length) return { added: 0 };
  const result = await prisma.prospect.updateMany({ where: { agencyId, id: { in: candidates.map((c) => c.id) } }, data: { routineDay: day } });
  return { added: result.count };
}

/** Tira uma empresa da rotina de hoje (ex.: não vai contatar agora). */
export async function removeFromRoutine(agencyId: string, prospectId: string): Promise<boolean> {
  const result = await prisma.prospect.updateMany({ where: { id: prospectId, agencyId }, data: { routineDay: null } });
  return result.count > 0;
}

// ---------------------------------------------------------------- WhatsApp (manual, pelo celular)

const waFields = (target: WhatsappTarget) =>
  target === "owner" ? ({ sent: "ownerWhatsappSentAt", followUp: "ownerWhatsappFollowUpAt" } as const) : ({ sent: "whatsappSentAt", followUp: "whatsappFollowUpAt" } as const);

/**
 * Nota "[sistema]" gravada no primeiro contato. A primeira mensagem é só a saudação; a apresentação
 * (mensagem 2) e o gancho (mensagem 3) saem pelo sistema, sem IA, na primeira resposta da pessoa.
 */
export const PROSPECTING_NOTE = (who: string) =>
  `[sistema] Conversa de prospecção ativa com ${who} e recebeu a primeira mensagem desta conversa, enviada pela equipe: só uma saudação, sem apresentação. Não pediu contato. Quando a pessoa responder, o sistema manda sozinho a sua apresentação e o gancho (aparecem no histórico como mensagens suas). A resposta seguinte é classificada pelo sistema: com interesse a equipe assume, sem interesse a conversa é encerrada. Se a conversa voltar pra você, não se apresente de novo e siga o roteiro de prospecção.`;

/**
 * Texto do WhatsApp já personalizado (o {nome} só vale pro proprietário). Com variações ("---"), cada
 * empresa recebe sempre a mesma: a tela e o "Já enviei" chegam no mesmo texto.
 */
export function whatsappTextFor(template: ProspectTemplateData, prospect: Prospect, target: WhatsappTarget, step: "first" | "followup"): string {
  const body = step === "followup" ? template.followUpBody || template.body : template.body;
  return renderCopy(pickVariant(body, prospect.id), prospect, whatsappHook(prospect), target === "owner" ? prospect.ownerName : null);
}

/** Follow-ups vencidos (3 dias sem resposta), de qualquer dia: cada destino tem o seu. */
export async function getWhatsappFollowUps(agencyId: string, now = new Date(), segment?: string | null) {
  const cutoff = new Date(now.getTime() - WHATSAPP_FOLLOW_UP_DAYS * 86_400_000);
  return prisma.prospect.findMany({
    where: {
      agencyId,
      ...(segment ? { segment } : {}),
      status: "CONTATADO",
      optOut: false,
      OR: [
        { whatsappFollowUpAt: null, whatsappSentAt: { lte: cutoff } },
        { ownerWhatsappFollowUpAt: null, ownerWhatsappSentAt: { lte: cutoff } },
      ],
    },
    orderBy: { lastContactedAt: "asc" },
    take: 200,
  });
}

/**
 * "Já enviei" (primeiro contato ou follow-up), mandado à mão pelo celular do número da Milena. No primeiro
 * contato a conversa abre em modo Milena, ligada ao prospect: se responder, vira Lead e a Milena segue.
 * O follow-up vai pro mesmo destino do primeiro contato.
 */
export async function markWhatsappSent(
  agencyId: string,
  prospectId: string,
  opts: { target: WhatsappTarget; step: "first" | "followup"; templateId?: string | null; text?: string | null },
  now = new Date(),
): Promise<void> {
  const prospect = await prisma.prospect.findFirst({ where: { id: prospectId, agencyId } });
  if (!prospect) throw new Error("Prospect não encontrado.");
  const owner = opts.target === "owner";
  const phone = owner ? prospect.ownerPhone : prospect.phone;
  if (!phone || !isMobileBr(phone)) throw new Error(owner ? "O telefone do proprietário não é celular." : "Esse telefone não é celular, não dá pra chamar no WhatsApp.");
  const f = waFields(opts.target);
  const conversation = () => prisma.assistantConversation.findFirst({ where: { agencyId, phone: { in: phoneVariants(phone) } } });

  if (opts.step === "followup") {
    if (!prospect[f.sent]) throw new Error("Faça o primeiro contato antes do follow-up.");
    if (prospect[f.followUp]) return;
    const conv = await conversation();
    if (conv && !conv.leadId) {
      // Renova a janela de "Já enviei": o eco do celular conta como fala da Milena, que segue se a empresa responder.
      await prisma.assistantConversation.update({ where: { id: conv.id }, data: { autoTakeoverAt: now, mode: "bot", replyDueAt: null } });
      await prisma.assistantMessage.updateMany({ where: { conversationId: conv.id, role: "partner" }, data: { role: "assistant" } });
    }
    await prisma.prospect.update({ where: { id: prospect.id }, data: { [f.followUp]: now, lastContactedAt: now } });
    return;
  }

  if (prospect[f.sent]) return;
  const { config, raw } = await loadSettings(agencyId);
  if (!(await reserveSend(agencyId, "whatsapp", config.dailyLimits.whatsapp, now))) {
    throw new Error(`Limite de ${config.dailyLimits.whatsapp} mensagens de WhatsApp por dia atingido. Continue amanhã pra proteger o número.`);
  }
  const template = await resolveTemplate(agencyId, "whatsapp", opts.templateId, config, raw);
  const ownerName = prospect.ownerName?.trim() || null;
  const profileName = owner && ownerName ? `${ownerName} (${prospect.name})` : prospect.name;

  const existing = await conversation();
  // Mensagens 2 e 3 já renderizadas: saem sozinhas (sem IA) na primeira resposta da pessoa. A 3 é a da dor
  // da empresa (dono) ou a que pede o contato de quem decide (recepção).
  const pain = owner ? prospectPain(prospect) : "reception";
  const render = (text: string) => renderCopy(text, prospect, whatsappHook(prospect), owner ? ownerName : null);
  const prospectScript = [template.secondBody, thirdMessageFor(template, pain)].map((t) => (t.trim() ? render(t) : "")).filter(Boolean);
  const linking = { prospectId: prospect.id, profileName, prospectScript, prospectStage: prospectScript.length ? "script" : null, prospectScriptDueAt: null, classification: null, warmAt: null, warmNudgedAt: null, mode: "bot", autoTakeoverAt: now, replyDueAt: null, failures: 0, followUpStage: 0, followUpOptOut: false };
  const conv = existing
    ? await prisma.assistantConversation.update({ where: { id: existing.id }, data: linking })
    : await prisma.assistantConversation.create({ data: { agencyId, phone, ...linking } });

  // Se a mensagem já saiu do celular antes do clique, ela chegou como "equipe": passa a contar como da Milena.
  await prisma.assistantMessage.updateMany({ where: { conversationId: conv.id, role: "partner" }, data: { role: "assistant" } });
  const outbound = await prisma.assistantMessage.count({ where: { conversationId: conv.id, role: "assistant" } });
  const who = owner
    ? `${ownerName ? `${ownerName}, ` : "o(a) "}proprietário(a) da ${prospect.name} (${prospect.segment} em ${prospect.city}). O contato veio do cadastro público do CNPJ, a pessoa`
    : `a ${prospect.name} (${prospect.segment} em ${prospect.city}), pelo número do Google Maps (normalmente a recepção). A empresa foi encontrada no Google Maps`;
  await prisma.assistantMessage.create({
    data: {
      conversationId: conv.id,
      role: "user",
      createdAt: new Date(now.getTime() - 1),
      content: PROSPECTING_NOTE(who),
    },
  });
  // Ainda não chegou o eco do celular: registra o texto preparado (o eco depois só ganha o id da Meta).
  if (outbound === 0) {
    await prisma.assistantMessage.create({ data: { conversationId: conv.id, role: "assistant", createdAt: now, content: opts.text?.trim().slice(0, 4000) || whatsappTextFor(template, prospect, opts.target, "first") } });
  }
  await prisma.prospect.update({ where: { id: prospect.id }, data: { [f.sent]: now, lastContactedAt: now, status: "CONTATADO", whatsappTemplateId: template.id, whatsappPain: pain } });
}

// ---------------------------------------------------------------- E-mail (só pelos botões)

const emailFields = (target: EmailTarget) =>
  target === "owner"
    ? ({ address: "ownerEmail", step: "ownerEmailStep", next: "ownerNextEmailAt", template: "ownerEmailTemplateId", exported: "ownerEmailExportedAt" } as const)
    : ({ address: "email", step: "emailStep", next: "nextEmailAt", template: "emailTemplateId", exported: "emailExportedAt" } as const);

type EmailTrackFields = Pick<
  Prospect,
  "optOut" | "status" | "email" | "emailStep" | "nextEmailAt" | "emailExportedAt" | "ownerEmail" | "ownerEmailStep" | "ownerNextEmailAt" | "ownerEmailExportedAt"
>;

/** E-mail da empresa igual ao do proprietário: vai só pelo proprietário, pra não chegar duas vezes. */
const sameAsOwner = (p: EmailTrackFields) => Boolean(p.email && p.ownerEmail && p.email.toLowerCase() === p.ownerEmail.toLowerCase());

/** Primeiro e-mail pendente desse destino (ainda sem e-mail nem exportação). */
export function firstEmailDue(p: EmailTrackFields, target: EmailTarget): boolean {
  const f = emailFields(target);
  if (p.optOut || !ACTIVE.includes(p.status) || !p[f.address] || p[f.step] !== 0 || p[f.exported]) return false;
  return target === "owner" || !sameAsOwner(p);
}

/** Lembrete de 3 dias vencido nesse destino. */
export function reminderDue(p: EmailTrackFields, target: EmailTarget, now = new Date()): boolean {
  const f = emailFields(target);
  const next = p[f.next];
  return !p.optOut && ACTIVE.includes(p.status) && Boolean(p[f.address]) && p[f.step] === 1 && next !== null && next <= now;
}

async function remindersPending(agencyId: string, targets: EmailTarget[], now: Date, segment?: string | null) {
  const or = targets.map((t) => (t === "owner" ? { ownerEmailStep: 1, ownerNextEmailAt: { lte: now } } : { emailStep: 1, nextEmailAt: { lte: now } }));
  if (!or.length) return [];
  return prisma.prospect.findMany({ where: { agencyId, ...(segment ? { segment } : {}), optOut: false, status: { in: ACTIVE }, OR: or }, orderBy: { score: "desc" }, take: 500 });
}

/** Lembretes vencidos por destino (pra mostrar no botão). */
export async function countEmailReminders(agencyId: string, now = new Date(), segment?: string | null): Promise<Record<EmailTarget, number>> {
  const rows = await remindersPending(agencyId, ["company", "owner"], now, segment);
  return { company: rows.filter((p) => reminderDue(p, "company", now)).length, owner: rows.filter((p) => reminderDue(p, "owner", now)).length };
}

interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
  attachments: { filename: string; path: string; contentType: string }[];
}

type CopyFields = Pick<Prospect, "name" | "segment" | "city" | "website" | "rating" | "reviewCount">;

async function renderProspectEmail(template: ProspectTemplateData, prospect: CopyFields, ownerName: string | null, step: "first" | "reminder", optOutUrl: string): Promise<RenderedEmail> {
  const hook = emailHook(prospect);
  const reminder = step === "reminder" && Boolean(template.followUpBody);
  const subjectTemplate = reminder ? template.followUpSubject || `Re: ${template.subject}` : template.subject;
  const body = renderEmailHtml(reminder ? template.followUpBody : template.body, prospect, hook, ownerName);
  // Anexos só no primeiro e-mail; o lembrete é curto.
  const attachments =
    step === "first" ? await Promise.all(template.attachments.map(async (a) => ({ filename: a.fileName, path: await signProspectMediaRead(a.key), contentType: a.contentType }))) : [];
  return {
    subject: renderEmailSubject(subjectTemplate, prospect, hook, ownerName),
    html: wrapProspectEmail(body, optOutUrl, getAppBaseUrl()),
    text: `${emailHtmlToText(body)}\n\nNão quer mais receber? Sair da lista: ${optOutUrl}`,
    attachments,
  };
}

export interface EmailSendResult {
  sent: number;
  failed: number;
  limitReached: boolean;
}

/**
 * Botões da aba E-mail: primeiro e-mail pras empresas da rotina de hoje + lembretes vencidos (de qualquer
 * dia), nos destinos escolhidos. Lembretes primeiro; depois, maior nota. Cada envio conta no limite diário.
 */
export async function sendProspectEmails(
  agencyId: string,
  opts: { targets: EmailTarget[]; templateIds: Partial<Record<EmailTarget, string>>; segment?: string | null },
  now = new Date(),
): Promise<EmailSendResult> {
  if (!isEmailConfigured()) throw new Error("O envio de e-mail (Resend) não está configurado no sistema.");
  const targets = [...new Set(opts.targets)].filter((t): t is EmailTarget => t === "company" || t === "owner");
  if (!targets.length) throw new Error("Escolha pra quem enviar.");
  const { config, raw } = await loadSettings(agencyId);
  const saved = await listTemplates(agencyId, "email", config, raw);
  const fallback = saved[saved.length - 1]!;
  const templateFor = (id: string | null | undefined) => saved.find((t) => t.id === id) ?? fallback;

  const [routine, reminders] = await Promise.all([getDailyRoutine(agencyId, now, opts.segment), remindersPending(agencyId, targets, now, opts.segment)]);
  const jobs: { prospect: Prospect; target: EmailTarget; step: "first" | "reminder" }[] = [];
  for (const p of reminders) for (const t of targets) if (reminderDue(p, t, now)) jobs.push({ prospect: p, target: t, step: "reminder" });
  for (const p of routine) for (const t of targets) if (firstEmailDue(p, t)) jobs.push({ prospect: p, target: t, step: "first" });

  const result: EmailSendResult = { sent: 0, failed: 0, limitReached: false };
  const tokens = new Map<string, string>();
  for (const job of jobs) {
    if (!(await reserveSend(agencyId, "email", config.dailyLimits.email, now))) {
      result.limitReached = true;
      break;
    }
    const { prospect, target, step } = job;
    const f = emailFields(target);
    const template = templateFor(step === "reminder" ? prospect[f.template] : opts.templateIds[target]);
    const token = tokens.get(prospect.id) ?? prospect.optOutToken ?? randomBytes(18).toString("base64url");
    tokens.set(prospect.id, token);
    const optOutUrl = `${getAppBaseUrl()}/api/public/prospect-optout?t=${token}`;
    try {
      const email = await renderProspectEmail(template, prospect, target === "owner" ? prospect.ownerName : null, step, optOutUrl);
      await sendEmail({
        to: prospect[f.address]!,
        subject: email.subject,
        html: email.html,
        text: email.text,
        from: config.email.fromEmail || undefined,
        replyTo: config.email.replyTo || undefined,
        headers: { "List-Unsubscribe": `<${optOutUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
        attachments: email.attachments,
      });
    } catch (error) {
      console.error("prospect_email_failed", prospect.id, target, error);
      await releaseSend(agencyId, "email", now);
      result.failed++;
      continue;
    }
    const nextStep = step === "first" ? 1 : 2;
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        [f.step]: nextStep,
        [f.next]: nextStep === 1 ? new Date(now.getTime() + EMAIL_FOLLOW_UP_DAYS * 86_400_000) : null,
        ...(step === "first" ? { [f.template]: template.id } : {}),
        lastContactedAt: now,
        status: "CONTATADO",
        optOutToken: token,
      },
    });
    result.sent++;
  }
  return result;
}

/**
 * Lista de e-mails da rotina de hoje pra colar no CCO de um e-mail escrito fora do sistema. Quem sai na
 * lista fica marcado como contatado por e-mail nesse destino (o sistema não manda a sequência pra ele).
 */
export async function exportProspectEmails(
  agencyId: string,
  targets: EmailTarget[],
  segment: string | null,
  actorUserId: string,
  now = new Date(),
): Promise<{ emails: string[]; companies: number }> {
  const routine = await getDailyRoutine(agencyId, now, segment);
  const emails = new Set<string>();
  let companies = 0;
  for (const p of routine) {
    const picked = targets.filter((t) => firstEmailDue(p, t));
    if (!picked.length) continue;
    companies++;
    const data: Record<string, unknown> = { lastContactedAt: now, status: "CONTATADO" };
    for (const t of picked) {
      const f = emailFields(t);
      emails.add(p[f.address]!.toLowerCase());
      data[f.exported] = now;
    }
    await prisma.prospect.update({ where: { id: p.id }, data });
  }
  if (companies) {
    await prisma.auditLog.create({
      data: { agencyId, actorUserId, actorType: "user", action: "prospect.emails.exported", resourceType: "prospect", metadata: { targets, segment, companies, emails: emails.size } },
    });
  }
  return { emails: [...emails], companies };
}

const SAMPLE: CopyFields = { name: "Escolinha Exemplo", segment: "escola infantil", city: "Americana, SP", website: null, rating: 4.3, reviewCount: 28 };

/** E-mail de teste: só pro endereço digitado, com dados de exemplo (ou da 1ª empresa da rotina). Não conta no limite nem mexe em ninguém. */
export async function sendProspectTestEmail(
  agencyId: string,
  opts: { to: string; templateId?: string | null; template?: ProspectTemplateData | null; target: EmailTarget; step?: "first" | "reminder" },
  now = new Date(),
): Promise<{ subject: string }> {
  if (!isEmailConfigured()) throw new Error("O envio de e-mail (Resend) não está configurado no sistema.");
  const { config, raw } = await loadSettings(agencyId);
  const template = opts.template ?? (await resolveTemplate(agencyId, "email", opts.templateId, config, raw));
  const [first] = await getDailyRoutine(agencyId, now);
  const ownerName = opts.target === "owner" ? (first?.ownerName ?? "Carlos Silva") : null;
  const email = await renderProspectEmail(template, first ?? SAMPLE, ownerName, opts.step ?? "first", `${getAppBaseUrl()}/api/public/prospect-optout?t=teste`);
  const subject = `[Teste] ${email.subject}`;
  await sendEmail({
    to: opts.to,
    subject,
    html: email.html,
    text: email.text,
    from: config.email.fromEmail || undefined,
    replyTo: config.email.replyTo || undefined,
    attachments: email.attachments,
  });
  return { subject };
}

/** Opt-out pelo link do e-mail ou quando a pessoa pede pra parar no WhatsApp. */
export async function optOutProspect(where: { optOutToken: string } | { id: string }): Promise<boolean> {
  const result = await prisma.prospect.updateMany({ where, data: { optOut: true, nextEmailAt: null, ownerNextEmailAt: null } });
  return result.count > 0;
}

/** A empresa respondeu o WhatsApp da prospecção: engajou, entra no Comercial como Lead. Devolve o lead (ou null se já era). */
export async function onProspectReply(agencyId: string, conv: { id: string; prospectId: string | null; leadId: string | null }): Promise<string | null> {
  if (!conv.prospectId || conv.leadId) return null;
  const leadId = await convertProspectToLead(agencyId, conv.prospectId, null);
  await prisma.assistantConversation.update({ where: { id: conv.id }, data: { leadId } });
  return leadId;
}

/**
 * Pediu pra parar (stop_follow_up da Milena) numa conversa de prospecção: sai da lista de vez e, se a
 * resposta já tinha virado lead, o lead é desqualificado — pedir pra parar não é engajamento.
 */
export async function onProspectStop(agencyId: string, conv: { prospectId: string | null; leadId: string | null }, reason = "Prospecção: pediu pra não receber mais mensagens."): Promise<void> {
  if (!conv.prospectId) return;
  await prisma.prospect.updateMany({ where: { id: conv.prospectId, agencyId }, data: { optOut: true, nextEmailAt: null, ownerNextEmailAt: null, status: "DESQUALIFICADO" } });
  if (!conv.leadId) return;
  const lead = await prisma.lead.findFirst({ where: { id: conv.leadId, agencyId }, select: { status: true } });
  if (!lead || lead.status === "DESQUALIFICADO" || lead.status === "CONVERTIDO") return;
  await prisma.$transaction([
    prisma.lead.update({ where: { id: conv.leadId }, data: { status: "DESQUALIFICADO" } }),
    prisma.leadStatusHistory.create({ data: { leadId: conv.leadId, fromStatus: lead.status, toStatus: "DESQUALIFICADO", reason } }),
  ]);
}

/**
 * Roteiro da prospecção: resposta negativa (à saudação ou à pergunta da mensagem 3). Desqualifica
 * prospect e lead, tira de qualquer retomada e pausa a Milena, sem mandar mais nada.
 */
export async function disqualifyProspectConversation(conv: { id: string; agencyId: string; prospectId: string | null; leadId: string | null }, reply: string): Promise<void> {
  await prisma.assistantConversation.update({ where: { id: conv.id }, data: { classification: "desqualificado", mode: "human", followUpOptOut: true, prospectStage: null, prospectScript: [], replyDueAt: null } });
  await onProspectStop(conv.agencyId, conv, `Prospecção: respondeu sem interesse ("${reply.slice(0, 120)}").`);
}

/**
 * Roteiro da prospecção: a pessoa recusou com um motivo e a Milena mandou o contorno (`since` = quando
 * ele começou a sair). A conversa espera a próxima resposta na etapa "objection", sem retomada
 * automática; o prospect sai das sequências e o lead fica ENCERRADO (pode ser reaberto). Se ela
 * responder com interesse, `reopenProspectLead` + lead aquecido.
 */
export async function markProspectObjection(conv: { id: string; agencyId: string; prospectId: string | null; leadId: string | null }, reply: string, since: Date): Promise<void> {
  await prisma.assistantConversation.update({ where: { id: conv.id }, data: { classification: "objecao", followUpOptOut: false, prospectStage: "objection", prospectScript: [], prospectScriptDueAt: since, replyDueAt: null, failures: 0 } });
  if (conv.prospectId) await prisma.prospect.updateMany({ where: { id: conv.prospectId, agencyId: conv.agencyId }, data: { optOut: true, nextEmailAt: null, ownerNextEmailAt: null } });
  if (!conv.leadId) return;
  const lead = await prisma.lead.findFirst({ where: { id: conv.leadId, agencyId: conv.agencyId }, select: { status: true } });
  if (!lead || lead.status === "ENCERRADO" || lead.status === "DESQUALIFICADO" || lead.status === "CONVERTIDO") return;
  await prisma.$transaction([
    prisma.lead.update({ where: { id: conv.leadId }, data: { status: "ENCERRADO" } }),
    prisma.leadStatusHistory.create({ data: { leadId: conv.leadId, fromStatus: lead.status, toStatus: "ENCERRADO", reason: `Prospecção: objeção ("${reply.slice(0, 120)}"). A Milena respondeu e deixou a porta aberta.` } }),
  ]);
}

/** Depois do contorno, a pessoa voltou com interesse: o lead ENCERRADO volta pro status de antes. */
export async function reopenProspectLead(conv: { agencyId: string; leadId: string | null }, reply: string): Promise<void> {
  if (!conv.leadId) return;
  const lead = await prisma.lead.findFirst({ where: { id: conv.leadId, agencyId: conv.agencyId }, select: { status: true } });
  if (lead?.status !== "ENCERRADO") return;
  const closed = await prisma.leadStatusHistory.findFirst({ where: { leadId: conv.leadId, toStatus: "ENCERRADO" }, orderBy: { createdAt: "desc" }, select: { fromStatus: true } });
  const back = closed?.fromStatus && closed.fromStatus !== "ENCERRADO" ? closed.fromStatus : "NOVO";
  await prisma.$transaction([
    prisma.lead.update({ where: { id: conv.leadId }, data: { status: back } }),
    prisma.leadStatusHistory.create({ data: { leadId: conv.leadId, fromStatus: "ENCERRADO", toStatus: back, reason: `Prospecção: voltou com interesse depois do contorno ("${reply.slice(0, 120)}").` } }),
  ]);
}

/**
 * Roteiro da prospecção: respondeu com interesse à pergunta da mensagem 3. Lead aquecido: a Milena
 * pausa e a conversa ganha a tag "Lead aquecido" em Conversas (o prospect já virou lead ao responder).
 * O aviso aos sócios (WhatsApp + sino) fica com quem chama, que tem a configuração da Milena.
 */
export async function markProspectWarm(conv: { id: string }): Promise<void> {
  await prisma.assistantConversation.update({ where: { id: conv.id }, data: { classification: "aquecido", mode: "human", prospectStage: null, prospectScript: [], replyDueAt: null, warmAt: new Date(), warmNudgedAt: null } });
}

/**
 * A Milena identificou que quem respondeu é um robô de atendimento de outra empresa (menu automático),
 * não uma pessoa — mesmo tratamento de onProspectStop: sai da lista de prospecção e, se já tinha virado
 * lead (a primeira resposta do robô já conta como "engajou" no webhook), desqualifica também.
 */
export async function onProspectBotDetected(agencyId: string, conv: { prospectId: string | null; leadId: string | null }): Promise<void> {
  if (!conv.prospectId) return;
  await prisma.prospect.updateMany({ where: { id: conv.prospectId, agencyId }, data: { optOut: true, nextEmailAt: null, ownerNextEmailAt: null, status: "DESQUALIFICADO" } });
  if (!conv.leadId) return;
  const lead = await prisma.lead.findFirst({ where: { id: conv.leadId, agencyId }, select: { status: true } });
  if (!lead || lead.status === "DESQUALIFICADO" || lead.status === "CONVERTIDO") return;
  await prisma.$transaction([
    prisma.lead.update({ where: { id: conv.leadId }, data: { status: "DESQUALIFICADO" } }),
    prisma.leadStatusHistory.create({ data: { leadId: conv.leadId, fromStatus: lead.status, toStatus: "DESQUALIFICADO", reason: "Prospecção: quem responde é um robô de atendimento, não uma pessoa." } }),
  ]);
}
