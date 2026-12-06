import { NextResponse } from "next/server";
import { enrichBatch } from "@/lib/prospecting-v2/enrich";
import { requireTeam } from "../guard";

// Cada empresa abre o site, a Receita, o Instagram e chama a IA: lotes pequenos, a tela repete até acabar.
export const maxDuration = 60;

/** Enriquecer empresas "Na lista": ids escolhidos ou as próximas da campanha ainda não enriquecidas. */
export async function POST(request: Request) {
  const auth = await requireTeam();
  if ("denied" in auth) return auth.denied;
  const body = await request.json().catch(() => null);
  const result = await enrichBatch(auth.agencyId, { ids: body?.ids, campaignId: typeof body?.campaignId === "string" ? body.campaignId : undefined }, auth.userId);
  return NextResponse.json(result);
}
