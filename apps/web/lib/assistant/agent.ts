import { prisma } from "@zenite-mkt/db";
import { upsertLeadSubmission } from "@/lib/lead-contact";
import { closeDeclinedLead } from "@/lib/lead-close";
import { mergeAssistantConfig, type AssistantConfig } from "./config";
import { buildSystemPrompt } from "./prompt";
import { splitBubbles } from "./style";
import { downloadMedia, sendText, transcribeAudio } from "./whatsapp";
import { askPartnersApproval, notifyPartners } from "./notify";
import { brtDateString, cancelMeeting, createMeeting, findFreeSlots, formatSlot } from "./calendar";
import { raiseSystemAlert } from "@/lib/system-alerts";
import { disqualifyProspectConversation, markProspectObjection, markProspectWarm, onProspectBotDetected, onProspectStop, reopenProspectLead } from "@/lib/prospecting/outreach";
import { prospectBrief } from "@/lib/prospecting/brief";
import { ensureOutreachLead, markNotNow, optOutFromConversation, outreachContext } from "@/lib/prospecting-v2/conversation";
import { PROSPECT_GOODBYE, PROSPECT_OBJECTION_CLOSE, PROSPECT_OBJECTION_REPLIES, PROSPECT_WRONG_NUMBER, detectNameCorrection, firstName as copyFirstName, renderProspectReply, swapName } from "@/lib/prospecting/copy";
import { SCRIPT_GAP_MS, classifyReply, refusesContact, scriptSendAt, wantsNoContact, wrongNumber } from "@/lib/prospecting/script";
import { phoneVariants } from "./form-outreach";
import { DEFAULT_CITIES, DEFAULT_SPECIALTIES, parsePortfolioLinks } from "@/lib/freelancers";
import { createChargeEntry, setChargeEntryStatus } from "./charge-finance";
import { createStartOrder } from "@/lib/start-checkout";
import { cardTotalWithFees, createPayment, deletePayment, findOrCreateCustomer, isAsaasConfigured, NO_INTEREST_MIN_VALUE, onlyDigits, pixCopyPaste } from "@/lib/asaas";

const brl = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });

export async function loadAssistant(agencyId: string): Promise<{ enabled: boolean; config: AssistantConfig }> {
  const settings = await prisma.assistantSettings.findUnique({ where: { agencyId } });
  return { enabled: settings?.enabled ?? false, config: mergeAssistantConfig(settings?.config) };
}

type Conversation = NonNullable<Awaited<ReturnType<typeof prisma.assistantConversation.findUnique>>>;

/** Garante um lead/card no Zenite Flow para o telefone da conversa. */
export async function ensureLead(conversation: Conversation): Promise<string | null> {
  if (conversation.leadId) return conversation.leadId;
  const result = await prisma.$transaction((tx) =>
    upsertLeadSubmission(tx, {
      agencyId: conversation.agencyId,
      name: conversation.profileName?.trim() || "Contato do WhatsApp",
      phone: `+${conversation.phone}`,
      source: "WhatsApp (Milena)",
      summary: "Primeiro contato pelo WhatsApp.",
      createOpportunity: "new-only",
    }),
  );
  await prisma.assistantConversation.update({ where: { id: conversation.id }, data: { leadId: result.lead.id } });
  return result.lead.id;
}

/** Mensagens da pessoa depois da nossa última fala (em ordem), sem as notas "[sistema]". */
async function pendingReplies(conversationId: string): Promise<string[]> {
  const recent = await prisma.assistantMessage.findMany({ where: { conversationId, deletedAt: null }, orderBy: { createdAt: "desc" }, take: 10 });
  const replies: string[] = [];
  for (const m of recent) {
    if (m.role !== "user") break;
    if (!m.content.startsWith("[sistema]")) replies.unshift(m.content);
  }
  return replies;
}

/** Lead aquecido: pausa a Milena, marca a tag e avisa os sócios (WhatsApp + sino). */
async function handOffWarmLead(conv: Conversation, config: AssistantConfig, replies: string[]): Promise<void> {
  await markProspectWarm(conv);
  const who = `${conv.profileName ?? "Contato da prospecção"} (+${conv.phone})`;
  const said = replies.join(" / ").slice(0, 300);
  // WhatsApp dos sócios (chave "Lead quente" em Avisos); o sino sai sempre.
  if (config.notifications.onWarmLead) {
    await notifyPartners(config, `🔥 Lead quente aguardando resposta no WhatsApp: ${who} respondeu "${said}". A ${config.name} pausou; respondam pelo WhatsApp Business da ${config.name} ou em Conversas.`).catch(() => false);
  }
  await raiseSystemAlert({
    agencyId: conv.agencyId,
    key: `prospecting-warm:${conv.id}`,
    category: "AUTOMATION",
    severity: "INFO",
    title: `Lead aquecido: ${conv.profileName ?? `+${conv.phone}`}`,
    detail: `Respondeu "${said}" depois da apresentação. A ${config.name} pausou: continuem o atendimento.`,
    href: `/conversas?c=wa:${conv.id}`,
  }).catch((e) => console.error("prospect_warm_alert_failed", conv.id, e));
}

/** Intervalo entre as bolhas da despedida/contorno (gente digitando a segunda mensagem). */
const REPLY_GAP_MS = 6_000;

/** Bolhas da despedida ou do contorno, com o nome do dono (se é com ele que falamos) e os dados da empresa. */
async function prospectReplyBubbles(conv: Conversation, template: string): Promise<string[]> {
  const p = conv.prospectId ? await prisma.prospect.findFirst({ where: { id: conv.prospectId, agencyId: conv.agencyId } }) : null;
  if (!p) return renderProspectReply(PROSPECT_GOODBYE, { name: "", segment: "", city: "", website: "", rating: null, reviewCount: null }, null);
  const talkingToOwner = Boolean(p.ownerPhone && phoneVariants(p.ownerPhone).includes(conv.phone));
  return renderProspectReply(template, p, talkingToOwner ? p.ownerName : null);
}

/** Manda as bolhas do roteiro e registra no histórico. Falha no envio só loga: o encerramento segue. */
async function sendProspectBubbles(conv: Conversation, bubbles: string[]): Promise<void> {
  try {
    for (const [i, bubble] of bubbles.entries()) {
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, REPLY_GAP_MS));
      const waMessageId = await sendText(conv.phone, bubble);
      await prisma.assistantMessage.create({ data: { conversationId: conv.id, role: "assistant", content: bubble, waMessageId } });
    }
  } catch (error) {
    console.error("prospect_reply_send_failed", conv.id, error);
  }
}

/**
 * Resposta à mensagem 3 (ou, com `afterObjection`, ao contorno). Interesse → lead aquecido (reabre o lead
 * se tinha sido encerrado na objeção). Objeção com motivo, na primeira vez → contorno e espera. "Não"
 * direto, ou o "não" mantido depois do contorno → despedida e desqualifica. Pediu pra parar → só desqualifica.
 */
