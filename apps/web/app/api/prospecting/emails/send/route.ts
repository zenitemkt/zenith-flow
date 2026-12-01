import { NextResponse } from "next/server";
import { requireSessionAndMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { sendProspectEmails, type EmailTarget } from "@/lib/prospecting/outreach";

export const maxDuration = 300;

const segmentOf = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 80) : null);
const targetsOf = (v: unknown): EmailTarget[] => (Array.isArray(v) ? v.filter((t): t is EmailTarget => t === "company" || t === "owner") : []);
const idOf = (v: unknown) => (typeof v === "string" ? v : undefined);

/** Botões da aba E-mail: só proprietários, só empresa (e-mail do Google) ou os dois. */
export async function POST(request: Request) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe." }, { status: 403 });
  const body = await request.json().catch(() => null);
  try {
    return NextResponse.json(
      await sendProspectEmails(membership.agencyId, {
        targets: targetsOf(body?.targets),
        templateIds: { owner: idOf(body?.templateIds?.owner), company: idOf(body?.templateIds?.company) },
        segment: segmentOf(body?.segment),
      }),
    );
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não foi possível enviar." }, { status: 400 });
  }
}
