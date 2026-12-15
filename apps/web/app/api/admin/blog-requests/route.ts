import { NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { prisma } from "@zenite-mkt/db";
import { requireSessionAndMembership } from "@/lib/session";
import { canManageIntegrations } from "@/lib/rbac";
import { BLOG_AUTHORS } from "@/lib/blog-validation";
import { processBlogArticleRequests } from "@/lib/blog-extraordinary";

export const maxDuration = 300;

/** Pede um artigo extraordinário: o portal pesquisa, escreve e publica (na hora ou no horário agendado). */
export async function POST(request: Request) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  if (!canManageIntegrations(membership.role)) return NextResponse.json({ error: "Apenas administradores podem pedir artigos." }, { status: 403 });

  const body = await request.json().catch(() => null);
  const author = typeof body?.author === "string" ? body.author : "";
  if (!(BLOG_AUTHORS as readonly string[]).includes(author)) return NextResponse.json({ error: "Escolha o autor." }, { status: 400 });
  const brief = typeof body?.brief === "string" ? body.brief.trim() : "";
  if (brief.length < 20) return NextResponse.json({ error: "Descreva o tema com um pouco mais de detalhe (mínimo 20 caracteres)." }, { status: 400 });
  const links = Array.isArray(body?.referenceLinks) ? (body.referenceLinks as unknown[]) : [];
  const referenceLinks: string[] = [];
  for (const item of links) {
    if (typeof item !== "string" || !item.trim()) continue;
    try {
      const url = new URL(item.trim());
      if (url.protocol === "http:" || url.protocol === "https:") referenceLinks.push(url.toString());
      else throw new Error();
    } catch {
      return NextResponse.json({ error: `Link inválido: ${item}` }, { status: 400 });
    }
  }
  let publishAt: Date | null = null;
  if (typeof body?.publishAt === "string" && body.publishAt) {
    publishAt = new Date(body.publishAt);
    if (Number.isNaN(publishAt.getTime())) return NextResponse.json({ error: "Data de publicação inválida." }, { status: 400 });
    if (publishAt.getTime() < Date.now() - 60_000) return NextResponse.json({ error: "A data de publicação já passou." }, { status: 400 });
  }

  const created = await prisma.blogArticleRequest.create({
    data: { agencyId: membership.agencyId, author, brief, referenceLinks: referenceLinks.slice(0, 10), publishAt, createdById: session.user?.id ?? null },
  });
  // Começa a pesquisa já, sem esperar o cron (a resposta volta na hora; o trabalho segue em segundo plano).
  waitUntil(processBlogArticleRequests(285_000, created.id).catch((error) => console.error("blog_request_kickoff", error)));
  return NextResponse.json({ id: created.id });
}
