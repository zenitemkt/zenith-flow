import { NextResponse } from "next/server";
import { requireSessionAndMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { markWhatsappSent } from "@/lib/prospecting/outreach";

/** "Já enviei" (primeiro contato ou follow-up), pro número da recepção (Maps) ou do proprietário. */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe." }, { status: 403 });
  const body = await request.json().catch(() => null);
  try {
    await markWhatsappSent(membership.agencyId, params.id, {
      target: body?.target === "owner" ? "owner" : "maps",
      step: body?.step === "followup" ? "followup" : "first",
      templateId: typeof body?.templateId === "string" ? body.templateId : null,
      text: typeof body?.text === "string" ? body.text : null,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não foi possível registrar." }, { status: 400 });
  }
}
