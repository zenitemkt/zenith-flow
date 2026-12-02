import type { Prospect, ProspectTemperature } from "@zenite-mkt/db";

/** Peças comuns da tela de prospecção (servidor e cliente). */

export const CARD = "rounded-xl border border-[#E4E7EC] bg-white p-4";
export const FIELD = "w-full rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 text-sm text-[#101828] outline-none focus:border-[#FF2B00]";
export const LABEL = "flex flex-col gap-1 text-xs font-medium text-[#344054]";
export const BTN = "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[#D0D5DD] bg-white px-3 text-xs font-semibold text-[#344054] hover:bg-[#F9FAFB] disabled:opacity-60";
export const BTN_PRIMARY = "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#FF2B00] px-4 text-xs font-semibold text-white hover:bg-[#E62700] disabled:opacity-60";

export const TEMPS: { id: ProspectTemperature; label: string; className: string }[] = [
  { id: "QUENTE", label: "Quente", className: "bg-[#FEF3F2] text-[#B42318]" },
  { id: "MORNO", label: "Morno", className: "bg-[#FFFAEB] text-[#B54708]" },
  { id: "FRIO", label: "Frio", className: "bg-[#EFF8FF] text-[#175CD3]" },
];
export const tempOf = (t: ProspectTemperature) => TEMPS.find((x) => x.id === t)!;

export const dateShort = (d: Date | string) => new Date(d).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });

export function formatPhone(digits: string | null) {
  if (!digits) return "—";
  const m = digits.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : digits;
}

/** Celular (dá pra chamar no WhatsApp). Mesma regra de `isMobileBr`, sem importar código de servidor. */
export const isMobile = (phone: string | null | undefined) => Boolean(phone && (/^55\d{2}9\d{8}$/.test(phone) || /^55\d{2}[6-9]\d{7}$/.test(phone)));

/** Empresa como as telas cliente recebem (datas em ISO). */
export interface ClientProspect {
  id: string;
  name: string;
  segment: string;
  city: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  mapsUrl: string | null;
  rating: number | null;
  reviewCount: number | null;
  score: number;
  temperature: ProspectTemperature;
  status: Prospect["status"];
  optOut: boolean;
  cnpj: string | null;
  ownerName: string | null;
  ownerPhone: string | null;
  ownerEmail: string | null;
  hasInstagram: boolean | null;
  whatsappSentAt: string | null;
  whatsappFollowUpAt: string | null;
  ownerWhatsappSentAt: string | null;
  ownerWhatsappFollowUpAt: string | null;
  emailStep: number;
  ownerEmailStep: number;
  emailExportedAt: string | null;
  ownerEmailExportedAt: string | null;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function toClientProspect(p: Prospect): ClientProspect {
  return {
    id: p.id,
    name: p.name,
    segment: p.segment,
    city: p.city,
    phone: p.phone,
    email: p.email,
    website: p.website,
    mapsUrl: p.mapsUrl,
    rating: p.rating,
    reviewCount: p.reviewCount,
    score: p.score,
    temperature: p.temperature,
    status: p.status,
    optOut: p.optOut,
    cnpj: p.cnpj,
    ownerName: p.ownerName,
    ownerPhone: p.ownerPhone,
    ownerEmail: p.ownerEmail,
    hasInstagram: p.hasInstagram,
    whatsappSentAt: iso(p.whatsappSentAt),
    whatsappFollowUpAt: iso(p.whatsappFollowUpAt),
    ownerWhatsappSentAt: iso(p.ownerWhatsappSentAt),
    ownerWhatsappFollowUpAt: iso(p.ownerWhatsappFollowUpAt),
    emailStep: p.emailStep,
    ownerEmailStep: p.ownerEmailStep,
    emailExportedAt: iso(p.emailExportedAt),
    ownerEmailExportedAt: iso(p.ownerEmailExportedAt),
  };
}

/** Resumo do que já foi feito com a empresa (coluna Contato e linha da rotina). */
export function contactSummary(p: ClientProspect, bot = false): string[] {
  return [
    p.ownerWhatsappSentAt ? `WhatsApp dono ${dateShort(p.ownerWhatsappSentAt)}${p.ownerWhatsappFollowUpAt ? " + follow-up" : ""}` : null,
    p.whatsappSentAt ? `WhatsApp Maps ${dateShort(p.whatsappSentAt)}${p.whatsappFollowUpAt ? " + follow-up" : ""}` : null,
    p.ownerEmailExportedAt ? "E-mail dono (lista)" : p.ownerEmailStep > 0 ? `E-mail dono ${p.ownerEmailStep}/2` : null,
    p.emailExportedAt ? "E-mail empresa (lista)" : p.emailStep > 0 ? `E-mail empresa ${p.emailStep}/2` : null,
    bot ? "Robô de atendimento" : p.optOut ? "Saiu da lista" : null,
  ].filter((v): v is string => Boolean(v));
}

export async function postJson(url: string, body: unknown, method = "POST"): Promise<{ ok: boolean; data: Record<string, unknown> | null }> {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: res.ok, data: await res.json().catch(() => null) };
}
