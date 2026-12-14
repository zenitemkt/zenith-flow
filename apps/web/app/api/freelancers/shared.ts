import { getServerSession, getCurrentMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { parsePortfolioLinks } from "@/lib/freelancers";

export async function teamMembership() {
  const session = await getServerSession();
  if (!session) return null;
  const membership = await getCurrentMembership(session.user.id);
  return membership && !isClientRole(membership.role) ? membership : null;
}

export const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/** "R$ 1.234,56", "1234.5", 1234.56 → centavos. */
export function toCents(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return Math.round(v * 100);
  if (typeof v !== "string" || !v.trim()) return null;
  const clean = v.replace(/[^\d,.-]/g, "");
  const normalized = clean.includes(",") ? clean.replace(/\./g, "").replace(",", ".") : clean;
  const n = Number(normalized);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

export function toDate(v: unknown): Date | null {
  if (typeof v !== "string" || !v) return null;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T12:00:00-03:00` : v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Campos do cadastro de freelancer vindos do formulário. */
export function parseFreelancer(body: Record<string, unknown> | null) {
  return {
    name: text(body?.name, 120),
    specialty: text(body?.specialty, 160),
    phone: text(body?.phone, 40),
    email: text(body?.email, 160),
    pixKey: text(body?.pixKey, 160),
    rate: text(body?.rate, 120),
    portfolioLinks: parsePortfolioLinks(body?.portfolioLinks) as unknown as object[],
    notes: text(body?.notes, 4000),
    city: text(body?.city, 80),
    document: text(body?.document, 40),
    source: text(body?.source, 80),
    active: body?.active === true,
    favorite: body?.favorite === true,
  };
}
