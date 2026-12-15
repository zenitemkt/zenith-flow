import { prisma, type BlogDraft } from "@zenite-mkt/db";
import { loadGithubRef, listExistingBlogSlugs } from "./content-automation-connection";
import { validateBlogDraft, type ValidationIssue } from "./blog-validation";
import { publishBlogDraft } from "./blog-publish";

export type ApproveResult =
  | { ok: true; commitPaths: string[] }
  | { ok: false; status: number; error: string; issues?: ValidationIssue[] };

/**
 * Revalida e publica um rascunho pendente (commit no repositório do site) e
 * marca como APPROVED. Usado pela rota de aprovação (humano ou rotina) e pelos
 * artigos extraordinários pedidos pela tela.
 */
export async function approveAndPublishDraft(
  draft: BlogDraft,
  overrides: { related?: string[]; faq?: Array<{ q: string; a: string }>; coverSearchTerm?: string } = {},
): Promise<ApproveResult> {
  const related = overrides.related?.length ? overrides.related : Array.isArray(draft.suggestedRelated) ? (draft.suggestedRelated as string[]) : [];
  const faq = overrides.faq?.length ? overrides.faq : Array.isArray(draft.suggestedFaq) ? (draft.suggestedFaq as { q: string; a: string }[]) : [];
  const coverSearchTerm = overrides.coverSearchTerm?.trim() || draft.suggestedCoverSearchTerm || draft.focusKeyword || draft.title;

  let ref;
  try {
    ref = await loadGithubRef(draft.agencyId);
  } catch (error) {
    return { ok: false, status: 400, error: error instanceof Error ? error.message : "Conexão não configurada." };
  }

  const existingSlugs = await listExistingBlogSlugs(ref);
  const issues = validateBlogDraft({
    slug: draft.slug,
    title: draft.title,
    excerpt: draft.excerpt,
    content: draft.content,
    seoTitle: draft.seoTitle ?? draft.title,
    focusKeyword: draft.focusKeyword,
    category: draft.category,
    cover: draft.cover,
    existingSlugs,
    isRefresh: draft.origin === "refresh",
  });
  if (issues.length > 0) return { ok: false, status: 422, error: "Rascunho não passa mais na validação mecânica — ajuste antes de aprovar.", issues };
  if (related.length === 0) return { ok: false, status: 400, error: "Informe 1 a 3 slugs relacionados (campo related)." };
  if (faq.length < 3) return { ok: false, status: 400, error: "Informe pelo menos 3 perguntas de FAQ." };

  try {
    const result = await publishBlogDraft(ref, { draft, coverSearchTerm, related, faq });
    await prisma.blogDraft.update({ where: { id: draft.id }, data: { status: "APPROVED", reviewedAt: new Date() } });
    return { ok: true, commitPaths: result.commitPaths };
  } catch (error) {
    return { ok: false, status: 502, error: error instanceof Error ? error.message : "Falha ao publicar." };
  }
}
