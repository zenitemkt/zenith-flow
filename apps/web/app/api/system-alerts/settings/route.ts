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
  let alertEmails: string[] | undefined;
  if (Array.isArray(body?.alertEmails)) {
    const list = (body.alertEmails as unknown[]).filter((e): e is string => typeof e === "string").map((e) => e.trim().toLowerCase()).filter(Boolean);
    const invalid = list.filter((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
    if (invalid.length) return NextResponse.json({ error: `E-mail inválido: ${invalid.join(", ")}` }, { status: 400 });
    alertEmails = Array.from(new Set(list)).slice(0, 20);
  }
  if (!disabledTypes && !notifyTypes && !notifyEmailTypes && !alertEmails) return NextResponse.json({ error: "Nada para salvar." }, { status: 400 });
  const update = { ...(disabledTypes ? { disabledTypes } : {}), ...(notifyTypes ? { notifyTypes } : {}), ...(notifyEmailTypes ? { notifyEmailTypes } : {}), ...(alertEmails ? { alertEmails } : {}) };
  await prisma.systemAlertSettings.upsert({
    where: { agencyId: membership.agencyId },
    create: { agencyId: membership.agencyId, ...update },
    update,
  });
  return NextResponse.json({ ok: true });
}
