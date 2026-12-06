import { NextResponse } from "next/server";
import { createCampaign } from "@/lib/prospecting-v2/campaigns";
import { requireTeam } from "../guard";

/** Nova campanha da Prospecção V2 (nicho + cidades + oferta). */
export async function POST(request: Request) {
  const auth = await requireTeam();
  if ("denied" in auth) return auth.denied;
  const result = await createCampaign(auth.agencyId, await request.json().catch(() => null), auth.userId);
  return "error" in result ? NextResponse.json({ error: result.error }, { status: result.status ?? 400 }) : NextResponse.json(result.value, { status: 201 });
}