async function resolveProspectReply(conv: Conversation, config: AssistantConfig, replies: string[], afterObjection: boolean): Promise<void> {
  const text = replies.join(" / ");
  const question = await prisma.assistantMessage.findFirst({ where: { conversationId: conv.id, role: "assistant" }, orderBy: { createdAt: "desc" }, select: { content: true } });
  const verdict = await classifyReply(text, question?.content ?? null, config.model);

  if (verdict.kind === "positive") {
    if (afterObjection) await reopenProspectLead(conv, text);
    await handOffWarmLead(conv, config, replies);
    return;
  }
  if (verdict.kind === "engaged") {
    // Abriu conversa mas ainda não decidiu: sai do roteiro fixo e a Milena segue conversando (IA) até o sim ou o não.
    if (afterObjection) await reopenProspectLead(conv, text);
    await prisma.assistantConversation.update({ where: { id: conv.id }, data: { prospectStage: null, prospectScript: [], prospectScriptDueAt: null, classification: "conversando", followUpOptOut: false, replyDueAt: new Date(), failures: 0 } });
    return;
  }
  if (verdict.kind === "objection" && !afterObjection) {
    const start = new Date();
    await sendProspectBubbles(conv, await prospectReplyBubbles(conv, PROSPECT_OBJECTION_REPLIES[verdict.objection]));
    await markProspectObjection(conv, text, start);
    // Escreveu de novo enquanto o contorno saía: já é a resposta a ele.
    if ((await repliesSince(conv.id, start)).length) await prisma.assistantConversation.update({ where: { id: conv.id }, data: { replyDueAt: new Date() } });
    return;
  }
  if (verdict.kind !== "stop") await sendProspectBubbles(conv, await prospectReplyBubbles(conv, afterObjection ? PROSPECT_OBJECTION_CLOSE : PROSPECT_GOODBYE));
  await disqualifyProspectConversation(conv, text);
}

/** Respostas da pessoa desde que o roteiro começou a sair (inclui o que ela escreveu entre a mensagem 2 e a 3). */
async function repliesSince(conversationId: string, since: Date): Promise<string[]> {
  const rows = await prisma.assistantMessage.findMany({ where: { conversationId, role: "user", createdAt: { gt: since } }, orderBy: { createdAt: "asc" }, select: { content: true } });
  return rows.map((r) => r.content).filter((c) => !c.startsWith("[sistema]"));
}

/** Rodada que caiu (timeout) no meio do envio: depois disso, a conversa não fica travada em "sending". */
const STALE_SENDING_MS = 5 * 60_000;

/**
 * Roteiro fixo da prospecção (sem IA). Devolve true quando o turno foi resolvido aqui.
 * - script: resposta à saudação → agenda o roteiro (40 a 90 s; fora do horário comercial, às 8h). Recusa
 *   clara desqualifica sem mandar nada.
 * - script_wait: chegou a hora → mensagem 2, espera, mensagem 3.
 * - awaiting: resposta à pergunta da mensagem 3 → `resolveProspectReply` (aquecido, despedida, contorno ou saída).
 * - objection: resposta ao contorno de objeção → aquecido, ou despedida curta e desqualifica.
 * - closing: uma rodada está mandando a despedida/contorno (trava contra resposta em dobro).
 * Cada etapa é "travada" com updateMany na etapa esperada: duas rodadas cruzadas nunca mandam em dobro.
 * Em sending/awaiting, `prospectScriptDueAt` guarda quando o roteiro começou a sair.
 */
/**
 * A pessoa disse que não é quem a gente chamou ("não é a Monica, é a Laura"): troca o nome no cadastro,
 * no card da conversa e nas mensagens do roteiro que ainda vão sair. Nunca mais usa o nome negado.
 */
async function applyNameCorrection(conv: Conversation, text: string): Promise<Conversation> {
  if (!conv.prospectId) return conv;
  const p = await prisma.prospect.findFirst({ where: { id: conv.prospectId, agencyId: conv.agencyId }, select: { id: true, name: true, ownerName: true } });
  if (!p) return conv;
  const known = p.ownerName?.trim() || conv.profileName?.replace(/\s*\(.*\)\s*$/, "").trim() || null;
  const fix = detectNameCorrection(text, known);
  if (!fix.denied && !fix.name) return conv;
  const oldFirst = copyFirstName(known);
  if (fix.name && fix.name === oldFirst) return conv;
  const prospectScript = conv.prospectScript.map((m) => swapName(m, oldFirst, fix.name));
  const profileName = fix.name ? `${fix.name} (${p.name})` : p.name;
  await prisma.prospect.update({ where: { id: p.id }, data: { ownerName: fix.name } });
  await prisma.assistantConversation.update({ where: { id: conv.id }, data: { profileName, prospectScript } });
  return { ...conv, profileName, prospectScript };
}

/** Número errado: pede desculpas, tira da lista e nunca mais manda nada (nem follow-up). */
async function closeWrongNumber(conv: Conversation, stage: string, text: string): Promise<void> {
  const claimed = await prisma.assistantConversation.updateMany({ where: { id: conv.id, prospectStage: stage }, data: { prospectStage: "closing", prospectScriptDueAt: new Date() } });
  if (!claimed.count) return;
  await sendProspectBubbles(conv, [PROSPECT_WRONG_NUMBER]);
  await disqualifyProspectConversation(conv, `número errado: ${text}`);
  await prisma.assistantConversation.update({ where: { id: conv.id }, data: { followUpStage: 3 } });
}

