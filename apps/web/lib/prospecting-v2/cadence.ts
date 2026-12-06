import { fillName, firstName } from "@/lib/prospecting/copy";

/**
 * Cadência da Prospecção V2 (regras puras, sem banco):
 *  D0 WhatsApp (manual, fila do dia) → D+1 Direct (manual) → D+3 e-mail (automático) → D+7 último toque
 *  no WhatsApp (manual). Os dias contam a partir do dia em que o WhatsApp foi resolvido (enviado ou pulado),
 *  pra nunca sair duas mensagens no mesmo dia quando a fila atrasa. Resposta em qualquer canal para tudo.
 */

export type ManualStep = "whatsapp" | "direct" | "last_touch";
export type CadenceStep = ManualStep | "email";

export const STEP_OFFSET: Record<Exclude<CadenceStep, "whatsapp">, number> = { direct: 1, email: 3, last_touch: 7 };
export const STEP_LABEL: Record<CadenceStep, string> = { whatsapp: "WhatsApp (D0)", direct: "Direct (D1)", email: "E-mail (D3)", last_touch: "Último toque (D7)" };

/**
 * Empresas planejadas por dia na cadência. Não é trava: passando disso o usuário confirma ("além do
 * planejado") e adiciona mais, em blocos ao longo do dia, até o teto de segurança.
 */
export const DAILY_START_LIMIT = 25;
/** Teto de segurança por dia, mesmo confirmando (evita erro de digitação no "Quantas"). */
export const DAILY_START_HARD_CAP = 100;

/** Quantas ainda cabem hoje: até o planejado, ou até o teto quando o usuário confirmou passar dele. */
export function startRoom(startedToday: number, beyondPlanned: boolean): number {
  return Math.max(0, (beyondPlanned ? DAILY_START_HARD_CAP : DAILY_START_LIMIT) - startedToday);
}
/** E-mails da V2 por dia (contador próprio, separado do limite da V1). */
export const DAILY_EMAIL_LIMIT = 50;

export const STAGE_LABEL: Record<string, string> = {
  novo: "Na lista",
  em_cadencia: "Em cadência",
  respondeu: "Respondeu",
  sem_resposta: "Sem resposta",
  saiu: "Pediu pra sair",
  agora_nao: "Agora não",
  descartado: "Descartada",
};

// ---------------------------------------------------------------- "agora não" (fatia 4)

/** "Agora não" volta pra lista entre 60 e 90 dias; sem prazo combinado, 75. */
export const RETURN_DAYS = { min: 60, max: 90, default: 75 } as const;

export function returnDays(input: unknown): number {
  const n = typeof input === "number" ? input : typeof input === "string" ? Number(input) : NaN;
  if (!Number.isFinite(n)) return RETURN_DAYS.default;
  return Math.min(RETURN_DAYS.max, Math.max(RETURN_DAYS.min, Math.round(n)));
}

/** Gancho da nova abordagem de quem pediu "agora não" (entra no {gancho} do WhatsApp). */
export const RETURN_HOOK = "Da outra vez você me pediu pra voltar a falar mais pra frente, então estou passando de novo.";

export interface OutreachBriefInput {
  company: string;
  city: string;
  segment: string;
  campaign: string;
  offer: string;
  decisionMaker: string | null;
  decisionMakerRole: string | null;
  talkingTo: string;
  diagnosis: string;
  hook: string | null;
  sentSteps: string[];
}

