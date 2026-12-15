import { prisma, type BlogArticleRequest } from "@zenite-mkt/db";
import { loadGithubRef } from "./content-automation-connection";
import { githubPutFile } from "./github-content";
import { approveAndPublishDraft } from "./blog-approve";

/**
 * Artigos extraordinários pedidos pela tela do Blog automático (2026-12-15).
 *
 * Quem pesquisa e escreve é a rotina "Zenite Hub - Artigo extraordinario (sob
 * demanda)", na assinatura do Claude (sem custo de API). O portal só:
 *  1. registra o pedido e avisa a rotina, gravando `blog-requests/<id>.json` no
 *     repositório do site (o push dispara a rotina pelo app do Claude no GitHub;
 *     sem esse disparo, a rotina passa uma vez por dia e pega o que estiver na fila);
 *  2. entrega o pedido à rotina (/api/admin/blog-requests/next) e liga o rascunho
 *     que ela devolve ao pedido;
 *  3. publica o rascunho na hora ou no horário agendado (cron de minuto em minuto, sem IA).
 *
 * Estados: queued -> writing -> drafted -> published | failed | canceled.
 */

export const ACTIVE_REQUEST_STATUSES = ["queued", "writing", "drafted"] as const;
/** A rotina leva minutos; se sumir no meio, o pedido não fica "escrevendo" pra sempre. */
const WRITING_TIMEOUT_MS = 3 * 60 * 60_000;
/** Sem disparo pelo GitHub, a rotina diária pega a fila; passou disso, algo está errado. */
const QUEUED_TIMEOUT_MS = 26 * 60 * 60_000;
const LOCK_MS = 6 * 60_000;
const PUBLISH_BUDGET_MS = 100_000;

/** Avisa a rotina: grava um arquivo pequeno no repositório do site (o push dispara a rotina). */
export async function notifyRoutine(request: Pick<BlogArticleRequest, "id" | "agencyId">): Promise<void> {
  const ref = await loadGithubRef(request.agencyId);
  await githubPutFile(
    ref,
    { path: `blog-requests/${request.id}.json`, content: JSON.stringify({ id: request.id, at: new Date().toISOString() }) + "\n" },
    `chore(blog): pedido de artigo extraordinário ${request.id}`,
  );
}

/** Entrega o pedido mais antigo da fila pra rotina e marca como "escrevendo". */
export async function takeNextRequest(agencyId: string) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const next = await prisma.blogArticleRequest.findFirst({ where: { agencyId, status: "queued" }, orderBy: { createdAt: "asc" } });
    if (!next) return null;
    const taken = await prisma.blogArticleRequest.updateMany({ where: { id: next.id, status: "queued" }, data: { status: "writing", error: null } });
    if (taken.count === 1) return next;
  }
  return null;
}

/** Publica o rascunho no site. */
async function publishRequest(request: BlogArticleRequest): Promise<void> {
  const draft = request.draftId ? await prisma.blogDraft.findUnique({ where: { id: request.draftId } }) : null;
  if (!draft) throw new Error("Rascunho do artigo não encontrado.");
  if (draft.status === "APPROVED") return; // alguém já aprovou pela tela
  const result = await approveAndPublishDraft(draft);
  if (!result.ok) throw new Error(result.error + (result.issues?.length ? `: ${result.issues.map((i) => i.message).join("; ")}` : ""));
}

/** Cron: publica o que venceu e encerra pedidos esquecidos. */
export async function processBlogArticleRequests(budgetMs: number): Promise<{ published: number; errors: string[] }> {
  const started = Date.now();
  const now = new Date();
  const errors: string[] = [];
  let published = 0;

  await prisma.blogArticleRequest.updateMany({
    where: { status: "writing", updatedAt: { lt: new Date(now.getTime() - WRITING_TIMEOUT_MS) } },
    data: { status: "failed", error: "A rotina não entregou o artigo. Clique em Tentar de novo." },
  });
  await prisma.blogArticleRequest.updateMany({
    where: { status: "queued", createdAt: { lt: new Date(now.getTime() - QUEUED_TIMEOUT_MS) } },
    data: { status: "failed", error: "A rotina não pegou o pedido. Confira se ela está ativa e clique em Tentar de novo." },
  });

  const due = await prisma.blogArticleRequest.findMany({
    where: { status: "drafted", OR: [{ publishAt: null }, { publishAt: { lte: now } }], AND: [{ OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] }] },
    orderBy: { createdAt: "asc" },
    take: 3,
  });
  for (const request of due) {
    if (budgetMs - (Date.now() - started) < PUBLISH_BUDGET_MS) break;
    const claimed = await prisma.blogArticleRequest.updateMany({
      where: { id: request.id, status: "drafted", OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date() } }] },
      data: { lockedUntil: new Date(Date.now() + LOCK_MS) },
    });
    if (claimed.count === 0) continue;
    try {
      await publishRequest(request);
      await prisma.blogArticleRequest.update({ where: { id: request.id }, data: { status: "published", error: null, lockedUntil: null } });
      published += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Falha ao publicar.";
      errors.push(`${request.id}: ${message}`);
      const attempts = request.attempts + 1;
      await prisma.blogArticleRequest.update({
        where: { id: request.id },
        data: { attempts, error: message.slice(0, 1000), lockedUntil: null, ...(attempts >= 3 ? { status: "failed" } : {}) },
      });
    }
  }
  return { published, errors };
}

/** Próximos horários de trabalho, pro "acordador" do cron de minuto em minuto. */
export async function nextBlogRequestWorkAt(): Promise<Date[]> {
  const active = await prisma.blogArticleRequest.findMany({
    where: { status: { in: [...ACTIVE_REQUEST_STATUSES] } },
    select: { status: true, publishAt: true, lockedUntil: true, createdAt: true, updatedAt: true },
  });
  return active.map((r) => {
    if (r.status === "queued") return new Date(r.createdAt.getTime() + QUEUED_TIMEOUT_MS);
    if (r.status === "writing") return new Date(r.updatedAt.getTime() + WRITING_TIMEOUT_MS);
    if (r.lockedUntil && r.lockedUntil.getTime() > Date.now()) return r.lockedUntil;
    return r.publishAt ?? new Date();
  });
}
