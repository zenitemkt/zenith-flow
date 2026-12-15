import { prisma } from "@zenite-mkt/db";
import { decryptSecret } from "./crypto-secrets";
import { githubGetFile, githubListDir, type GithubRepoRef } from "./github-content";
import type { ExistingBlogTopic } from "./blog-validation";

export async function loadGithubRef(agencyId: string): Promise<GithubRepoRef> {
  const connection = await prisma.contentAutomationConnection.findUnique({ where: { agencyId } });
  if (!connection) throw new Error("Nenhuma conexão de automação de conteúdo configurada pra esta agência.");
  return {
    owner: connection.githubOwner,
    repo: connection.githubRepo,
    branch: connection.githubBranch,
    token: decryptSecret(connection.githubTokenEnc),
  };
}

export async function listExistingBlogSlugs(ref: GithubRepoRef): Promise<string[]> {
  const names = await githubListDir(ref, "content/blog");
  return names.filter((name) => name.endsWith(".mjs")).map((name) => name.replace(/\.mjs$/, ""));
}

/**
 * Temas já ocupados: catálogo publicado (dist/blog/catalog.json, gerado pelo
 * tools/generate-blog.mjs) + rascunhos ainda pendentes de aprovação.
 */
export async function loadExistingBlogTopics(agencyId: string, ref: GithubRepoRef): Promise<ExistingBlogTopic[]> {
  const topics: ExistingBlogTopic[] = [];
  const file = await githubGetFile(ref, "dist/blog/catalog.json").catch(() => null);
  if (file) {
    try {
      const parsed = JSON.parse(file.content) as { posts?: ExistingBlogTopic[] };
      for (const post of parsed.posts ?? []) topics.push({ slug: post.slug, title: post.title, keyword: post.keyword, complements: post.complements ?? [] });
    } catch {
      // catálogo inválido não trava o fluxo, só desliga a checagem
    }
  }
  const pending = await prisma.blogDraft.findMany({
    where: { agencyId, status: "PENDING" },
    select: { slug: true, title: true, focusKeyword: true },
  });
  for (const draft of pending) topics.push({ slug: draft.slug, title: draft.title, keyword: draft.focusKeyword, pending: true });
  return topics;
}
