import { NextResponse } from "next/server";
import { startCadence } from "@/lib/prospecting-v2/outreach";
import { requireTeam } from "../guard";

/** Coloca empresas na cadência: por id (selecionadas) ou as N melhores da lista (opcionalmente de uma campanha). */
export async function POST(request: Request) {
  const auth = await requireTeam();
  if ("denied" in auth) return auth.denied;
  const body = await request.json().catch(() => null);
  const result = await startCadence(auth.agencyId, { ids: body?.ids, campaignId: typeof body?.campaignId === "string" ? body.campaignId : undefined, best: body?.best }, auth.userId);
  return "error" in result ? NextResponse.json({ error: result.error }, { status: result.status ?? 400 }) : NextResponse.json(result);
}
