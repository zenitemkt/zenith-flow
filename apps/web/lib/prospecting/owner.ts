/**
 * Dados do proprietário digitados à mão (consulta do CNPJ em base pública). Puro: valida e normaliza
 * o que veio da tela. Telefone sai em dígitos com 55 (mesmo formato do `Prospect.phone`).
 */

export interface OwnerInput {
  cnpj: string | null;
  ownerName: string | null;
  ownerPhone: string | null;
  ownerEmail: string | null;
}

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

export function normalizeBrPhone(raw: string): string | null {
  let digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("0")) digits = digits.replace(/^0+/, "");
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  return /^55\d{10,11}$/.test(digits) ? digits : null;
}

export function formatCnpj(raw: string): string | null {
  const d = raw.replace(/\D/g, "");
  if (d.length !== 14) return null;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function parseOwnerInput(input: unknown): { error: string } | { data: OwnerInput } {
  const o = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const cnpjRaw = str(o.cnpj);
  const phoneRaw = str(o.ownerPhone);
  const emailRaw = str(o.ownerEmail).toLowerCase();
  const cnpj = cnpjRaw ? formatCnpj(cnpjRaw) : null;
  if (cnpjRaw && !cnpj) return { error: "CNPJ precisa ter 14 números." };
  const ownerPhone = phoneRaw ? normalizeBrPhone(phoneRaw) : null;
  if (phoneRaw && !ownerPhone) return { error: "Telefone do proprietário inválido. Use DDD + número, ex.: (19) 99999-8888." };
  if (emailRaw && !EMAIL_RE.test(emailRaw)) return { error: "E-mail do proprietário inválido." };
  return { data: { cnpj, ownerName: str(o.ownerName).slice(0, 120) || null, ownerPhone, ownerEmail: emailRaw.slice(0, 200) || null } };
}
