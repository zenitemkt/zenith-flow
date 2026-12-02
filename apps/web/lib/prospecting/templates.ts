import {
  DEFAULT_EMAIL_STEPS,
  DEFAULT_WHATSAPP_FOLLOW_UP,
  DEFAULT_WHATSAPP_OPENER,
  DEFAULT_WHATSAPP_RECEPTION,
  DEFAULT_WHATSAPP_SECOND,
  DEFAULT_WHATSAPP_THIRD,
  DEFAULT_WHATSAPP_THIRD_GENERAL,
  DEFAULT_WHATSAPP_THIRD_SOCIAL,
  type ProspectPain,
} from "./copy";
import { sanitizeEmailHtml, textToEmailHtml } from "./email-html";

/**
 * Modelos salvos de mensagem da prospecção (tabela `prospect_template`). Sem imports de servidor:
 * usado pelas telas (editor) e pelas rotas. O modelo "padrão" (id `default`) não fica no banco:
 * sai dos textos padrão; ao salvar com o disquete vira um modelo de verdade.
 */

export type TemplateChannel = "whatsapp" | "email";
/** WhatsApp: imagem com o texto de legenda, ou imagem e depois o texto em outra mensagem. */
export type ImageMode = "caption" | "separate";
export const DEFAULT_TEMPLATE_ID = "default";

