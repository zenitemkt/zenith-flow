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
