import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { canManageIntegrations } from "@/lib/rbac";
import { requireSessionAndMembership } from "@/lib/session";
import { resolveContentAutomationActor } from "@/lib/content-automation-auth";
import { approveAndPublishDraft } from "@/lib/blog-approve";

interface RouteParams {
  params: { id: string };
}

/**
 * Único caminho que publica de verdade — por um humano pela tela de
 * aprovação OU pela própria rotina agendada (decisão revisada em
 * 2026-10-22: publicação diária passa a ser automática, sem revisão
 * humana prévia; mesma autenticação dupla das demais rotas de
 * automação de conteúdo). Revalida antes de publicar (o rascunho pode
 * ter sido editado desde a criação) e commita no repositório do site
 * via GitHub Contents API.
 */
export async function POST(request: Request, { params }: RouteParams) {
  const actor = await resolveContentAutomationActor(request);
  if (!actor) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  if (actor.actor === "admin") {
    const { membership } = await requireSessionAndMembership();
    if (!membership || !canManageIntegrations(membership.role)) {
      return NextResponse.json({ error: "Apenas administradores podem aprovar publicações." }, { status: 403 });
    }
  }

  const draft = await prisma.blogDraft.findFirst({ where: { id: params.id, agencyId: actor.agencyId } });
  if (!draft) return NextResponse.json({ error: "Rascunho não encontrado." }, { status: 404 });
  if (draft.status !== "PENDING") {
    return NextResponse.json({ error: "Só rascunhos pendentes podem ser aprovados." }, { status: 400 });
  }

  // Seção 5 do Blueprint: publicação automática é configurável por agência —
  // se desligada, só um admin (sessão) aprova; o agente recebe erro e deixa
  // o rascunho pendente pra revisão manual.
  if (actor.actor === "agent") {
    const agency = await prisma.agency.findUnique({ where: { id: actor.agencyId }, select: { blogAutoPublish: true } });
    if (agency && !agency.blogAutoPublish) {
      return NextResponse.json(
        { error: "Esta agência exige aprovação manual antes de publicar — o rascunho fica pendente até um administrador aprovar pela tela." },
        { status: 403 },
      );
    }
  }

  const body = await request.json().catch(() => ({}) as Record<string, unknown>);
  const bodyRelated = Array.isArray(body?.related) ? body.related.filter((item: unknown): item is string => typeof item === "string").slice(0, 3) : [];
  const bodyFaq = Array.isArray(body?.faq)
    ? (body.faq as unknown[])
        .filter((item): item is { q: string; a: string } => typeof item === "object" && item !== null && typeof (item as any).q === "string" && typeof (item as any).a === "string")
        .slice(0, 8)
    : [];
  // Sem related/faq no corpo, cai pro que o próprio agente já sugeriu na criação (seção 1.2) — evita uma segunda rodada de geração pra quem aprova sem reabrir o rascunho.
  const result = await approveAndPublishDraft(draft, {
    related: bodyRelated,
    faq: bodyFaq,
    coverSearchTerm: typeof body?.coverSearchTerm === "string" ? body.coverSearchTerm : undefined,
  });
  if (!result.ok) return NextResponse.json({ error: result.error, ...(result.issues ? { issues: result.issues } : {}) }, { status: result.status });
  return NextResponse.json({ ok: true, commitPaths: result.commitPaths });
}
