import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { requireSessionAndMembership } from "@/lib/session";
import { SYSTEM_ALERT_TYPES } from "@/lib/system-alerts";

/** Liga/desliga tipos de alerta e marca quais avisam no WhatsApp/e-mail. Corpo: { disabledTypes?: string[]; notifyTypes?: string[] (WhatsApp); notifyEmailTypes?: string[] }. */
export async function PUT(request: Request) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const body = await request.json().catch(() => null);
  const pick = (value: unknown, valid: Set<string>) => (Array.isArray(value) ? (value as unknown[]).filter((t): t is string => typeof t === "string" && valid.has(t)) : undefined);
  const disabledTypes = pick(body?.disabledTypes, new Set<string>(SYSTEM_ALERT_TYPES.map((t) => t.id)));
  // Só tipos que viram alerta de verdade (com chave) podem avisar fora do portal.
  const notifiable = new Set<string>(SYSTEM_ALERT_TYPES.filter((t) => t.prefixes.length).map((t) => t.id));
  const notifyTypes = pick(body?.notifyTypes, notifiable);
  const notifyEmailTypes = pick(body?.notifyEmailTypes, notifiable);
  if (!disabledTypes && !notifyTypes && !notifyEmailTypes) return NextResponse.json({ error: "Nada para salvar." }, { status: 400 });
  const update = { ...(disabledTypes ? { disabledTypes } : {}), ...(notifyTypes ? { notifyTypes } : {}), ...(notifyEmailTypes ? { notifyEmailTypes } : {}) };
  await prisma.systemAlertSettings.upsert({
    where: { agencyId: membership.agencyId },
    create: { agencyId: membership.agencyId, ...update },
    update,
  });
  return NextResponse.json({ ok: true });
}