async function runProspectScript(conv: Conversation, config: AssistantConfig): Promise<boolean> {
  const stage = conv.prospectStage;
  const startedAt = conv.prospectScriptDueAt;

  if (stage === "sending") {
    // Outra rodada está mandando o roteiro e reprocessa o que chegar. Se ela morreu no meio, destrava.
    if (!startedAt || Date.now() - startedAt.getTime() < STALE_SENDING_MS) return true;
    const sent = await prisma.assistantMessage.count({ where: { conversationId: conv.id, role: "assistant", createdAt: { gte: startedAt } } });
    await prisma.assistantConversation.updateMany({ where: { id: conv.id, prospectStage: "sending" }, data: sent ? { prospectStage: "awaiting", prospectScript: [], replyDueAt: new Date() } : { prospectStage: null, prospectScript: [] } });
    return Boolean(sent);
  }

  if (stage === "closing") {
    // Outra rodada está respondendo (despedida/contorno). Se ela morreu no meio, a equipe assume.
    if (!startedAt || Date.now() - startedAt.getTime() < STALE_SENDING_MS) return true;
    await prisma.assistantConversation.updateMany({ where: { id: conv.id, prospectStage: "closing" }, data: { prospectStage: null, mode: "human", replyDueAt: null } });
    return true;
  }

  if (stage === "awaiting" || stage === "objection") {
    const replies = startedAt ? await repliesSince(conv.id, startedAt) : await pendingReplies(conv.id);
    if (!replies.length) return true;
    conv = await applyNameCorrection(conv, replies.join(" / "));
    if (wrongNumber(replies.join(" / "))) {
      await closeWrongNumber(conv, stage, replies.join(" / "));
      return true;
    }
    const claimed = await prisma.assistantConversation.updateMany({ where: { id: conv.id, prospectStage: stage }, data: { prospectStage: "closing", prospectScriptDueAt: new Date() } });
    if (claimed.count === 0) return true;
    await resolveProspectReply(conv, config, replies, stage === "objection");
    return true;
  }

  if (stage !== "script" && stage !== "script_wait") return false;
  const replies = await pendingReplies(conv.id);
  if (!replies.length) return true;
  const text = replies.join(" / ");
  conv = await applyNameCorrection(conv, text);
  if (wrongNumber(text)) {
    await closeWrongNumber(conv, stage, text);
    return true;
  }

  if (refusesContact(text)) {
    const claimed = await prisma.assistantConversation.updateMany({ where: { id: conv.id, prospectStage: stage }, data: { prospectStage: "closing", prospectScriptDueAt: new Date() } });
    if (!claimed.count) return true;
    // "Não tenho interesse" já na saudação: despedida educada. Pediu pra parar: nem isso.
    if (!wantsNoContact(text)) await sendProspectBubbles(conv, await prospectReplyBubbles(conv, PROSPECT_GOODBYE));
    await disqualifyProspectConversation(conv, text);
    return true;
  }

  if (stage === "script") {
    // Não responde no mesmo segundo (entrega que é robô): agenda a mensagem 2 com cara de gente digitando.
    const dueAt = scriptSendAt(new Date());
    await prisma.assistantConversation.updateMany({ where: { id: conv.id, prospectStage: "script" }, data: { prospectStage: "script_wait", prospectScriptDueAt: dueAt, replyDueAt: dueAt } });
    return true;
  }

  if (startedAt && startedAt.getTime() > Date.now()) {
    // Mensagem nova empurrou o prazo da rodada pra antes da hora combinada: volta pra hora do roteiro.
    await prisma.assistantConversation.updateMany({ where: { id: conv.id, prospectStage: "script_wait" }, data: { replyDueAt: startedAt } });
    return true;
  }
  const start = new Date();
  const claimed = await prisma.assistantConversation.updateMany({ where: { id: conv.id, prospectStage: "script_wait" }, data: { prospectStage: "sending", prospectScriptDueAt: start } });
  if (claimed.count === 0) return true;
  try {
    for (const [i, message] of conv.prospectScript.entries()) {
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, SCRIPT_GAP_MS));
      const waMessageId = await sendText(conv.phone, message);
      await prisma.assistantMessage.create({ data: { conversationId: conv.id, role: "assistant", content: message, waMessageId } });
    }
  } catch (error) {
    // Falhou no meio: sai do roteiro e a conversa segue pelo caminho normal (mensagem de segurança, sócios).
    await prisma.assistantConversation.update({ where: { id: conv.id }, data: { prospectStage: null, prospectScript: [], prospectScriptDueAt: null } });
    throw error;
  }
  // Se a pessoa escreveu enquanto o roteiro saía (até entre a 2 e a 3), já é resposta: processa na próxima rodada.
  const answeredMeanwhile = (await repliesSince(conv.id, start)).length > 0;
  await prisma.assistantConversation.update({ where: { id: conv.id }, data: { prospectStage: "awaiting", prospectScript: [], failures: 0, replyDueAt: answeredMeanwhile ? new Date() : null } });
  return true;
}

/** Cadastro da prospecção (conversa aberta pelo "Já enviei"), pro roteiro de prospecção da Milena. */
async function prospectContext(prospectId: string | null, agencyId: string, phone: string): Promise<string | null> {
  if (!prospectId) return null;
  const p = await prisma.prospect.findFirst({ where: { id: prospectId, agencyId } });
  if (!p) return null;
  const talkingToOwner = Boolean(p.ownerPhone && phoneVariants(p.ownerPhone).includes(phone));
  return prospectBrief(p, talkingToOwner);
}

async function leadSummary(leadId: string | null): Promise<string | null> {
  if (!leadId) return null;
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: { name: true, company: true, email: true, submissions: { orderBy: { createdAt: "desc" }, take: 2, select: { source: true, service: true, investment: true, summary: true, createdAt: true } } },
  });
  if (!lead) return null;
  const lines = [`Nome: ${lead.name}`, lead.company && `Empresa: ${lead.company}`, lead.email && `E-mail: ${lead.email}`];
  for (const s of lead.submissions) {
    if (s.source === "WhatsApp (Milena)") continue;
    lines.push(`Envio de ${s.source ?? "origem desconhecida"} em ${s.createdAt.toLocaleDateString("pt-BR")}:`, s.service && `Segmento: ${s.service}`, s.investment && `Verba informada: ${s.investment}`, s.summary);
  }
  return lines.filter(Boolean).join("\n");
}

