import { NextResponse } from "next/server";
import { resolveContentAutomationActor } from "@/lib/content-automation-auth";
import { CAPTION_RULES, takeNextCaptionRequest } from "@/lib/caption-ai";

export const dynamic = "force-dynamic";

/** Rotina de legendas pega o próximo pedido (já marcado como "escrevendo"), com as regras de escrita. */
export async function GET(request: Request) {
  const actor = await resolveContentAutomationActor(request);
  if (!actor || actor.actor !== "agent") return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  const next = await takeNextCaptionRequest(actor.agencyId);
  if (!next) return NextResponse.json({ request: null });
  return NextResponse.json({ request: { id: next.id, input: next.input }, rules: CAPTION_RULES });
}