export interface TemplateAttachment {
  key: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

export interface ProspectTemplateData {
  id: string;
  channel: TemplateChannel;
  name: string;
  segment: string | null;
  subject: string;
  followUpSubject: string;
  body: string;
  /** WhatsApp: mensagens 2 (apresentação) e 3 (gancho), que o sistema manda quando a pessoa responde a saudação. */
  secondBody: string;
  /** Mensagem 3 por dor: sem site, sem Instagram, geral; e a da recepção (número do Google Maps). */
  thirdBody: string;
  thirdSocialBody: string;
  thirdGeneralBody: string;
  receptionBody: string;
  followUpBody: string;
  imageKey: string | null;
  imageMode: ImageMode;
  attachments: TemplateAttachment[];
}

export const MAX_ATTACHMENTS = 5;
/** Soma dos anexos de um e-mail: provedores recusam acima de ~25MB e e-mail pesado cai no spam. */
export const MAX_ATTACHMENTS_BYTES = 10 * 1024 * 1024;

export function defaultTemplate(channel: TemplateChannel): ProspectTemplateData {
  const [first, reminder] = DEFAULT_EMAIL_STEPS;
  return {
    id: DEFAULT_TEMPLATE_ID,
    channel,
    name: "Padrão",
    segment: null,
    subject: channel === "email" ? first!.subject : "",
    followUpSubject: channel === "email" ? reminder!.subject : "",
    body: channel === "email" ? textToEmailHtml(first!.body) : DEFAULT_WHATSAPP_OPENER,
    secondBody: channel === "email" ? "" : DEFAULT_WHATSAPP_SECOND,
    thirdBody: channel === "email" ? "" : DEFAULT_WHATSAPP_THIRD,
    thirdSocialBody: channel === "email" ? "" : DEFAULT_WHATSAPP_THIRD_SOCIAL,
    thirdGeneralBody: channel === "email" ? "" : DEFAULT_WHATSAPP_THIRD_GENERAL,
    receptionBody: channel === "email" ? "" : DEFAULT_WHATSAPP_RECEPTION,
    followUpBody: channel === "email" ? textToEmailHtml(reminder!.body) : DEFAULT_WHATSAPP_FOLLOW_UP,
    imageKey: null,
    imageMode: "caption",
    attachments: [],
  };
}

const str = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** Valida o que veio do editor. Devolve erro em português ou os dados prontos pra gravar. */
export function parseTemplateInput(channel: TemplateChannel, input: unknown, agencyId: string): { error: string } | { data: Omit<ProspectTemplateData, "id" | "channel"> } {
  const o = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const name = str(o.name, 60);
  if (!name) return { error: "Dê um nome ao modelo (ex.: o nicho)." };
  const segment = str(o.segment, 80) || null;
  const keyPrefix = `${agencyId}/prospecting/`;

  if (channel === "whatsapp") {
    const body = str(o.body, 2000);
    if (!body) return { error: "Escreva a primeira mensagem." };
    const secondBody = str(o.secondBody, 2000);
    if (!secondBody) return { error: "Escreva a mensagem 2 (apresentação que sai quando a pessoa responder)." };
    const third = {
      thirdBody: str(o.thirdBody, 2000),
      thirdSocialBody: str(o.thirdSocialBody, 2000),
      thirdGeneralBody: str(o.thirdGeneralBody, 2000),
      receptionBody: str(o.receptionBody, 2000),
    };
    const imageKey = typeof o.imageKey === "string" && o.imageKey.startsWith(keyPrefix) ? o.imageKey : null;
    return {
      data: { name, segment, subject: "", followUpSubject: "", body, secondBody, ...third, followUpBody: str(o.followUpBody, 2000), imageKey, imageMode: o.imageMode === "separate" ? "separate" : "caption", attachments: [] },
    };
  }

  const subject = str(o.subject, 150);
  const body = sanitizeEmailHtml(str(o.body, 50_000));
  if (!subject || !body) return { error: "Preencha o assunto e o texto do primeiro e-mail." };
  const attachments = (Array.isArray(o.attachments) ? o.attachments : [])
    .map((a) => (a && typeof a === "object" ? (a as Record<string, unknown>) : {}))
    .filter((a) => typeof a.key === "string" && a.key.startsWith(keyPrefix))
    .map((a) => ({ key: a.key as string, fileName: str(a.fileName, 120) || "anexo", contentType: str(a.contentType, 100) || "application/octet-stream", sizeBytes: Math.max(0, Number(a.sizeBytes) || 0) }))
    .slice(0, MAX_ATTACHMENTS);
  if (attachments.reduce((sum, a) => sum + a.sizeBytes, 0) > MAX_ATTACHMENTS_BYTES) return { error: "Os anexos passam de 10MB. Tire algum ou use um link." };
  return {
    data: {
      name,
      segment,
      subject,
      followUpSubject: str(o.followUpSubject, 150),
      body,
      secondBody: "",
      thirdBody: "",
      thirdSocialBody: "",
      thirdGeneralBody: "",
      receptionBody: "",
      followUpBody: sanitizeEmailHtml(str(o.followUpBody, 50_000)),
      imageKey: null,
      imageMode: "caption",
      attachments,
    },
  };
}

/** Linha do banco → dados do modelo. */
export function toTemplateData(row: {
  id: string;
  channel: string;
  name: string;
  segment: string | null;
  subject: string | null;
  followUpSubject: string | null;
  body: string;
  secondBody: string | null;
  thirdBody: string | null;
  thirdSocialBody: string | null;
  thirdGeneralBody: string | null;
  receptionBody: string | null;
  followUpBody: string | null;
  imageKey: string | null;
  imageMode: string | null;
  attachments: unknown;
}): ProspectTemplateData {
  return {
    id: row.id,
    channel: row.channel === "email" ? "email" : "whatsapp",
    name: row.name,
    segment: row.segment,
    subject: row.subject ?? "",
    followUpSubject: row.followUpSubject ?? "",
    body: row.body,
    // Modelo salvo antes da mensagem 2 existir: usa o texto padrão até alguém editar.
    secondBody: row.secondBody?.trim() || (row.channel === "email" ? "" : DEFAULT_WHATSAPP_SECOND),
    // Mensagem 3 vazia de propósito = só a apresentação; nula (modelo antigo) = texto padrão.
    thirdBody: row.thirdBody ?? (row.channel === "email" ? "" : DEFAULT_WHATSAPP_THIRD),
    thirdSocialBody: row.thirdSocialBody ?? (row.channel === "email" ? "" : DEFAULT_WHATSAPP_THIRD_SOCIAL),
    thirdGeneralBody: row.thirdGeneralBody ?? (row.channel === "email" ? "" : DEFAULT_WHATSAPP_THIRD_GENERAL),
    receptionBody: row.receptionBody ?? (row.channel === "email" ? "" : DEFAULT_WHATSAPP_RECEPTION),
    followUpBody: row.followUpBody ?? "",
    imageKey: row.imageKey,
    imageMode: row.imageMode === "separate" ? "separate" : "caption",
    attachments: Array.isArray(row.attachments) ? (row.attachments as TemplateAttachment[]) : [],
  };
}

/** Modelo que vem selecionado: o do nicho escolhido; senão o primeiro salvo; senão o padrão. */
export function pickTemplate(templates: ProspectTemplateData[], segment: string | null): ProspectTemplateData | undefined {
  return (segment ? templates.find((t) => t.segment === segment) : undefined) ?? templates[0];
}

/** Endereço público da imagem/anexo (a rota confere o prefixo da chave e devolve o arquivo). */
export const prospectMediaPath = (key: string) => `/api/public/prospect-media?k=${encodeURIComponent(key)}`;

/** Qual mensagem 3 vai pra quem: recepção (número do Maps) tem a sua; o dono recebe a da dor da empresa. */
export function thirdMessageFor(template: ProspectTemplateData, pain: ProspectPain | "reception"): string {
  if (pain === "reception") return template.receptionBody;
  if (pain === "social") return template.thirdSocialBody;
  if (pain === "general") return template.thirdGeneralBody;
  return template.thirdBody;
}
