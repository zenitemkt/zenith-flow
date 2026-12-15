import { readFileSync } from "node:fs";
import path from "node:path";
import { prisma, type BlogArticleRequest } from "@zenite-mkt/db";
import { loadGithubRef, listExistingBlogSlugs, loadExistingBlogTopics } from "./content-automation-connection";
import { VALID_BLOG_CATEGORIES, VALID_COVER_KEYS, validateBlogDraft, type ValidationIssue } from "./blog-validation";
import { approveAndPublishDraft } from "./blog-approve";
import { githubGetFile } from "./github-content";

/**
 * Artigos extraordinários pedidos pela tela do Blog automático (2026-12-15).
 *
 * Cada pedido anda em passos curtos, um por vez, pra caber no limite de 300s
 * das funções da Vercel: pesquisa na web -> escrita (com validação mecânica e
 * até 2 correções) -> publicação (na hora ou no horário agendado). Quem empurra
 * é o próprio pedido (logo depois de criado) e o cron de minuto em minuto.
 */

const MODEL = "claude-opus-5-5";
const MAX_FAILURES = 3;
const LOCK_MS = 6 * 60_000;
/** Tempo mínimo de sobra pra começar cada passo (senão espera a próxima chamada). */
const STEP_BUDGET_MS = { research: 170_000, write: 170_000, publish: 100_000 } as const;

export const ACTIVE_REQUEST_STATUSES = ["queued", "researched", "drafted"] as const;

type Block = Record<string, unknown> & { type: string };
type ClaudeResponse = { content: Block[]; stop_reason: string };

async function callClaude(body: Record<string, unknown>, timeoutMs: number): Promise<ClaudeResponse> {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) throw new Error("Chave da Claude (ANTHROPIC_API_KEY) não configurada.");
  const send = async (withFallback: boolean) => {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
        ...(withFallback ? { "anthropic-beta": "server-side-fallback-2026-07-01" } : {}),
      },
      // Fallback do servidor: se o modelo recusar por engano, a própria API refaz em outro modelo.
      body: JSON.stringify({ model: MODEL, ...body, ...(withFallback ? { fallbacks: "default" } : {}) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await response.json().catch(() => null);
    return { response, data };
  };
  let { response, data } = await send(true);
  // Se a conta não aceitar o fallback do servidor, segue sem ele em vez de travar o pedido.
  if (response.status === 400 && JSON.stringify(data ?? "").toLowerCase().includes("fallback")) ({ response, data } = await send(false));
  if (!response.ok) throw new Error(`Claude ${response.status}: ${JSON.stringify(data?.error ?? data).slice(0, 300)}`);
  if (data.stop_reason === "refusal") throw new Error("O modelo recusou escrever sobre esse tema.");
  return data as ClaudeResponse;
}

const textOf = (content: Block[]) => content.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("\n").trim();

function referenceLinksOf(request: BlogArticleRequest): string[] {
  return Array.isArray(request.referenceLinks) ? (request.referenceLinks as unknown[]).filter((u): u is string => typeof u === "string") : [];
}