export const TOOLS = [
  {
    name: "check_availability",
    description: "Horários livres pros sócios. Sem `date`, devolve opções espalhadas em dias diferentes (até 2 por dia, manhã e tarde). Com `date`, devolve só os horários livres daquele dia (use quando a pessoa pedir um dia específico).",
    input_schema: { type: "object", properties: { date: { type: "string", description: "AAAA-MM-DD, opcional" } }, required: [] },
  },
  {
    name: "book_meeting",
    description: "Agenda a reunião num horário devolvido por check_availability.",
    input_schema: { type: "object", properties: { start_iso: { type: "string" }, email: { type: "string" }, company: { type: "string" } }, required: ["start_iso"] },
  },
  { name: "cancel_meeting", description: "Desmarca a reunião futura desta pessoa (use antes de reagendar).", input_schema: { type: "object", properties: {}, required: [] } },
  {
    name: "save_contact",
    description: "Salva no card do lead o nome da pessoa e a empresa. Chame assim que souber: o nome que ela disse, e a empresa que ela disse ou que a nossa primeira mensagem citou sem ela negar. Sem avisar a pessoa.",
    input_schema: { type: "object", properties: { name: { type: "string", description: "Nome da pessoa como ela disse (vazio se ainda não disse)." }, company: { type: "string", description: "Nome da empresa/negócio: o que ela disse ou o citado na nossa mensagem sem ela negar." } }, required: [] },
  },
  {
    name: "classify_lead",
    description: "Registra a triagem.",
    input_schema: { type: "object", properties: { classification: { type: "string", enum: ["icp", "fora_icp", "vendedor", "indefinido"] }, reason: { type: "string" } }, required: ["classification", "reason"] },
  },
  {
    name: "request_human",
    description: "Chama os sócios e pausa a assistente nesta conversa.",
    input_schema: { type: "object", properties: { reason: { type: "string" }, summary: { type: "string" } }, required: ["reason", "summary"] },
  },
  {
    name: "stop_follow_up",
    description: "Chame quando a pessoa disser que é número errado (não conhece a empresa, não é dali), disser claramente que não quer mais receber mensagem, pedir pra parar de mandar, ou dispensar o contato de forma grosseira/debochada. Isso impede qualquer retomada automática futura (23h/3 dias/7 dias) com ela. Não chame por simples 'agora não' ou silêncio — só quando ela pedir pra parar ou for hostil.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "end_conversation",
    description: "Chame sempre que a sua resposta encerra a conversa: a pessoa recusou ou já fechou com outra empresa, a conversa chegou a uma despedida, ou ela só agradeceu depois que vocês já se despediram. Desliga as retomadas automáticas (23h/3 dias/7 dias) desta conversa; se a pessoa voltar a escrever, tudo volta ao normal.",
    input_schema: { type: "object", properties: { reason: { type: "string", description: "Motivo curto (ex.: já fechou com outra empresa)." } }, required: [] },
  },
  {
    name: "detected_bot",
    description:
      "Chame quando quem responde é claramente um robô de atendimento automático (menu de outra empresa), não uma pessoa: mensagem de boas-vindas genérica com lista de opções pra escolher, 'mensagem inválida, selecione uma das opções acima', ou qualquer resposta repetida de menu que não faz sentido como conversa humana. Desliga a Milena nessa conversa pra sempre, sem mandar mais nada.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "register_freelancer",
    description: "Quando alguém oferece trabalho como freelancer (edição de vídeo, design, fotografia, social media...). Cadastra a pessoa no banco de freelancers da Zenite como inativa. Chame depois de pedir o portfólio (com o link, se ela mandou; sem, se ela não tiver). Pode chamar de novo pra completar dados.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Nome da pessoa." },
        specialty: { type: "string", description: `Especialidade principal. Use um destes nomes quando servir: ${DEFAULT_SPECIALTIES.join(", ")}. Detalhes vão em notes.` },
        portfolio_links: {
          type: "array",
          description: "Todos os links de portfólio que a pessoa mandou (pode ser mais de um). Use o nome que ela deu a cada link, se deu.",
          items: { type: "object", properties: { label: { type: "string", description: "Ex.: Design gráfico, Vlogs, Videoclipes." }, url: { type: "string" } }, required: ["url"] },
        },
        city: { type: "string", description: `Cidade onde a pessoa mora/trabalha, no formato "Cidade/UF" (obrigatória: pergunte antes de cadastrar). Ex.: ${DEFAULT_CITIES.slice(0, 4).join(", ")}.` },
        notes: { type: "string", description: "Observações úteis: experiência, ferramentas, valores que citou, disponibilidade." },
      },
      required: ["name", "specialty", "city"],
    },
  },
  {
    name: "lead_interested",
    description: "Só em conversa de prospecção. Chame quando a pessoa demonstrar interesse claro em avançar (quer conversar com a equipe, reunião, proposta, orçamento, pede pra ligar). Avisa a equipe e pausa você nesta conversa. Na mesma resposta, diga que alguém da equipe vai falar com ela em seguida.",
    input_schema: { type: "object", properties: { summary: { type: "string", description: "Resumo curto do que a pessoa precisa e do que disse." } }, required: ["summary"] },
  },
  {
    name: "lead_declined",
    description: "Chame quando a pessoa dispensar o atendimento ou o serviço: não tem interesse, já tem alguém/agência que cuida, não precisa, recusou de novo depois de você contornar a objeção uma vez. Vale em qualquer conversa (prospecção ou não). Encerra o lead e tira a oportunidade do painel. Na mesma resposta, despeça-se com educação, agradeça e coloque-se à disposição pra oportunidades futuras. Não use para \"agora não\" com prazo (isso é not_now na Prospecção V2) nem para quem só fez uma objeção que você ainda vai contornar.",
    input_schema: { type: "object", properties: { reason: { type: "string" } }, required: ["reason"] },
  },
  {
    name: "not_now",
    description: "Só em conversa da Prospecção V2: a pessoa disse \"agora não\" (sem verba agora, depois de uma data, volta mais pra frente). A empresa sai da sequência e volta pra lista da equipe daqui a `days` dias (60 a 90; sem prazo dito pela pessoa, omita).",
    input_schema: { type: "object", properties: { days: { type: "number", description: "Dias até voltar a falar, entre 60 e 90. Opcional." } }, required: [] },
  },
  {
    name: "send_checkout_link",
    description: "Quando a pessoa decidiu comprar o produto de entrada, envia o link do checkout: ela preenche os dados dela e da empresa, escolhe Pix ou cartão e paga ali mesmo. Depois do pagamento o sistema cria o cliente e manda o acesso ao portal sozinho. discount=true só se a pessoa pediu desconto e você já ofereceu o valor com desconto à vista no Pix.",
    input_schema: { type: "object", properties: { discount: { type: "boolean" } }, required: [] },
  },
  {
    name: "payment_instructions",
    description: "Gera a cobrança do produto de entrada no Asaas e envia ao contato o link (cartão) ou o link + código Pix copia e cola. Antes, colete nome completo ou razão social, CPF ou CNPJ e e-mail. No cartão, pergunte em quantas vezes. discount=true só se a pessoa pediu desconto e você já ofereceu o valor com desconto à vista no Pix.",
    input_schema: {
      type: "object",
      properties: {
        method: { type: "string", enum: ["cartao", "pix"] },
        discount: { type: "boolean" },
        installments: { type: "number", description: "Só no cartão: número de parcelas escolhido pela pessoa (1 a 12)." },
        name: { type: "string", description: "Nome completo (CPF) ou razão social (CNPJ) de quem paga." },
        cpfCnpj: { type: "string", description: "CPF ou CNPJ de quem paga, só números ou formatado." },
        email: { type: "string", description: "E-mail de quem paga (opcional)." },
      },
      required: ["method"],
    },
  },
];

