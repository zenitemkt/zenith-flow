import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { resolveContentAutomationActor } from "@/lib/content-automation-auth";

/** A rotina avisa que não conseguiu escrever o artigo (o motivo aparece na tela). */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const actor = await resolveContentAutomationActor(request);
  if (!actor) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  const body = await request.json().catch(() => null);
  const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 1000) : "A rotina não conseguiu escrever o artigo.";
  const updated = await prisma.blogArticleRequest.updateMany({
    where: { id: params.id, agencyId: actor.agencyId, status: { in: ["queued", "writing"] } },
    data: { status: "failed", error: reason },
  });
  if (updated.count === 0) return NextResponse.json({ error: "Pedido não encontrado ou já encerrado." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
