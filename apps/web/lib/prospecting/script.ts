/**
 * Roteiro fixo da prospecção no WhatsApp:
 * 1. A equipe manda a saudação à mão ("Olá, {nome}! Tudo bem por aí? 😊").
 * 2. Qualquer resposta dispara, sem IA, a apresentação (mensagem 2) e, uns segundos depois, o gancho
 *    (mensagem 3), que termina perguntando se pode explicar melhor.
 * 3. A resposta a essa pergunta é classificada: negativa desqualifica; qualquer outra coisa é lead
 *    aquecido e vai pra equipe (Milena pausada, tag em Conversas, aviso aos sócios).
 * Recusa clara já na resposta à saudação desqualifica sem mandar o roteiro.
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

/**
 * Resposta negativa à pergunta da mensagem 3, sem IA (reserva se a classificação falhar).
 * Mais ampla que `refusesContact`: aqui "não", "agora não" e "já tenho" também contam.
 */
export function negativeAnswer(text: string): boolean {
  const t = normalize(text).replace(/[!.?,;:]+/g, " ").replace(/\s+/g, " ").trim();
  if (refusesContact(text)) return true;
  if (/^(nao|n|nn|nope|negativo)( (obrigad[oa]|obg|valeu|vlw))?$/.test(t)) return true;
  return /\b(agora|no momento|por enquanto|por agora) nao\b|\bnao (no|neste|nesse) momento\b|\bnao (e|eh) (o )?momento\b|\bja (tenho|temos)\b|\bnao (obrigad[oa]|obg|valeu)\b|\bdispenso\b|\bnao tenho (tempo|como|condic)/.test(t);
}

export type InterestVerdict = "positive" | "negative";

export const INTEREST_PROMPT = `Você classifica a resposta de um dono de empresa a uma mensagem de prospecção no WhatsApp. A agência perguntou se podia explicar melhor como funciona o trabalho dela (sites, redes sociais e anúncios).
Responda só com uma palavra: NEGATIVO ou POSITIVO.
NEGATIVO: recusa ou desinteresse de qualquer jeito ("não", "não, obrigado", "agora não", "não é o momento", "já tenho agência", "já tenho quem faça", "sem verba", pedir pra parar, xingar, debochar).
POSITIVO: qualquer outra coisa ("sim", "pode", "quero saber", "como funciona?", "quanto custa?", "quem é você?", dúvida, pergunta, pedido de mais informação, áudio transcrito com interesse).`;

/** Classifica com o Claude; sem chave ou com erro, cai na regra de texto. */
export async function classifyInterest(reply: string, model: string): Promise<InterestVerdict> {
  const fallback: InterestVerdict = negativeAnswer(reply) ? "negative" : "positive";
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return fallback;
  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 2000, output_config: { effort: "low" }, system: INTEREST_PROMPT, messages: [{ role: "user", content: `Resposta: """${reply.slice(0, 2000)}"""` }] }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(`Claude ${response.status}`);
    const text = (Array.isArray(data.content) ? data.content : [])
      .filter((b: { type?: string }) => b.type === "text")
      .map((b: { text?: string }) => String(b.text ?? ""))
      .join(" ")
      .toUpperCase();
    if (text.includes("NEGATIVO")) return "negative";
    if (text.includes("POSITIVO")) return "positive";
    return fallback;
  } catch (error) {
    console.error("prospect_interest_classify_failed", error);
    return fallback;
  }
}