async function runTool(name: string, input: Record<string, unknown>, conv: Conversation, config: AssistantConfig, now: Date): Promise<string> {
  const who = `${conv.profileName ?? "Contato"} (+${conv.phone})`;
  switch (name) {
    case "check_availability": {
      const slots = await findFreeSlots(config, now);
      if (!slots.length) return "Sem horários livres nos próximos 7 dias. Chame os sócios com request_human.";
      const date = typeof input.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : null;
      if (date) {
        const sameDay = slots.filter((s) => brtDateString(s.start) === date);
        if (!sameDay.length) return `Sem horário livre em ${date}. Avise a pessoa e pergunte outro dia, ou rode check_availability sem data para ver as opções mais próximas.`;
        return sameDay.slice(0, 6).map((s) => `${s.start.toISOString()} = ${formatSlot(s.start)} (${s.period})`).join("\n");
      }
      // Sem dia pedido: no máximo 2 horários por dia (manhã e tarde), espalhados pelos próximos dias —
      // nunca empilhar tudo nos 2 primeiros dias, senão dias mais à frente somem da lista sem estar ocupados de verdade.
      const byDay = new Map<string, typeof slots>();
      for (const slot of slots) {
        const key = brtDateString(slot.start);
        (byDay.get(key) ?? byDay.set(key, []).get(key)!).push(slot);
      }
      const picked: typeof slots = [];
      for (const daySlots of byDay.values()) {
        if (picked.length >= 8) break;
        const morning = daySlots.find((s) => s.period === "manha");
        const afternoon = daySlots.find((s) => s.period === "tarde");
        if (morning) picked.push(morning);
        if (afternoon) picked.push(afternoon);
      }
      return picked.slice(0, 8).map((s) => `${s.start.toISOString()} = ${formatSlot(s.start)} (${s.period})`).join("\n");
    }
    case "book_meeting": {
      const start = new Date(String(input.start_iso));
      if (Number.isNaN(start.getTime())) return "Horário inválido.";
      const free = await findFreeSlots(config, now);
      if (!free.some((s) => s.start.getTime() === start.getTime())) return "Esse horário não está mais livre. Rode check_availability de novo.";
      const email = typeof input.email === "string" && input.email.includes("@") ? input.email.trim() : null;
      const endsAt = new Date(start.getTime() + config.meeting.durationMinutes * 60_000);
      const needsApproval = start.getTime() - now.getTime() < config.meeting.partnerApprovalUnderHours * 3_600_000;
      const booking = await prisma.assistantBooking.create({
        data: { agencyId: conv.agencyId, conversationId: conv.id, startsAt: start, endsAt, status: needsApproval ? "pending_partner" : "scheduled", calendarEventIds: email ? { leadEmail: email } : undefined },
      });
      if (needsApproval) {
        const asked = await askPartnersApproval(config, booking.id, `${config.name}: ${who} quer reunião ${formatSlot(start)} (menos de ${config.meeting.partnerApprovalUnderHours} h). Podem?`);
        if (!asked) return "Não consegui falar com os sócios. Ofereça horários com mais antecedência.";
        return "Pedido enviado aos sócios. Avise a pessoa que você confirma a disponibilidade e já retorna.";
      }
      await confirmBookingEvent(booking.id, config);
      return `Agendado para ${formatSlot(start)}. Confirme para a pessoa.`;
    }
    case "cancel_meeting": {
      const booking = await prisma.assistantBooking.findFirst({ where: { conversationId: conv.id, status: { in: ["scheduled", "confirmed", "pending_partner"] }, startsAt: { gt: now } }, orderBy: { startsAt: "asc" } });
      if (!booking) return "Nenhuma reunião futura encontrada.";
      await cancelBooking(booking.id, config, "pela conversa");
      return `Reunião de ${formatSlot(booking.startsAt)} desmarcada.`;
    }
    case "save_contact": {
      await saveContact(conv, String(input.name ?? ""), typeof input.company === "string" ? input.company : null);
      return "Salvo.";
    }
    case "classify_lead": {
      await prisma.assistantConversation.update({ where: { id: conv.id }, data: { classification: String(input.classification) } });
      return "Registrado.";
    }
    case "request_human": {
      const ok = config.notifications.onHumanRequest ? await notifyPartners(config, `${config.name}: ${who} precisa de atendimento humano.\nMotivo: ${input.reason}\n${input.summary}`) : true;
      if (!ok) return "Falha ao avisar os sócios. Diga que teve um problema e peça para a pessoa tentar de novo em instantes.";
      await prisma.assistantConversation.update({ where: { id: conv.id }, data: { mode: "human" } });
      return "Sócios avisados. A assistente fica pausada nesta conversa.";
    }
    case "register_freelancer": {
      const s = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
      const name = s(input.name, 120) ?? conv.profileName ?? "Freelancer";
      if (!s(input.city, 80)) return "Falta a cidade: pergunte de qual cidade a pessoa é e só depois cadastre.";
      const data = { name, specialty: s(input.specialty, 160), portfolioLinks: parsePortfolioLinks(input.portfolio_links), city: s(input.city, 80), notes: s(input.notes, 2000) };
      const existing = await prisma.freelancer.findFirst({ where: { agencyId: conv.agencyId, phone: { in: phoneVariants(conv.phone) } } });
      if (existing) {
        await prisma.freelancer.update({
          where: { id: existing.id },
          data: { specialty: data.specialty ?? existing.specialty, portfolioLinks: parsePortfolioLinks([...parsePortfolioLinks(existing.portfolioLinks), ...data.portfolioLinks]) as unknown as object[], city: data.city ?? existing.city, notes: data.notes ? [existing.notes, data.notes].filter(Boolean).join("\n") : existing.notes },
        });
        return "Cadastro do freelancer atualizado.";
      }
      await prisma.freelancer.create({ data: { ...data, portfolioLinks: data.portfolioLinks as unknown as object[], agencyId: conv.agencyId, phone: conv.phone, source: "WhatsApp (Milena)", active: false } });
      if (conv.classification !== "vendedor") await prisma.assistantConversation.update({ where: { id: conv.id }, data: { classification: "vendedor" } });
      return "Freelancer cadastrado no banco de talentos (inativo). Agradeça e encerre com educação.";
    }
    case "lead_interested": {
      if (!conv.prospectId) return "Isto só vale em conversa de prospecção. Use request_human.";
      await handOffWarmLead(conv, config, [String(input.summary ?? "")]);
      return "Equipe avisada e você fica pausada. Diga que alguém da equipe vai falar com a pessoa em seguida.";
    }
    case "lead_declined": {
      const reason = String(input.reason ?? "").trim() || "dispensou o atendimento";
      if (conv.prospectId) await disqualifyProspectConversation(conv, reason);
      else {
        await prisma.assistantConversation.update({ where: { id: conv.id }, data: { classification: "desqualificado", followUpOptOut: true, followUpManual: false, replyDueAt: null } });
        await optOutFromConversation(conv.agencyId, conv.outreachProspectId).catch((e) => console.error("outreach_stop_failed", conv.id, e));
      }
      const leadId = (await prisma.assistantConversation.findUnique({ where: { id: conv.id }, select: { leadId: true } }))?.leadId ?? conv.leadId;
      await closeDeclinedLead(conv.agencyId, leadId, `Dispensou o atendimento pelo WhatsApp (Milena): ${reason}`);
      return "Lead encerrado e fora do painel. Despeça-se com educação e coloque-se à disposição, sem insistir nem oferecer reunião.";
    }
    case "stop_follow_up": {
      await prisma.assistantConversation.update({ where: { id: conv.id }, data: { followUpOptOut: true } });
      await onProspectStop(conv.agencyId, conv).catch((e) => console.error("prospect_stop_failed", conv.id, e));
      await optOutFromConversation(conv.agencyId, conv.outreachProspectId).catch((e) => console.error("outreach_stop_failed", conv.id, e));
      return "Registrado. Não insista mais — responda com educação e encerre, sem pedir reunião nem reabrir o assunto.";
    }
    case "end_conversation": {
      await prisma.assistantConversation.update({ where: { id: conv.id }, data: { followUpStage: 3 } });
      return "Registrado: sem retomadas automáticas. Despeça-se com naturalidade, sem perguntar mais nada nem reabrir o assunto.";
    }
    case "detected_bot": {
      await prisma.assistantConversation.update({ where: { id: conv.id }, data: { counterpartBot: true, followUpOptOut: true, replyDueAt: null } });
      await onProspectBotDetected(conv.agencyId, conv).catch((e) => console.error("prospect_bot_detected_failed", conv.id, e));
      return "Registrado. Não responda mais nada nessa conversa.";
    }
    case "not_now": {
      if (!conv.outreachProspectId) return "Esta conversa não é da Prospecção V2. Respeite o \"agora não\" sem ferramenta.";
      const result = await markNotNow(conv.agencyId, conv.outreachProspectId, input.days, null, now);
      if ("error" in result) return `Não registrou: ${result.error} Respeite o "agora não" e encerre com educação.`;
      return `Registrado: a equipe volta a falar a partir de ${result.returnAt.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}. Agradeça, diga que volta a chamar mais pra frente e encerre sem insistir.`;
    }
    case "send_checkout_link": {
      if (!isAsaasConfigured()) return "Checkout indisponível agora. Use payment_instructions.";
      const url = await createStartOrder(conv, config, input.discount === true);
      await sendToolMessage(conv, url);
      await notifyPartners(config, `${config.name}: mandei o link do checkout do ${config.entryProduct.name} para ${who}.`).catch(() => false);
      return `Link do checkout enviado: ${url}. Diga numa frase curta que é só preencher os dados e escolher Pix ou cartão, e que depois do pagamento chega no e-mail o acesso ao portal. Não repita o link.`;
    }
    case "payment_instructions": {
      const p = config.entryProduct;
      const pix = input.discount === true ? p.pricePix : p.priceCard;
      if (isAsaasConfigured()) return await chargeWithAsaas(input, conv, config);
      if (input.method === "pix") {
        if (!config.payment.pixKey) {
          await notifyPartners(config, `${config.name}: ${who} quer pagar o ${p.name} no Pix (${brl(pix)}). Chave Pix ainda não configurada no painel.`);
          return "Chave Pix ainda não configurada. Diga que a equipe envia os dados de pagamento em instantes.";
        }
        await notifyPartners(config, `${config.name}: ${who} vai pagar o ${p.name} no Pix (${brl(pix)}). Confiram o recebimento.`);
        return `Chave Pix: ${config.payment.pixKey}. Valor ${brl(pix)}. Peça o comprovante. A equipe confirma o recebimento e o prazo de ${p.deliveryBusinessDays} dias úteis começa a partir daí.`;
      }
      await notifyPartners(config, `${config.name}: ${who} quer pagar o ${p.name} no cartão (${brl(p.priceCard)} em até ${p.maxInstallments}x). Gerem o link de pagamento.`);
      return "Link de cartão ainda é gerado pela equipe. Diga que o link chega em instantes por aqui.";
    }
    default:
      return "Ferramenta desconhecida.";
  }
}

