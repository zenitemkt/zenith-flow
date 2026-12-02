import { DEFAULT_WHATSAPP_FOLLOW_UP, DEFAULT_WHATSAPP_OPENER } from "./copy";

export type AutoSearch = "off" | "weekly" | "daily";
const AUTO_SEARCH: AutoSearch[] = ["off", "weekly", "daily"];

/** Configuração da prospecção automática da agência (fica em `ProspectingSettings.config`). */
export interface ProspectingConfig {
  /** Nichos buscados no Google Maps (ex.: "clínica odontológica"). */
  segments: string[];
  /** Cidades (ex.: "Americana, SP"). Cada segmento é buscado em cada cidade. */
  cities: string[];
  /** Máximo de empresas por combinação segmento + cidade em cada busca. */
  maxPerSearch: number;
  /** Quantas empresas entram por dia na Rotina do dia (as de maior nota primeiro). */
  routineSize: number;
  /** Teto de envios por dia (WhatsApp conta recepção e proprietário; e-mail conta os dois também). */
  dailyLimits: { whatsapp: number; email: number };
  /** Busca automática no Google Maps (rotina das 7h): cada busca é cobrada no Apify. */
  autoSearch: AutoSearch;
  /** Texto do modelo "Padrão" de WhatsApp (os modelos salvos ficam em `prospect_template`). */
  whatsappOpener: string;
  whatsappFollowUp: string;
  /** E-mails saem só pelos botões da aba E-mail (sem envio automático). */
  email: {
    /** Remetente (domínio verificado no Resend). Vazio = remetente padrão do sistema. */
    fromEmail: string;
    /** Endereço que recebe as respostas. Se for um endereço de recebimento do Resend, o sistema lê a resposta sozinho. */
    replyTo: string;
    /** Caixa da equipe pra onde as respostas recebidas pelo sistema são encaminhadas. */
    forwardTo: string;
  };
}

/** Lembrete por e-mail e follow-up manual no WhatsApp: 3 dias depois do primeiro contato, pra quem não respondeu. */
export const EMAIL_FOLLOW_UP_DAYS = 3;
export const WHATSAPP_FOLLOW_UP_DAYS = 3;

export const DEFAULT_PROSPECTING_CONFIG: ProspectingConfig = {
  segments: [],
  cities: ["Americana, SP"],
  maxPerSearch: 30,
  routineSize: 30,
  dailyLimits: { whatsapp: 60, email: 100 },
  autoSearch: "off",
  whatsappOpener: DEFAULT_WHATSAPP_OPENER,
  whatsappFollowUp: DEFAULT_WHATSAPP_FOLLOW_UP,
  email: { fromEmail: "", replyTo: "", forwardTo: "" },
};

const MAX_ITEMS = 10;
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const clamp = (value: unknown, min: number, max: number, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};
const cleanList = (value: unknown, fallback: string[]) =>
  Array.isArray(value)
    ? [...new Set(value.filter((v): v is string => typeof v === "string").map((v) => v.trim()).filter(Boolean))].slice(0, MAX_ITEMS).map((v) => v.slice(0, 80))
    : fallback;
const text = (value: unknown, max: number, fallback: string) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : fallback);
const email = (value: unknown) => (typeof value === "string" && EMAIL_RE.test(value.trim()) ? value.trim() : "");
/** Remetente: aceita `email@dominio` ou `Nome <email@dominio>` / `"Nome" <email@dominio>` (formato aceito pelo Resend). */
const sender = (value: unknown) => {
  if (typeof value !== "string") return "";
  const v = value.trim();
  if (EMAIL_RE.test(v)) return v;
  const m = /^"?([^"<>]{1,60}?)"?\s*<([^<>]+)>$/.exec(v);
  const addr = m?.[2]?.trim() ?? "";
  if (!EMAIL_RE.test(addr)) return "";
  const name = (m?.[1] ?? "").trim().replace(/"/g, "");
  return name ? `"${name}" <${addr}>` : addr;
};
const obj = (value: unknown) => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});

export function mergeProspectingConfig(stored: unknown): ProspectingConfig {
  const s = obj(stored);
  const limits = obj(s.dailyLimits);
  const mail = obj(s.email);
  const d = DEFAULT_PROSPECTING_CONFIG;
  return {
    segments: cleanList(s.segments, d.segments),
    cities: cleanList(s.cities, d.cities),
    maxPerSearch: clamp(s.maxPerSearch, 5, 100, d.maxPerSearch),
    routineSize: clamp(s.routineSize, 1, 100, d.routineSize),
    dailyLimits: { whatsapp: clamp(limits.whatsapp, 0, 200, d.dailyLimits.whatsapp), email: clamp(limits.email, 0, 500, d.dailyLimits.email) },
    autoSearch: AUTO_SEARCH.includes(s.autoSearch as AutoSearch) ? (s.autoSearch as AutoSearch) : d.autoSearch,
    whatsappOpener: text(s.whatsappOpener, 1000, d.whatsappOpener),
    whatsappFollowUp: text(s.whatsappFollowUp, 1000, d.whatsappFollowUp),
    email: {
      fromEmail: sender(mail.fromEmail),
      replyTo: email(mail.replyTo),
      forwardTo: email(mail.forwardTo),
    },
  };
}