/** Contexto da V2 para a Milena: só fatos coletados, sem inventar nada. */
export function outreachBrief(b: OutreachBriefInput): string {
  return [
    `Empresa: ${b.company} (${b.segment} em ${b.city.split(",")[0]!.trim()}).`,
    `Campanha: ${b.campaign}. Oferta que levamos: ${b.offer.replace(/[.\s]+$/, "")}.`,
    b.decisionMaker ? `Quem decide (fonte pública): ${b.decisionMaker}${b.decisionMakerRole ? `, ${b.decisionMakerRole}` : ""}. Quem está respondendo: ${b.talkingTo}.` : `Não sabemos o nome de quem decide. Quem está respondendo: ${b.talkingTo}.`,
    b.diagnosis ? `O que vimos na presença online da empresa (pode citar, com tato):\n${b.diagnosis}` : "Não temos diagnóstico da presença online desta empresa.",
    b.hook ? `Frase de abertura usada: ${b.hook}` : "",
    b.sentSteps.length ? `Contatos que já fizemos: ${b.sentSteps.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export interface CadenceState {
  phone: string | null;
  email: string | null;
  whatsappAt: Date | null;
  whatsappSkipped: boolean;
  directAt: Date | null;
  directSkipped: boolean;
  emailAt: Date | null;
  emailSkipped: boolean;
  lastTouchAt: Date | null;
  lastTouchSkipped: boolean;
}

/** "AAAA-MM-DD" de Brasília. */
export const dayKey = (d: Date) => new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);

export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Dia em que a cadência começou a contar (WhatsApp resolvido); nulo enquanto o D0 está na fila. */
export function anchorDay(p: CadenceState): string | null {
  return p.whatsappAt ? dayKey(p.whatsappAt) : null;
}

/** O último toque só faz sentido se o primeiro WhatsApp saiu de verdade. */
const lastTouchApplies = (p: CadenceState) => Boolean(p.phone && p.whatsappAt && !p.whatsappSkipped);

export interface DueStep {
  step: ManualStep;
  dueDay: string;
  late: boolean;
}

/** Próxima etapa manual da empresa que já venceu (hoje ou antes), ou nulo. Uma por vez, na ordem. */
export function manualStepDue(p: CadenceState, startedDay: string, today: string): DueStep | null {
  if (!p.whatsappAt) return { step: "whatsapp", dueDay: startedDay, late: startedDay < today };
  const anchor = anchorDay(p)!;
  if (!p.directAt) {
    const dueDay = addDays(anchor, STEP_OFFSET.direct);
    return dueDay <= today ? { step: "direct", dueDay, late: dueDay < today } : null;
  }
  if (!p.lastTouchAt && lastTouchApplies(p)) {
    const dueDay = addDays(anchor, STEP_OFFSET.last_touch);
    return dueDay <= today ? { step: "last_touch", dueDay, late: dueDay < today } : null;
  }
  return null;
}

/** E-mail do D+3 já venceu e ainda não saiu (só com o WhatsApp resolvido). */
export function emailDue(p: CadenceState, today: string): boolean {
  const anchor = anchorDay(p);
  return Boolean(anchor && !p.emailAt && p.email && addDays(anchor, STEP_OFFSET.email) <= today);
}

/** Todas as etapas resolvidas (enviadas, puladas ou que não se aplicam). */
export function cadenceFinished(p: CadenceState): boolean {
  if (!p.whatsappAt || !p.directAt) return false;
  if (!p.emailAt && p.email) return false;
  if (!p.lastTouchAt && lastTouchApplies(p)) return false;
  return true;
}

/** Normaliza o Instagram informado (@perfil, URL ou só o nome) para o nome do perfil, ou nulo. */
export function parseInstagram(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let v = value.trim();
  const url = v.match(/instagram\.com\/([^/?#\s]+)/i);
  if (url) v = url[1]!;
  v = v.replace(/^@+/, "").trim();
  return /^[A-Za-z0-9._]{1,30}$/.test(v) ? v.toLowerCase() : null;
}

/** Celular brasileiro (o fixo pode ter WhatsApp Business, então só vira aviso na fila). */
export const isMobilePhone = (phone: string | null | undefined) => Boolean(phone && (/^55\d{2}9\d{8}$/.test(phone) || /^55\d{2}[6-9]\d{7}$/.test(phone)));

// ---------------------------------------------------------------- textos

export const DEFAULT_TEXTS = {
  whatsappBody:
    "Olá, {nome}! Tudo bem? 😊\nAqui é da {agencia}, agência de marketing da região.\n{gancho}\nPensei numa ideia para a {empresa}: {oferta}.\nPosso te mandar em 2 minutinhos como ficaria pra vocês?",
  directBody: "Oi, {nome}! Tudo bem? Vi o perfil da {empresa} e pensei numa ideia: {oferta}. Te chamei no WhatsApp também. Posso te explicar por aqui?",
  emailSubject: "Uma ideia para a {empresa}",
  emailBody:
    "Olá, {nome}!\n\nSou da {agencia}, agência de marketing da região. Tentei falar com vocês nos últimos dias e resolvi escrever por aqui também.\n\nPensei numa ideia para a {empresa}: {oferta}.\n\nOlhando a presença de vocês na internet, vi alguns pontos que dá pra melhorar rápido:\n{diagnostico}\n\nSe fizer sentido, é só responder este e-mail que eu mostro em 15 minutos como ficaria para vocês.\n\nAbraço,\nEquipe {agencia}",
  lastTouchBody: "Oi, {nome}! Vou encerrar por aqui pra não incomodar. Se fizer sentido conversar sobre {oferta}, é só me chamar. Abraço! 😊",
} as const;

export type TextKey = keyof typeof DEFAULT_TEXTS;
export const TEXT_KEYS = Object.keys(DEFAULT_TEXTS) as TextKey[];
export const TEXT_LIMITS: Record<TextKey, number> = { whatsappBody: 1000, directBody: 1000, emailSubject: 150, emailBody: 5000, lastTouchBody: 1000 };

export function parseTextsInput(input: unknown): { error: string } | { data: Partial<Record<TextKey, string | null>> } {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const data: Partial<Record<TextKey, string | null>> = {};
  for (const key of TEXT_KEYS) {
    if (!(key in body)) continue;
    const value = body[key];
    if (value === null || value === "") {
      data[key] = null; // volta ao padrão
      continue;
    }
    if (typeof value !== "string") return { error: "Texto inválido." };
    const text = value.replace(/\r\n/g, "\n").trim();
    if (text.length > TEXT_LIMITS[key]) return { error: `Texto longo demais (máximo ${TEXT_LIMITS[key]} caracteres).` };
    data[key] = text || null;
  }
  return { data };
}

export interface TextContext {
  company: string;
  city: string;
  segment: string;
  offer: string;
  agency: string;
  personName?: string | null;
  /** Frase de abertura da IA ({gancho}) e tópicos do mini-diagnóstico ({diagnostico}). */
  hook?: string | null;
  diagnosis?: string | null;
}

/** Sem valor, some a linha do {gancho} e o parágrafo inteiro do {diagnostico} (que costuma ter uma frase de introdução). */
function dropWhenEmpty(text: string, key: string, value: string, scope: "line" | "paragraph"): string {
  if (value) return text.replaceAll(`{${key}}`, value);
  const sep = scope === "line" ? "\n" : "\n\n";
  return text
    .split(sep)
    .filter((part) => !part.includes(`{${key}}`))
    .join(sep);
}

/** Troca as variáveis. Sem nome da pessoa, "Olá, {nome}!" vira "Olá!"; sem gancho ou diagnóstico, o trecho some. */
export function renderText(template: string, ctx: TextContext): string {
  let text = dropWhenEmpty(template, "gancho", ctx.hook?.trim().replace(/\s+/g, " ") ?? "", "line");
  text = dropWhenEmpty(text, "diagnostico", ctx.diagnosis?.trim() ?? "", "paragraph");
  return fillName(text, firstName(ctx.personName))
    .replaceAll("{empresa}", ctx.company)
    .replaceAll("{cidade}", ctx.city.split(",")[0]!.trim())
    .replaceAll("{nicho}", ctx.segment)
    .replaceAll("{oferta}", ctx.offer.replace(/[.\s]+$/, ""))
    .replaceAll("{agencia}", ctx.agency)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function textFor(campaign: Partial<Record<TextKey, string | null>>, key: TextKey): string {
  return campaign[key]?.trim() || DEFAULT_TEXTS[key];
}