/**
 * Completa o card quando a empresa está vazia: busca o telefone nas listas de prospecção (V2 e V1), mesmo se a
 * conversa não ficou ligada à empresa (ex.: mensagem enviada pelo celular sem o "✓ Enviado" da Fila).
 */
async function fillLeadGaps(conv: Conversation, leadId: string) {
  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { company: true } });
  if (!lead || lead.company) return;
  const phones = phoneVariants(conv.phone);
  const found =
    (await prisma.outreachProspect.findFirst({ where: { agencyId: conv.agencyId, phone: { in: phones } }, orderBy: { createdAt: "desc" }, select: { name: true } })) ??
    (await prisma.prospect.findFirst({ where: { agencyId: conv.agencyId, phone: { in: phones } }, orderBy: { createdAt: "desc" }, select: { name: true } }));
  if (found?.name) await prisma.lead.update({ where: { id: leadId }, data: { company: found.name.slice(0, 160) } });
}

const GENERIC_LEAD_NAMES = /^(contato do whatsapp|contato da prospecção|contato)$/i;

/** Nome dito na conversa vai pro card (só troca nome genérico; empresa só se estiver vazia). */
async function saveContact(conv: Conversation, rawName: string, rawCompany: string | null) {
  const name = rawName.trim().replace(/\s+/g, " ").slice(0, 120);
  const company = rawCompany?.trim().slice(0, 120) || null;
  if (!name && !company) return;
  // O nome que a pessoa diz sempre vale mais que o do perfil/cadastro (ex.: "não é a Monica, é a Laura").
  const company_suffix = conv.profileName?.match(/\s*\(.*\)\s*$/)?.[0] ?? "";
  if (name && copyFirstName(name) !== copyFirstName(conv.profileName)) {
    await prisma.assistantConversation.update({ where: { id: conv.id }, data: { profileName: `${name}${conv.prospectId ? company_suffix : ""}` } });
    if (conv.prospectId) await prisma.prospect.updateMany({ where: { id: conv.prospectId, agencyId: conv.agencyId }, data: { ownerName: name } });
  }
  const leadId = conv.leadId ?? (await ensureLead(conv));
  if (!leadId) return;
  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { name: true, company: true } });
  if (!lead) return;
  const [firstName, ...rest] = name.split(" ");
  await prisma.lead.update({
    where: { id: leadId },
    data: {
      ...(name && (GENERIC_LEAD_NAMES.test(lead.name.trim()) || lead.name.trim() === conv.profileName?.trim()) ? { name, firstName: firstName || null, lastName: rest.join(" ") || null } : {}),
      ...(company && !lead.company ? { company } : {}),
    },
  });
}

/** Envia ao contato uma mensagem saída da própria ferramenta (link/código que o modelo não deve reescrever). */
async function sendToolMessage(conv: Conversation, text: string) {
  const waMessageId = await sendText(conv.phone, text);
  await prisma.assistantMessage.create({ data: { conversationId: conv.id, role: "assistant", content: text, waMessageId } });
}

