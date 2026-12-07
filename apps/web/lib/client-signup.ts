/**
 * Autocadastro de cliente (2026-12-08). A equipe gera um link /cadastro/{token} depois da reunião, o cliente preenche e um
 * admin confere na Carteira: abre o "Novo cliente" já preenchido, ajusta o que quiser e cria. Nada vira cliente sem aprovação.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "@zenite-mkt/db";
import { CHECKOUT_BASE_URL } from "@/lib/start-checkout";

export const SIGNUP_SOCIALS = ["instagram", "facebook", "tiktok", "youtube", "linkedin", "site"] as const;
export type SignupSocial = (typeof SIGNUP_SOCIALS)[number];

export interface ClientSignupForm {
  company: string;
  document: string;
  segment: string;
  city: string;
  email: string;
  phone: string;
  whatsapp: string;
  responsavelNome: string;
  responsavelEmail: string;
  responsavelTelefone: string;
  socials: Partial<Record<SignupSocial, string>>;
  notes: string;
  paymentDay: number | null;
}

export const signupUrl = (token: string) => `${CHECKOUT_BASE_URL}/cadastro/${token}`;

export async function createClientSignup(agencyId: string, userId: string | null) {
  const signup = await prisma.clientSignup.create({ data: { token: randomBytes(9).toString("base64url"), agencyId, createdById: userId } });
  return { id: signup.id, url: signupUrl(signup.token) };
}

/** Dia do mês 1–31, ou null. */
export function readPaymentDay(v: unknown): number | null {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= 31 ? n : null;
}

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseSignupForm(raw: unknown): { form: ClientSignupForm } | { error: string } {
  const b = (raw ?? {}) as Record<string, unknown>;
  const s = (b.socials ?? {}) as Record<string, unknown>;
  const form: ClientSignupForm = {
    company: str(b.company),
    document: str(b.document, 30),
    segment: str(b.segment),
    city: str(b.city),
    email: str(b.email).toLowerCase(),
    phone: str(b.phone, 30),
    whatsapp: str(b.whatsapp, 30),
    responsavelNome: str(b.responsavelNome),
    responsavelEmail: str(b.responsavelEmail).toLowerCase(),
    responsavelTelefone: str(b.responsavelTelefone, 30),
    socials: Object.fromEntries(SIGNUP_SOCIALS.map((k) => [k, str(s[k])]).filter(([, v]) => v)),
    notes: str(b.notes, 2000),
    paymentDay: readPaymentDay(b.paymentDay),
  };
  if (!form.company) return { error: "Informe o nome da empresa." };
  if (!form.segment) return { error: "Informe o segmento da empresa." };
  if (!form.responsavelNome) return { error: "Informe o nome do responsável." };
  if (!EMAIL.test(form.responsavelEmail)) return { error: "Informe um e-mail válido do responsável." };
  if (form.responsavelTelefone.replace(/\D/g, "").length < 10) return { error: "Informe o telefone do responsável com DDD." };
  if (!form.paymentDay) return { error: "Escolha o melhor dia para pagamento." };
  if (form.email && !EMAIL.test(form.email)) return { error: "O e-mail da empresa parece inválido." };
  return { form };
}
