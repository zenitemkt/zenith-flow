import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { requireSessionAndMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { expireCaptionRequest } from "@/lib/caption-ai";

export const dynamic = "force-dynamic";

/** A tela consulta o pedido até ficar pronto: { status, result?, error? }. */
export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  const found = await prisma.captionRequest.findUnique({ where: { id: params.id } });
  if (!found || found.agencyId !== membership.agencyId) return NextResponse.json({ error: "Pedido não encontrado." }, { status: 404 });
  const request = await expireCaptionRequest(found);
  return NextResponse.json({ status: request.status, result: request.status === "done" ? request.result : null, error: request.error });
}
