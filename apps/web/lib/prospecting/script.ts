import type { ProspectObjection } from "./copy";

/**
 * Roteiro fixo da prospecção no WhatsApp:
 * 1. A equipe manda a saudação à mão ("Olá, {nome}! Tudo bem por aí? 😊").
 * 2. Qualquer resposta dispara, sem IA, a apresentação (mensagem 2) e, uns segundos depois, o gancho
 *    (mensagem 3), que termina com uma pergunta (mostrar trabalhos, ou o contato de quem decide).
 * 3. A resposta a essa pergunta é classificada (`classifyReply`): interesse vira lead aquecido pra equipe
 *    (Milena pausada, tag em Conversas, aviso aos sócios); "não" direto ganha uma despedida educada;
 *    objeção com motivo ganha um contorno (uma vez só); pedido pra parar sai sem mensagem.
 * Recusa clara já na resposta à saudação encerra sem mandar o roteiro (com despedida, exceto se pediu pra parar).
 */

/** Intervalo entre a mensagem 2 e a 3 (o Kevin pediu de 10 a 15 segundos). */
export const SCRIPT_GAP_MS = 12_000;

/** Horário comercial do roteiro (Brasília, UTC-3 o ano todo desde 2019). */
const OPEN_HOUR = 8;
const CLOSE_HOUR = 20;
const BRT_OFFSET_MS = 3 * 3_600_000;

/**
 * Quando a mensagem 2 sai: de 40 a 90 s depois da resposta, como alguém que viu e foi digitar. Fora do
 * horário comercial (antes das 8h ou a partir das 20h), segura até as 8h (+ até 30 min, pra não sair tudo junto).
 * `random` entre 0 e 1 (injetável nos testes).
 */
export function scriptSendAt(now: Date, random: () => number = Math.random): Date {
  if (inBusinessHours(now)) return new Date(now.getTime() + (40 + Math.round(random() * 50)) * 1000);
  return new Date(nextBusinessMoment(now).getTime() + Math.round(random() * 30) * 60_000);
}

/** O próprio instante, se for horário comercial; senão as próximas 8h de Brasília. */
export function nextBusinessMoment(at: Date): Date {
  if (inBusinessHours(at)) return at;
  const brt = new Date(at.getTime() - BRT_OFFSET_MS);
  const nextDay = brt.getUTCHours() >= CLOSE_HOUR ? 1 : 0;
  return new Date(Date.UTC(brt.getUTCFullYear(), brt.getUTCMonth(), brt.getUTCDate() + nextDay, OPEN_HOUR) + BRT_OFFSET_MS);
}

/** Lead aquecido sem resposta da equipe: lembrete depois de 15 min, só no horário comercial. */
export const WARM_NUDGE_MS = 15 * 60_000;

export function inBusinessHours(now: Date): boolean {
  const hour = new Date(now.getTime() - BRT_OFFSET_MS).getUTCHours();
  return hour >= OPEN_HOUR && hour < CLOSE_HOUR;
}

const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim();

/**
 * Recusa clara ("não tenho interesse", "me tira da lista"…). Usada na resposta à saudação, onde só
 * frase explícita segura o roteiro: "agora não posso" ou "quem é?" seguem normalmente.
 */
export function refusesContact(text: string): boolean {
  const t = normalize(text);
  return /\b(nao|n)\s+(tenho|temos|tem)\s+interesse\b|\bsem interesse\b|\bnao (quero|queremos|preciso|precisamos)\b|\b(pare|para|parem) de (me )?(mandar|enviar|chamar)\b|\bnao (me )?(mande|mandem|chame|chamem|envie)\b|\b(me )?(tira|tire|remove|remova|exclui|exclua)\b.*\b(lista|contato|numero)\b|\bdescadastr/.test(t);
}

/** Número errado: a pessoa nem é da empresa ("engano", "não conheço essa empresa", "ninguém com esse nome"). */
export function wrongNumber(text: string): boolean {
  const t = normalize(text);
  return /numero errado|numero (esta |ta )?trocado|\bengano\b|\bnao conhec(o|emos) (essa|esta|esse|este|nenhuma?|ninguem)\b|\bnao (e|eh|sou|somos|trabalho) (daqui|dai|nessa|nesta|dessa|desta|da|do|na|no) (empresa|escola|loja|clinica|estabelecimento|lugar)\b|\bninguem (com esse nome|chamad[ao])\b|\bnao tem (nenhuma?|ninguem) (\w+ ){0,3}(com esse nome|aqui)\b|\bnao tenho (nenhuma )?empresa\b|\bnumero (e|eh) (meu|pessoal|particular)\b/.test(t);
}

