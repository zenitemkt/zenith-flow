import { NextResponse } from "next/server";
import { resolveContentAutomationActor } from "@/lib/content-automation-auth";
import { takeNextRequest } from "@/lib/blog-extraordinary";

export const dynamic = "force-dynamic";

/** Rotina dos artigos extraordinários pega o próximo pedido da fila (já fica marcado como "escrevendo"). */
export async function GET(request: Request) {
  const actor = await resolveContentAutomationActor(request);
  if (!actor) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  const next = await takeNextRequest(actor.agencyId);
  if (!next) return NextResponse.json({ request: null });
  return NextResponse.json({
    request: {
      id: next.id,
      author: next.author,
      brief: next.brief,
      referenceLinks: Array.isArray(next.referenceLinks) ? next.referenceLinks : [],
      publishAt: next.publishAt ? next.publishAt.toISOString() : null,
    },
  });
}
