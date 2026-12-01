import { NextResponse } from "next/server";
import { requireSessionAndMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { exportProspectEmails, type EmailTarget } from "@/lib/prospecting/outreach";

const segmentOf = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 80) : null);

/** Lista de e-mails da rotina de hoje (pra colar no CCO). Quem sai na lista conta como contatado por e-mail. */
export async function POST(request: Request) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const targets: EmailTarget[] = (Array.isArray(body?.targets) ? (body.targets as unknown[]) : []).filter((t): t is EmailTarget => t === "company" || t === "owner");
  if (!targets.length) return NextResponse.json({ error: "Escolha de quem exportar." }, { status: 400 });
  return NextResponse.json(await exportProspectEmails(membership.agencyId, targets, segmentOf(body?.segment), session.user.id));
}