/** Pedido explícito pra parar de receber mensagem: sai sem mandar mais nada, nem despedida. */
export function wantsNoContact(text: string): boolean {
  const t = normalize(text);
  return /\b(pare|para|parem) de (me )?(mandar|enviar|chamar)\b|\bnao (me )?(mande|mandem|chame|chamem|envie)\b|\b(me )?(tira|tire|remove|remova|exclui|exclua)\b.*\b(lista|contato|numero)\b|\bdescadastr|\bbloque(ar|ei|io|ando)\b/.test(t);
}

/**
 * Resposta à mensagem 3 (ou ao contorno de objeção):
 * - positive: qualquer abertura (sim, dúvida, pergunta) → lead aquecido pra equipe;
 * - refusal: "não" direto, sem motivo → a Milena agradece e se despede;
 * - stop: pediu pra parar, xingou, debochou → sai sem mandar nada;
 * - objection: recusa com um motivo → a Milena contorna uma vez (PROSPECT_OBJECTION_REPLIES).
 */
export type ReplyVerdict = { kind: "positive" } | { kind: "engaged" } | { kind: "refusal" } | { kind: "stop" } | { kind: "objection"; objection: ProspectObjection };

/** Classificação sem IA (reserva se o Claude falhar). O motivo dito vale mais que o "não" que vem junto. */
export function classifyReplyByRules(text: string): ReplyVerdict {
  const t = normalize(text).replace(/[!.?,;:]+/g, " ").replace(/\s+/g, " ").trim();
  if (wantsNoContact(text)) return { kind: "stop" };
  const objection = (kind: ProspectObjection): ReplyVerdict => ({ kind: "objection", objection: kind });
  if (
    /\bja (tenho|temos|tem|possuo|possuimos)\b.*\b(agencia|empresa|alguem|quem|pessoa|profissional|funcionari|menin|rapaz|sobrinh|filh|parente|familia|freela|designer|social media|marketing)/.test(t) ||
    /\b(sobrinh|filh|parente|familia|esposa|marido|cunhad)\w* (que )?(faz|cuida)\b/.test(t)
  )
    return objection("provider");
  if (/\b(eu|nos|a gente) mesm[oa]s? (faco|faz|cuido|cuida|fazemos|cuidamos|posto|posta|postamos)\b|\bfaco (eu )?mesm[oa]\b/.test(t)) return objection("self");
  if (/\b(sem|nao tenho|nao temos|falta) (verba|dinheiro|grana|orcamento|condic)|\b(ta|esta|anda|tudo) (caro|apertad|dificil|fraco|parado)|\bnao (tenho|temos) como investir\b|\bcrise\b/.test(t)) return objection("budget");
  if (/\bindicac|\bboca a boca\b|\b(agenda|casa|movimento) (cheia|lotad|bom)|\bclientes? (suficiente|demais)\b/.test(t)) return objection("referral");
  if (refusesContact(text)) return { kind: "refusal" };
  if (/\b(agora|no momento|por enquanto|por agora|ainda) nao\b|\bnao (no|neste|nesse) momento\b|\bnao (e|eh) (o )?momento\b|\bmais (pra|para) frente\b|\bano que vem\b|\bsem tempo\b|\bnao tenho tempo\b/.test(t)) return objection("timing");
  if (/^(nao|n|nn|nope|negativo)( (obrigad[oa]|obg|valeu|vlw))?$/.test(t) || /\bnao (obrigad[oa]|obg|valeu)\b|\bdispenso\b/.test(t)) return { kind: "refusal" };
  if (/\b(tenho|temos) interesse\b|\b(quero|queremos|gostaria|bora|vamos) (sim|marcar|conversar|agendar|uma proposta|um orcamento|saber valores?)\b|\b(pode|podem) (me )?(ligar|chamar|mandar (a )?proposta)\b|\b(manda|envia) (a |uma )?(proposta|orcamento)\b/.test(t)) return { kind: "positive" };
  return { kind: "engaged" };
}

