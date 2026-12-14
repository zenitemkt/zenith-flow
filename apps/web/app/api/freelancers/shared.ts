import { getServerSession, getCurrentMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";

export async function teamMembership() {
  const session = await getServerSession();
  if (!session) return null;
  const membership = await getCurrentMembership(session.user.id);
  return membership && !isClientRole(membership.role) ? membership : null;
}

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/** Campos do cadastro de freelancer vindos do formulário. */
export function parseFreelancer(body: Record<string, unknown> | null) {
  return {
    name: text(body?.name, 120),
    specialty: text(body?.specialty, 120),
    phone: text(body?.phone, 40),
    email: text(body?.email, 160),
    pixKey: text(body?.pixKey, 160),
    rate: text(body?.rate, 120),
    portfolioUrl: text(body?.portfolioUrl, 300),
    notes: text(body?.notes, 2000),
    active: body?.active === false ? false : true,
  };
}