/** Passo 1: pesquisa de verdade na web (busca + leitura das páginas, incluindo os links dados). */
async function researchStep(request: BlogArticleRequest, timeoutMs: number): Promise<string> {
  const links = referenceLinksOf(request);
  const system = `Você é o pesquisador de um blog de marketing digital brasileiro (Zenite Hub). Sua tarefa é levantar fatos verificados para um artigo, não escrevê-lo.
- Use web_search para achar fontes oficiais e confiáveis (órgãos de governo, documentação oficial das plataformas, imprensa de referência, pesquisas reconhecidas) e web_fetch para abrir e ler cada página que for usar.
- Abra primeiro os links de referência enviados pelo pedido, quando houver.
- Nunca invente número, data, nome ou URL. Fato sem página aberta que o comprove não entra.
- Responda em português do Brasil, em texto corrido organizado assim:
  1. RESUMO DO TEMA (3 a 5 linhas)
  2. FATOS (lista; cada fato com número/data exatos e a URL de onde saiu)
  3. CONTAS E EXEMPLOS (se o tema envolver valores, mostre o cálculo passo a passo com os números das fontes)
  4. FONTES CONFIRMADAS (lista "- [Título](URL) — Instituição/Autor, Ano", só páginas que você abriu com sucesso; mínimo 3)`;
  const user = `Tema pedido (orientação de quem encomendou o artigo):\n${request.brief}\n\n${links.length ? `Links de referência para abrir e usar:\n${links.map((u) => `- ${u}`).join("\n")}` : "Sem links de referência: encontre as fontes você mesmo."}`;
  const messages: Array<{ role: string; content: unknown }> = [{ role: "user", content: user }];
  const started = Date.now();
  for (let round = 0; round < 4; round += 1) {
    const data = await callClaude(
      {
        max_tokens: 16000,
        output_config: { effort: "medium" },
        system,
        tools: [
          { type: "web_search_20260318", name: "web_search", max_uses: 8 },
          { type: "web_fetch_20260318", name: "web_fetch", max_uses: 10 },
        ],
        messages,
      },
      Math.max(20_000, timeoutMs - (Date.now() - started)),
    );
    // Turno longo de ferramenta do servidor: a API pausa e a gente devolve pra ela continuar.
    if (data.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: data.content });
      continue;
    }
    const notes = textOf(data.content);
    if (notes.length < 300) throw new Error("A pesquisa voltou vazia. Tente de novo ou mande links de referência.");
    return notes;
  }
  throw new Error("A pesquisa não terminou a tempo.");
}

const ARTICLE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["slug", "title", "seoTitle", "excerpt", "focusKeyword", "category", "cover", "content", "related", "faq", "coverSearchTerm", "complements"],
  properties: {
    slug: { type: "string" },
    title: { type: "string" },
    seoTitle: { type: "string" },
    excerpt: { type: "string" },
    focusKeyword: { type: "string" },
    category: { type: "string", enum: [...VALID_BLOG_CATEGORIES] },
    cover: { type: "string", enum: [...VALID_COVER_KEYS] },
    content: { type: "string" },
    related: { type: "array", items: { type: "string" } },
    faq: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["q", "a"], properties: { q: { type: "string" }, a: { type: "string" } } },
    },
    coverSearchTerm: { type: "string" },
    complements: { type: "array", items: { type: "string" } },
  },
} as const;

interface GeneratedArticle {
  slug: string;
  title: string;
  seoTitle: string;
  excerpt: string;
  focusKeyword: string;
  category: string;
  cover: string;
  content: string;
  related: string[];
  faq: Array<{ q: string; a: string }>;
  coverSearchTerm: string;
  complements: string[];
}

function readAgentRules(): string {
  try {
    return readFileSync(path.join(process.cwd(), "content", "blog-agent-rules.md"), "utf8");
  } catch {
    return "";
  }
}

