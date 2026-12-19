import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { resolveContentAutomationActor } from "@/lib/content-automation-auth";
import { checkCaptionResult, parseCaptionResult, type CaptionInput } from "@/lib/caption-ai";

export const dynamic = "force-dynamic";

/**
 * Rotina entrega o texto: POST { captions: { LINKEDIN?, GOOGLE_BUSINESS?, YOUTUBE?, META? }, youtubeTitles: string[], youtubeTags: string[] }.
 * Se não passar nas regras → 422 { issues } (o pedido continua "escrevendo": corrija e mande de novo).
 * Desistir: POST { error: "motivo" }.
 */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const actor = await resolveContentAutomationActor(request);
  if (!actor || actor.actor !== "agent") return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  const found = await prisma.captionRequest.findUnique({ where: { id: params.id } });
  if (!found || found.agencyId !== actor.agencyId) return NextResponse.json({ error: "Pedido não encontrado." }, { status: 404 });
  if (found.status !== "writing") return NextResponse.json({ error: `Pedido não está em escrita (status ${found.status}).` }, { status: 409 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (typeof body?.error === "string" && body.error.trim()) {
    await prisma.captionRequest.update({ where: { id: found.id }, data: { status: "failed", error: body.error.trim().slice(0, 500) } });
    return NextResponse.json({ ok: true });
  }
  const input = found.input as unknown as CaptionInput;
  const result = parseCaptionResult(body);
  const issues = checkCaptionResult(input, result);
  if (issues.length) {
    await prisma.captionRequest.update({ where: { id: found.id }, data: { updatedAt: new Date() } });
    return NextResponse.json({ ok: false, issues }, { status: 422 });
  }
  const clean = { captions: Object.fromEntries(input.targets.map((g) => [g, result.captions[g]!.trim()])), youtubeTitles: input.youtubeTitles ? result.youtubeTitles.slice(0, 3) : [], youtubeTags: input.youtubeTitles ? result.youtubeTags.slice(0, 15) : [] };
  await prisma.captionRequest.update({ where: { id: found.id }, data: { status: "done", result: clean, error: null } });
  return NextResponse.json({ ok: true });
}
