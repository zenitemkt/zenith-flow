import { NextResponse } from "next/server";
import { setProspectDiscarded } from "@/lib/prospecting-v2/campaigns";
import { markOutcome, resolveStep, setInstagram } from "@/lib/prospecting-v2/outreach";
import { setDecisionMaker } from "@/lib/prospecting-v2/enrich";
import { markNotNow } from "@/lib/prospecting-v2/conversation";
import type { ManualStep } from "@/lib/prospecting-v2/cadence";
import { requireTeam } from "../../guard";

/**
 * Ações numa empresa da Prospecção V2: descartar/voltar, etapa da fila ("✓ Enviado"/"Pular"), Instagram,
 * marcar que respondeu ou que pediu pra sair.
 */
export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const auth = await requireTeam();
  if ("denied" in auth) return auth.denied;
  const body = await request.json().catch(() => null);
  const action = body?.action;
  let result: { error: string; status?: number } | object;
  if (action === "discard" || action === "restore") result = await setProspectDiscarded(auth.agencyId, params.id, action === "discard", auth.userId);
  else if (action === "step") result = await resolveStep(auth.agencyId, params.id, body?.step as ManualStep, body?.result, auth.userId);
  else if (action === "decision_maker") result = await setDecisionMaker(auth.agencyId, params.id, { name: body?.name ?? "", role: body?.role ?? "" }, auth.userId);
  else if (action === "instagram") result = await setInstagram(auth.agencyId, params.id, body?.value ?? null, auth.userId);
  else if (action === "replied") result = await markOutcome(auth.agencyId, params.id, "replied", "manual", auth.userId);
  else if (action === "not_now") result = await markNotNow(auth.agencyId, params.id, body?.days, auth.userId);
  else if (action === "opt_out") result = await markOutcome(auth.agencyId, params.id, "opt_out", "manual", auth.userId);
  else return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
  return "error" in result ? NextResponse.json({ error: result.error }, { status: (result as { status?: number }).status ?? 400 }) : NextResponse.json({ ok: true });
}
