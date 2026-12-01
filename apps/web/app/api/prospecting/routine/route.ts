import { NextResponse } from "next/server";
import { requireSessionAndMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { fillDailyRoutine } from "@/lib/prospecting/outreach";

const segmentOf = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 80) : null);

/** Monta/completa a Rotina do dia (maior nota primeiro). `extra` puxa além do tamanho configurado. */
export async function POST(request: Request) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const extra = Number(body?.extra);
  const result = await fillDailyRoutine(membership.agencyId, new Date(), segmentOf(body?.segment), Number.isFinite(extra) ? extra : 0);
  return NextResponse.json(result);
}
