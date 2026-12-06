import { NextResponse } from "next/server";
import { updateCampaign } from "@/lib/prospecting-v2/campaigns";
import { requireTeam } from "../../guard";

/** Edita a campanha ou muda a situação (ativa, pausada, arquivada). */
export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const auth = await requireTeam();
  if ("denied" in auth) return auth.denied;
  const result = await updateCampaign(auth.agencyId, params.id, await request.json().catch(() => null), auth.userId);
  return "error" in result ? NextResponse.json({ error: result.error }, { status: result.status ?? 400 }) : NextResponse.json(result.value);
}