/** Cobrança pelo Asaas: cliente pelo CPF/CNPJ, cobrança Pix ou cartão, e o link/código vai direto pro contato. */
async function chargeWithAsaas(input: Record<string, unknown>, conv: Conversation, config: AssistantConfig): Promise<string> {
  const p = config.entryProduct;
  const method = input.method === "pix" ? "pix" : "cartao";
  const cpfCnpj = onlyDigits(input.cpfCnpj);
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || (cpfCnpj.length !== 11 && cpfCnpj.length !== 14)) {
    return "Faltam dados para gerar a cobrança. Peça, numa mensagem só, o nome completo (ou a razão social), o CPF ou CNPJ e o e-mail. Depois chame payment_instructions de novo com esses dados.";
  }
  const installments = method === "cartao" ? Math.min(p.maxInstallments, Math.max(1, Math.round(Number(input.installments) || 1))) : 1;
  const base = method === "pix" && input.discount === true ? p.pricePix : p.priceCard;
  // Cartão: sem juros a partir de R$ 1.500; abaixo disso a taxa do parcelamento entra no valor do cliente.
  const value = method === "cartao" ? await cardTotalWithFees(base, installments) : base;
  const withInterest = method === "cartao" && installments > 1 && base < NO_INTEREST_MIN_VALUE;
  const plan = installments > 1 ? ` em ${installments}x ${withInterest ? `de ${(value / installments).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} (com juros do parcelamento)` : "sem juros"}` : "";
  const who = `${name} (+${conv.phone})`;
  await saveContact(conv, name, null).catch(() => null);

  // Mesma cobrança ainda em aberto (a pessoa pediu de novo): reenvia em vez de duplicar.
  const open = await prisma.assistantCharge.findFirst({ where: { conversationId: conv.id, status: "pending", method, value, installments, dueDate: { gte: new Date() } }, orderBy: { createdAt: "desc" } });
  try {
    let paymentId = open?.asaasPaymentId ?? null;
    let invoiceUrl = open?.invoiceUrl ?? null;
    const due = open?.dueDate ?? new Date(Date.now() + 2 * 24 * 3600_000);
    if (!paymentId) {
      const customer = await findOrCreateCustomer({ name, cpfCnpj, email: typeof input.email === "string" ? input.email.trim() : null, mobilePhone: conv.phone.replace(/^55/, "") });
      const payment = await createPayment({ customer, method, value, installments, dueDate: brtDateString(due), description: `${p.name} - Zenite`, externalReference: conv.id });
      paymentId = payment.id;
      invoiceUrl = payment.invoiceUrl;
      // Cobrança nova substitui as anteriores em aberto: exclui no Asaas e cancela no Financeiro (não conta em dobro).
      const previous = await prisma.assistantCharge.findMany({ where: { conversationId: conv.id, status: { in: ["pending", "overdue"] } } });
      for (const old of previous) {
        await deletePayment(old.asaasPaymentId).catch((e) => console.error("asaas_delete_failed", old.id, e));
        await prisma.assistantCharge.update({ where: { id: old.id }, data: { status: "cancelled" } });
        await setChargeEntryStatus(old, "CANCELADO", "Substituída por uma cobrança nova da Milena").catch(() => null);
      }
      const charge = await prisma.assistantCharge.create({ data: { agencyId: conv.agencyId, conversationId: conv.id, asaasPaymentId: payment.id, asaasInstallmentId: payment.installment ?? null, method, value, installments, invoiceUrl, dueDate: due } });
      await createChargeEntry(charge, { leadId: conv.leadId ?? null, productName: p.name, payerName: name }).catch((e) => console.error("asaas_finance_entry_failed", charge.id, e));
      await notifyPartners(config, `${config.name}: cobrança do ${p.name} gerada no Asaas para ${who}: ${brl(value)} ${method === "pix" ? "no Pix" : `no cartão em ${installments}x`}.`).catch(() => false);
    }
    const dueLabel = due.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
    if (method === "pix") {
      await sendToolMessage(conv, `Link da cobrança (${brl(value)}, vence em ${dueLabel}): ${invoiceUrl}`);
      await sendToolMessage(conv, await pixCopyPaste(paymentId));
      return `Cobrança Pix de ${brl(value)} enviada: o link e, em seguida, o código Pix copia e cola já foram mandados ao contato. Não repita link nem código. Explique em uma mensagem curta que é só copiar o código e colar no app do banco (Pix copia e cola) ou abrir o link, e que a confirmação chega aqui automaticamente assim que o pagamento cair, sem precisar de comprovante. O prazo de ${p.deliveryBusinessDays} dias úteis começa na confirmação.`;
    }
    await sendToolMessage(conv, `Link para pagar no cartão (${brl(base)}${plan}): ${invoiceUrl}`);
    return `Link do cartão (${brl(base)}${plan}) já enviado ao contato. Não repita o link. Diga em uma mensagem curta que é só abrir e preencher os dados do cartão, e que a confirmação chega aqui automaticamente. O prazo de ${p.deliveryBusinessDays} dias úteis começa na confirmação.`;
  } catch (error) {
    console.error("asaas_charge_failed", conv.id, error);
    await notifyPartners(config, `${config.name}: não consegui gerar a cobrança no Asaas para ${who} (${method}). Erro: ${error instanceof Error ? error.message : String(error)}. Enviem o pagamento manualmente.`).catch(() => false);
    const reason = error instanceof Error && /cpf|cnpj/i.test(error.message) ? " O Asaas recusou o CPF/CNPJ: confirme o número com a pessoa." : "";
    return `Não foi possível gerar a cobrança agora.${reason} Diga que a equipe envia os dados de pagamento em instantes.`;
  }
}

/** Cria o evento (com Meet) de uma reserva e avisa os sócios. */
export async function confirmBookingEvent(bookingId: string, config: AssistantConfig) {
  const booking = await prisma.assistantBooking.findUniqueOrThrow({ where: { id: bookingId }, include: { conversation: true } });
  const conv = booking.conversation;
  const leadEmail = (booking.calendarEventIds as { leadEmail?: string } | null)?.leadEmail ?? null;
  const event = await createMeeting(config, {
    start: booking.startsAt,
    title: `Zenite x ${conv.profileName ?? conv.phone}`,
    description: `Reunião rápida agendada pela ${config.name} no WhatsApp (+${conv.phone}).`,
    leadEmail,
  });
  await prisma.assistantBooking.update({
    where: { id: bookingId },
    data: { status: "scheduled", meetUrl: event.meetUrl, calendarEventIds: { leadEmail, calendarId: event.calendarId, eventId: event.eventId } },
  });
  if (config.notifications.onBooking) await notifyPartners(config, `${config.name}: reunião agendada com ${conv.profileName ?? "contato"} (+${conv.phone}) em ${formatSlot(booking.startsAt)}.`);
}

export async function cancelBooking(bookingId: string, config: AssistantConfig, origin: string) {
  const booking = await prisma.assistantBooking.update({ where: { id: bookingId }, data: { status: "cancelled" }, include: { conversation: true } });
  const ids = booking.calendarEventIds as { calendarId?: string; eventId?: string } | null;
  if (ids?.calendarId && ids.eventId) await cancelMeeting(ids.calendarId, ids.eventId).catch((e) => console.error("assistant_cancel_event_failed", e));
  if (config.notifications.onCancellation) await notifyPartners(config, `${config.name}: ${booking.conversation.profileName ?? "contato"} (+${booking.conversation.phone}) desmarcou a reunião de ${formatSlot(booking.startsAt)} (${origin}).`);
}

export type Block = Record<string, unknown>;
export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

// Economia: ferramentas + regras fixas vão em cache (lidas a 10% do preço nas chamadas seguintes).
// O trecho que muda a cada mensagem (data/hora, card, reunião) fica depois do ponto de cache.
const DYNAMIC_MARK = "## Contexto desta conversa";
function systemBlocks(system: string): Block[] {
  const cut = system.indexOf(DYNAMIC_MARK);
  if (cut <= 0) return [{ type: "text", text: system, cache_control: { type: "ephemeral" } }];
  return [
    { type: "text", text: system.slice(0, cut).trim(), cache_control: { type: "ephemeral" } },
    { type: "text", text: system.slice(cut) },
  ];
}

export async function callClaude(config: AssistantConfig, system: string, messages: { role: string; content: Block[] }[]) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("ANTHROPIC_API_KEY ausente.");
  // O modelo pensa antes de responder e esse raciocínio conta no limite de saída. Com limite curto a resposta
  // saía cortada no meio: limite folgado, esforço "low" (conversa de WhatsApp, gasta menos) e, se mesmo assim
  // estourar, repete com mais espaço. Resposta cortada nunca é devolvida.
  for (const maxTokens of [4000, 12000]) {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "x-zf-feature": "assistente_whatsapp", "content-type": "application/json" },
      body: JSON.stringify({ model: config.model, max_tokens: maxTokens, output_config: { effort: "low" }, system: systemBlocks(system), messages, tools: TOOLS }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(`Claude ${response.status}: ${JSON.stringify(data?.error ?? data).slice(0, 300)}`);
    if (data.stop_reason === "max_tokens") {
      console.warn("assistant_max_tokens", maxTokens, data.usage);
      continue;
    }
    if (data.stop_reason === "refusal") throw new Error("O modelo recusou responder.");
    return data as { content: Block[]; stop_reason: string; usage?: Usage };
  }
  throw new Error("Resposta longa demais, tente de novo.");
}

