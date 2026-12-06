import { NextResponse } from "next/server";
import { startCampaignSearch } from "@/lib/prospecting-v2/search";
import { requireTeam } from "../../../guard";

export const maxDuration = 60;

/** Dispara a busca da campanha no Google Maps (uma execução por cidade; o resultado chega via /search/check). */
export async function POST(_request: Request, { params }: { params: { id: string } }) {
  const auth = await requireTeam();
  if ("denied" in auth) return auth.denied;
  try {
    return NextResponse.json(await startCampaignSearch(auth.agencyId, params.id, auth.userId));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não foi possível iniciar a busca." }, { status: 400 });
  }
}
