import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { requireSessionAndMembership } from "@/lib/session";
import { canManageIntegrations } from "@/lib/rbac";
import { notifyRoutine } from "@/lib/blog-extraordinary";

/** Ações num pedido de artigo extraordinário: "retry" (falhou) ou "cancel" (ainda não publicado). */
export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  if (!canManageIntegrations(membership.role)) return NextResponse.json({ error: "Apenas administradores." }, { status: 403 });

  const item = await prisma.blogArticleRequest.findFirst({ where: { id: params.id, agencyId: membership.agencyId } });
  if (!item) return NextResponse.json({ error: "Pedido não encontrado." }, { status: 404 });
  const body = await request.json().catch(() => null);

  if (body?.action === "retry") {
    if (item.status !== "failed") return NextResponse.json({ error: "Só pedidos com falha podem ser tentados de novo." }, { status: 400 });
    // Com rascunho pronto, só tenta publicar de novo; sem rascunho, volta pra fila da rotina.
    const status = item.draftId ? "drafted" : "queued";
    await prisma.blogArticleRequest.update({ where: { id: item.id }, data: { status, attempts: 0, error: null, lockedUntil: null } });
    if (status === "queued") await notifyRoutine(item).catch((error) => console.error("blog_request_notify", error));
    return NextResponse.json({ ok: true });
  }

  if (body?.action === "cancel") {
    if (item.status === "published" || item.status === "canceled") return NextResponse.json({ error: "Este pedido não pode mais ser cancelado." }, { status: 400 });
    await prisma.$transaction([
      prisma.blogArticleRequest.update({ where: { id: item.id }, data: { status: "canceled", lockedUntil: null } }),
      ...(item.draftId ? [prisma.blogDraft.updateMany({ where: { id: item.draftId, status: "PENDING" }, data: { status: "REJECTED", reviewNote: "Pedido extraordinário cancelado.", reviewedAt: new Date() } })] : []),
    ]);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
}