/** Rótulos que o Claude devolve. A ordem importa só pra desempate (o mais restritivo primeiro). */
const REPLY_LABELS: [string, ReplyVerdict][] = [
  ["PARAR", { kind: "stop" }],
  ["RECUSA", { kind: "refusal" }],
  ["OBJ_FORNECEDOR", { kind: "objection", objection: "provider" }],
  ["OBJ_PROPRIO", { kind: "objection", objection: "self" }],
  ["OBJ_VERBA", { kind: "objection", objection: "budget" }],
  ["OBJ_MOMENTO", { kind: "objection", objection: "timing" }],
  ["OBJ_INDICACAO", { kind: "objection", objection: "referral" }],
  ["OBJ_OUTRA", { kind: "objection", objection: "other" }],
  ["POSITIVO", { kind: "positive" }],
  ["CONVERSA", { kind: "engaged" }],
];

export function parseReplyLabel(text: string): ReplyVerdict | null {
  const upper = text.toUpperCase();
  return REPLY_LABELS.find(([label]) => new RegExp(`(^|[^A-Z_])${label}($|[^A-Z_])`).test(upper))?.[1] ?? null;
}

export const REPLY_PROMPT = `Você classifica a resposta de alguém de uma empresa a uma mensagem de prospecção no WhatsApp de uma agência de marketing (sites, redes sociais e anúncios). Leve em conta a pergunta que a agência fez, que vem junto.
Responda só com um rótulo:
POSITIVO: interesse claro em avançar: diz que tem interesse, quer conversar com a equipe, marcar reunião, receber proposta ou orçamento, pede pra ligar ("tenho interesse", "quero sim", "vamos conversar", "pode me ligar", "manda a proposta"). Um "sim"/"pode" só é POSITIVO se a pergunta da agência foi justamente se a pessoa quer conversar, marcar ou receber proposta.
CONVERSA: qualquer outra abertura que ainda não é decisão: dúvida, pergunta, curiosidade, resposta neutra ou sobre a empresa ("sou eu", "é comigo", "vou passar o contato", "quais oportunidades?", "como funciona?", "quanto custa?", "quem é você?", "me explica melhor", "temos site sim").
RECUSA: "não" direto, sem dar motivo ("não", "não, obrigado", "não tenho interesse", "não quero", "dispenso").
PARAR: pede pra não mandar mais mensagem, pra tirar da lista, ameaça bloquear, xinga ou debocha.
OBJ_FORNECEDOR: já tem quem faça (agência, freelancer, funcionário, parente, "uma empresa da família faz").
OBJ_PROPRIO: a própria pessoa ou a equipe já cuida da divulgação.
OBJ_VERBA: sem verba, sem dinheiro, momento financeiro difícil, acha caro.
OBJ_MOMENTO: agora não, não é o momento, sem tempo, mais pra frente.
OBJ_INDICACAO: os clientes vêm por indicação ou boca a boca, agenda cheia, não precisa de mais cliente.
OBJ_OUTRA: outra recusa que dá um motivo.
Se a pessoa diz "não tenho interesse" mas dá um motivo, use o rótulo do motivo (OBJ_...). Xingamento ou pedido pra parar é sempre PARAR.`;

/** Classifica com o Claude, com a pergunta que foi feita; sem chave, com erro ou fora do formato, cai na regra de texto. */
export async function classifyReply(reply: string, question: string | null, model: string): Promise<ReplyVerdict> {
  const fallback = classifyReplyByRules(reply);
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return fallback;
  try {
    const content = `${question ? `Pergunta da agência: """${question.slice(0, 1500)}"""\n` : ""}Resposta: """${reply.slice(0, 2000)}"""`;
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "x-zf-feature": "prospeccao_respostas", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 2000, output_config: { effort: "low" }, system: REPLY_PROMPT, messages: [{ role: "user", content }] }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(`Claude ${response.status}`);
    const text = (Array.isArray(data.content) ? data.content : [])
      .filter((b: { type?: string }) => b.type === "text")
      .map((b: { text?: string }) => String(b.text ?? ""))
      .join(" ")
      .toUpperCase();
    return parseReplyLabel(text) ?? fallback;
  } catch (error) {
    console.error("prospect_reply_classify_failed", error);
    return fallback;
  }
}
