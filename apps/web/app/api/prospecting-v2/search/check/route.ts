import { NextResponse } from "next/server";
import { checkCampaignSearches } from "@/lib/prospecting-v2/search";
import { requireTeam } from "../../guard";

export const maxDuration = 60;

/** A tela chama enquanto há busca em andamento: importa o que já terminou no Apify. */
export async function POST() {
  const auth = await requireTeam();
  if ("denied" in auth) return auth.denied;
  try {
    return NextResponse.json(await checkCampaignSearches(auth.agencyId));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não foi possível conferir a busca." }, { status: 400 });
  }
}