/** Passo 2: escreve o artigo a partir das notas, valida e corrige (até 2 vezes); cria o rascunho. */
async function writeStep(request: BlogArticleRequest, timeoutMs: number): Promise<string> {
  const ref = await loadGithubRef(request.agencyId);
  const [existingSlugs, existingTopics, agency, catalogFile] = await Promise.all([
    listExistingBlogSlugs(ref),
    loadExistingBlogTopics(request.agencyId, ref),
    prisma.agency.findUnique({ where: { id: request.agencyId }, select: { blogVoiceNotes: true } }),
    githubGetFile(ref, "dist/blog/catalog.json").catch(() => null),
  ]);
  let catalogLines = existingTopics.filter((t) => !t.pending).map((t) => `${t.slug} | ${t.title} | ${t.keyword ?? ""}`);
  try {
    const parsed = catalogFile ? (JSON.parse(catalogFile.content) as { posts?: Array<{ slug: string; title: string; keyword: string; category: string }> }) : null;
    if (parsed?.posts?.length) catalogLines = parsed.posts.map((p) => `${p.slug} | ${p.title} | ${p.keyword} | ${p.category}`);
  } catch {
    // segue com a lista básica
  }

  const voice = agency?.blogVoiceNotes?.trim();
  const system = `${readAgentRules()}${voice ? `\n\n## Tom de voz específico desta agência\n\n${voice}\n` : ""}

## Artigo extraordinário (pedido pela equipe, fora da fila diária)

Este artigo foi encomendado pela equipe sobre um tema específico, geralmente uma novidade. Ignore a ordem de escolha de tema (Search Console e lista de 50 temas): o tema é o do pedido. Todo o resto das regras acima vale.
- Use SOMENTE fatos, números e fontes que estão nas notas de pesquisa enviadas. Nada de fonte nova ou número que não esteja nelas.
- A seção final "## Referências e fontes consultadas" lista as fontes confirmadas das notas.
- Links internos [texto](@slug) e o campo related só com slugs do catálogo enviado.
- Se o tema continua ou atualiza um artigo do catálogo (mesma busca, ângulo novo), coloque o slug dele em complements e linke os dois. Fora isso, complements fica vazio e o tema não pode repetir artigo existente.
- faq: de 3 a 6 perguntas. related: de 1 a 3 slugs. coverSearchTerm: termo em inglês para a foto de capa.
- content: Markdown sem o título H1.
Responda só com o JSON pedido.`;
  const user = `Data de hoje: ${new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}.
Autor que assina: ${request.author}.

Pedido da equipe:
${request.brief}

Notas de pesquisa (fatos verificados):
${request.research}

Catálogo de artigos publicados (slug | título | palavra-chave | categoria):
${catalogLines.join("\n")}`;

  const messages: Array<{ role: string; content: string }> = [{ role: "user", content: user }];
  const started = Date.now();
  let lastIssues: ValidationIssue[] = [];
  for (let round = 0; round < 3; round += 1) {
    const data = await callClaude(
      { max_tokens: 24000, output_config: { effort: "high", format: { type: "json_schema", schema: ARTICLE_SCHEMA } }, system, messages },
      Math.max(20_000, timeoutMs - (Date.now() - started)),
    );
    const raw = textOf(data.content);
    let article: GeneratedArticle;
    try {
      article = JSON.parse(raw) as GeneratedArticle;
    } catch {
      throw new Error("A escrita voltou num formato inválido.");
    }
    article.related = article.related.filter((slug) => existingSlugs.includes(slug)).slice(0, 3);
    article.complements = article.complements.filter((slug) => existingSlugs.includes(slug));

    const issues = validateBlogDraft({
      slug: article.slug,
      title: article.title,
      excerpt: article.excerpt,
      content: article.content,
      seoTitle: article.seoTitle,
      focusKeyword: article.focusKeyword,
      category: article.category,
      cover: article.cover,
      existingSlugs,
      existingTopics,
      complements: article.complements,
    });
    if (article.related.length === 0) issues.push({ field: "related", message: "related precisa de 1 a 3 slugs que existem no catálogo" });
    if (article.faq.length < 3) issues.push({ field: "faq", message: "faq precisa de pelo menos 3 perguntas" });
    const slugTaken = await prisma.blogDraft.findFirst({ where: { agencyId: request.agencyId, slug: article.slug }, select: { id: true } });
    if (slugTaken) issues.push({ field: "slug", message: "slug já usado por outro rascunho, escolha outro" });

    if (issues.length === 0) {
      const draft = await prisma.blogDraft.create({
        data: {
          agencyId: request.agencyId,
          slug: article.slug,
          title: article.title,
          excerpt: article.excerpt,
          content: article.content,
          seoTitle: article.seoTitle,
          focusKeyword: article.focusKeyword,
          category: article.category,
          cover: article.cover,
          origin: "extraordinario",
          author: request.author,
          complements: article.complements,
          suggestedRelated: article.related,
          suggestedFaq: article.faq.slice(0, 6),
          suggestedCoverSearchTerm: article.coverSearchTerm,
        },
      });
      return draft.id;
    }
    lastIssues = issues;
    if (Date.now() - started > timeoutMs - 60_000) break;
    messages.push({ role: "assistant", content: raw });
    messages.push({
      role: "user",
      content: `A validação mecânica recusou o artigo:\n${issues.map((i) => `- ${i.field}: ${i.message}`).join("\n")}\n\nCorrija esses pontos e devolva o JSON completo de novo. Se for tema repetido, mude o ângulo ou use complements quando o pedido for mesmo uma atualização daquele artigo.`,
    });
  }
  throw new Error(`O artigo não passou na validação: ${lastIssues.map((i) => i.message).join("; ").slice(0, 400)}`);
}

/** Passo 3: publica o rascunho no site. */
async function publishStep(request: BlogArticleRequest): Promise<void> {
  const draft = request.draftId ? await prisma.blogDraft.findUnique({ where: { id: request.draftId } }) : null;
  if (!draft) throw new Error("Rascunho do artigo não encontrado.");
  if (draft.status === "APPROVED") return; // alguém já aprovou pela tela
  const result = await approveAndPublishDraft(draft);
  if (!result.ok) throw new Error(result.error + (result.issues?.length ? `: ${result.issues.map((i) => i.message).join("; ")}` : ""));
}

type Step = keyof typeof STEP_BUDGET_MS;
function stepOf(request: BlogArticleRequest, now: Date): Step | null {
  if (request.status === "queued") return "research";
  if (request.status === "researched") return "write";
  if (request.status === "drafted" && (!request.publishAt || request.publishAt <= now)) return "publish";
  return null;
}

/** Trava o pedido pra uma execução só. Trava vencida = execução anterior morreu no meio: conta como falha. */
async function claim(request: BlogArticleRequest, now: Date): Promise<boolean> {
  const stale = request.lockedUntil !== null && request.lockedUntil < now;
  const result = await prisma.blogArticleRequest.updateMany({
    where: { id: request.id, status: request.status, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
    data: { lockedUntil: new Date(now.getTime() + LOCK_MS), ...(stale ? { attempts: { increment: 1 } } : {}) },
  });
  if (result.count === 0) return false;
  if (stale && request.attempts + 1 >= MAX_FAILURES) {
    await prisma.blogArticleRequest.update({ where: { id: request.id }, data: { status: "failed", lockedUntil: null, error: request.error ?? "A execução caiu no meio várias vezes (tempo esgotado)." } });
    return false;
  }
  return true;
}

/** Roda os passos pendentes enquanto houver tempo. Devolve quantos passos andaram. */
export async function processBlogArticleRequests(budgetMs: number, onlyId?: string): Promise<{ steps: number; errors: string[] }> {
  const started = Date.now();
  const errors: string[] = [];
  let steps = 0;
  for (let guard = 0; guard < 6; guard += 1) {
    const now = new Date();
    const candidates = await prisma.blogArticleRequest.findMany({
      where: { status: { in: [...ACTIVE_REQUEST_STATUSES] }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }], ...(onlyId ? { id: onlyId } : {}) },
      orderBy: { createdAt: "asc" },
      take: 10,
    });
    const remaining = budgetMs - (Date.now() - started);
    const request = candidates.find((c) => {
      const step = stepOf(c, now);
      return step !== null && remaining >= STEP_BUDGET_MS[step];
    });
    if (!request) break;
    const step = stepOf(request, now)!;
    if (!(await claim(request, now))) continue;
    try {
      if (step === "research") {
        const research = await researchStep(request, remaining - 10_000);
        await prisma.blogArticleRequest.update({ where: { id: request.id }, data: { research, status: "researched", error: null, lockedUntil: null } });
      } else if (step === "write") {
        const draftId = await writeStep(request, remaining - 10_000);
        await prisma.blogArticleRequest.update({ where: { id: request.id }, data: { draftId, status: "drafted", error: null, lockedUntil: null } });
      } else {
        await publishStep(request);
        await prisma.blogArticleRequest.update({ where: { id: request.id }, data: { status: "published", error: null, lockedUntil: null } });
      }
      steps += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Falha desconhecida.";
      errors.push(`${request.id}: ${message}`);
      const attempts = request.attempts + 1;
      await prisma.blogArticleRequest.update({
        where: { id: request.id },
        data: { attempts: { increment: 1 }, error: message.slice(0, 1000), lockedUntil: null, ...(attempts >= MAX_FAILURES ? { status: "failed" } : {}) },
      });
    }
  }
  return { steps, errors };
}

/** Próximos horários de trabalho, pro "acordador" do cron de minuto em minuto. */
export async function nextBlogRequestWorkAt(): Promise<Date[]> {
  const active = await prisma.blogArticleRequest.findMany({
    where: { status: { in: [...ACTIVE_REQUEST_STATUSES] } },
    select: { status: true, publishAt: true, lockedUntil: true },
  });
  const now = Date.now();
  return active.map((r) => {
    if (r.lockedUntil && r.lockedUntil.getTime() > now) return r.lockedUntil;
    if (r.status === "drafted" && r.publishAt) return r.publishAt;
    return new Date(now);
  });
}