/** Prepara a mídia ainda não lida (transcreve áudio, baixa imagem/PDF) das mensagens novas da pessoa. */
async function mediaBlocks(messages: { id: string; content: string; mediaId: string | null; mediaType: string | null }[]): Promise<Map<string, Block[]>> {
  const extra = new Map<string, Block[]>();
  for (const m of messages) {
    if (!m.mediaId) continue;
    try {
      if (m.mediaType === "audio" && m.content.startsWith("[áudio]")) {
        const { data, mimeType } = await downloadMedia(m.mediaId);
        const text = await transcribeAudio(data, mimeType);
        m.content = text ? `[áudio transcrito] ${text}` : "[áudio vazio ou inaudível]";
        await prisma.assistantMessage.update({ where: { id: m.id }, data: { content: m.content } });
      } else if (m.mediaType === "image" || m.mediaType === "document") {
        const { data, mimeType } = await downloadMedia(m.mediaId);
        const base64 = data.toString("base64");
        if (m.mediaType === "image" && /^image\/(jpeg|png|gif|webp)$/.test(mimeType)) extra.set(m.id, [{ type: "image", source: { type: "base64", media_type: mimeType, data: base64 } }]);
        if (m.mediaType === "document" && mimeType === "application/pdf") extra.set(m.id, [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } }]);
      }
    } catch (error) {
      console.error("assistant_media_failed", m.id, error);
      m.content = `${m.content} [não foi possível abrir este arquivo: peça para a pessoa mandar por escrito]`;
    }
  }
  return extra;
}

/** Uma rodada de resposta: lê o histórico, conversa com o Claude (com ferramentas) e envia as bolhas. */
export async function runConversationTurn(conversationId: string): Promise<void> {
  const conv = await prisma.assistantConversation.findUniqueOrThrow({ where: { id: conversationId } });
  const { enabled, config } = await loadAssistant(conv.agencyId);
  if (!enabled || conv.mode !== "bot" || conv.counterpartBot) return;
  const now = new Date();

  try {
    if (conv.prospectId && conv.prospectStage && (await runProspectScript(conv, config))) return;
    // Prospecção V2: o lead já sai com a campanha e o diagnóstico (o webhook costuma ter criado antes).
    const leadId = (conv.outreachProspectId && !conv.leadId ? await ensureOutreachLead(conv) : null) ?? (await ensureLead(conv));
    if (leadId) await fillLeadGaps(conv, leadId).catch((e) => console.error("assistant_fill_lead_failed", conv.id, e));
    const history = await prisma.assistantMessage.findMany({ where: { conversationId, deletedAt: null }, orderBy: { createdAt: "desc" }, take: 30 });
    history.reverse();
    const lastAssistant = history.map((m) => m.role).lastIndexOf("assistant");
    const fresh = history.slice(lastAssistant + 1).filter((m) => m.role === "user");
    const media = await mediaBlocks(fresh);

    const messages: { role: string; content: Block[] }[] = [];
    for (const m of history) {
      const role = m.role === "user" ? "user" : "assistant";
      const text = m.role === "partner" ? `(mensagem enviada pela equipe Zenite) ${m.content}` : m.content;
      const blocks: Block[] = [...(media.get(m.id) ?? []), { type: "text", text }];
      const last = messages[messages.length - 1];
      if (last && last.role === role) last.content.push(...blocks);
      else messages.push({ role, content: blocks });
    }
    if (messages[0]?.role !== "user") messages.unshift({ role: "user", content: [{ type: "text", text: "(início da conversa)" }] });

    const upcoming = await prisma.assistantBooking.findFirst({ where: { conversationId, status: { in: ["scheduled", "confirmed", "pending_partner"] }, startsAt: { gt: now } }, orderBy: { startsAt: "asc" } });
    const system = buildSystemPrompt(config, {
      now,
      profileName: conv.profileName,
      leadSummary: await leadSummary(leadId),
      prospect: await prospectContext(conv.prospectId, conv.agencyId, conv.phone),
      outreach: await outreachContext(conv.outreachProspectId, conv.agencyId, conv.phone),
      classification: conv.classification,
      upcomingBooking: upcoming ? `${formatSlot(upcoming.startsAt)} (${upcoming.status})` : null,
    });

    let reply = "";
    let botDetected = false;
    for (let round = 0; round < 6 && !botDetected; round++) {
      const response = await callClaude(config, system, messages);
      const toolUses = response.content.filter((b) => b.type === "tool_use");
      reply = response.content.filter((b) => b.type === "text").map((b) => String(b.text)).join("\n").trim();
      if (response.stop_reason !== "tool_use" || !toolUses.length) break;
      messages.push({ role: "assistant", content: response.content });
      const fresher = await prisma.assistantConversation.findUniqueOrThrow({ where: { id: conversationId } });
      const results: Block[] = [];
      for (const use of toolUses) {
        if (use.name === "detected_bot") botDetected = true;
        let output: string;
        try {
          output = await runTool(String(use.name), (use.input ?? {}) as Record<string, unknown>, fresher, config, now);
        } catch (error) {
          console.error("assistant_tool_failed", use.name, error);
          output = "A ferramenta falhou. Não invente o resultado: diga que vai verificar com a equipe e use request_human.";
        }
        results.push({ type: "tool_result", tool_use_id: use.id, content: output });
      }
      messages.push({ role: "user", content: results });
    }
    // Robô do outro lado: a ferramenta já desligou a conversa, não manda nenhuma mensagem (nem a de despedida que o modelo tenha escrito).
    if (botDetected) {
      await prisma.assistantConversation.update({ where: { id: conversationId }, data: { failures: 0 } });
      return;
    }

    const bubbles = splitBubbles(reply);
    if (!bubbles.length) throw new Error("Resposta vazia do modelo.");
    for (const bubble of bubbles) {
      const waMessageId = await sendText(conv.phone, bubble);
      await prisma.assistantMessage.create({ data: { conversationId, role: "assistant", content: bubble, waMessageId } });
    }
    await prisma.assistantConversation.update({ where: { id: conversationId }, data: { failures: 0 } });
  } catch (error) {
    console.error("assistant_turn_failed", conversationId, error);
    const failures = conv.failures + 1;
    // Nunca deixar a pessoa sem resposta: mensagem de segurança e, na segunda falha seguida, chama os sócios.
    await sendText(conv.phone, "Desculpa, tive um problema aqui para ler sua mensagem. Pode me mandar de novo, por escrito?").catch(() => null);
    if (failures >= 2) {
      await notifyPartners(config, `${config.name}: falhei duas vezes seguidas com ${conv.profileName ?? "contato"} (+${conv.phone}). Assumam a conversa, por favor.`).catch(() => null);
      await prisma.assistantConversation.update({ where: { id: conversationId }, data: { failures: 0, mode: "human" } });
      await raiseSystemAlert({
        agencyId: conv.agencyId,
        key: `assistant:failed:${conversationId}`,
        category: "AUTOMATION",
        severity: "WARNING",
        title: `${config.name} falhou e passou a conversa para vocês`,
        detail: `${conv.profileName ?? "Contato"} (+${conv.phone}). Erro: ${error instanceof Error ? error.message : "desconhecido"}`,
        href: "/automacoes/assistente",
      });
    } else {
      await prisma.assistantConversation.update({ where: { id: conversationId }, data: { failures } });
    }
  }
}
