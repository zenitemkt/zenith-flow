import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { sendDueEmails } from "@/lib/prospecting-v2/outreach";
import { requireTeam } from "../../guard";

export const maxDuration = 60;

/** "Enviar agora" os e-mails do D+3 que já venceram (o cron das 9h faz o mesmo sozinho nos dias úteis). */
export async function POST() {
  const auth = await requireTeam();
  if ("denied" in auth) return auth.denied;
  try {
    const result = await sendDueEmails(auth.agencyId);
    await prisma.auditLog.create({ data: { agencyId: auth.agencyId, actorUserId: auth.userId, actorType: "user", action: "outreach.email.manual_run", resourceType: "outreach_prospect", metadata: { ...result } } });
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não foi possível enviar." }, { status: 400 });
  }
}
