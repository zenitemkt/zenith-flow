import { prisma } from "@zenite-mkt/db";
import { decryptSecret } from "@/lib/crypto-secrets";
import { META_GRAPH_API_VERSION } from "@/lib/meta-ads";
import { raiseSystemAlert, resolveSystemAlert } from "@/lib/system-alerts";

/**
 * Primeiro comentário automático: publicado pela própria conta logo depois que o post sai.
 * Instagram, Facebook e LinkedIn; Story não tem comentário e Google/YouTube ficam de fora.
 * Falha no comentário nunca desfaz o post: grava o erro e abre alerta (só no portal).
 */
export const FIRST_COMMENT_PLATFORMS = ["INSTAGRAM", "FACEBOOK", "LINKEDIN"] as const;
export const FIRST_COMMENT_MAX = 2200;

export function parseFirstComment(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().slice(0, FIRST_COMMENT_MAX);
  return text || null;
}

/**
 * Grava (ou limpa) o primeiro comentário nos posts recém-agendados que aceitam comentário.
 * Instagram/Facebook usam `value`; o LinkedIn usa `linkedinValue` quando vier (seção própria no formulário).
 */
export async function applyFirstComment(ids: string[], value: unknown, linkedinValue?: unknown): Promise<void> {
  if (!ids.length) return;
  const base = { id: { in: ids }, format: { not: "STORY" as const }, status: { in: ["SCHEDULED" as const, "FAILED" as const] } };
  const separate = linkedinValue !== undefined;
  await prisma.socialPost.updateMany({
    where: { ...base, platform: { in: separate ? ["INSTAGRAM", "FACEBOOK"] : [...FIRST_COMMENT_PLATFORMS] } },
    data: { firstComment: parseFirstComment(value), firstCommentId: null, firstCommentError: null },
  });
  if (separate) {
    await prisma.socialPost.updateMany({ where: { ...base, platform: "LINKEDIN" }, data: { firstComment: parseFirstComment(linkedinValue), firstCommentId: null, firstCommentError: null } });
  }
}

async function postJson(url: string, init: RequestInit): Promise<{ ok: boolean; status: number; body: unknown; headers: Headers }> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { ok: response.ok, status: response.status, body, headers: response.headers };
}

function errorText(body: unknown): string {
  const b = body as { error?: { error_user_msg?: string; message?: string }; message?: string } | null;
  return b?.error?.error_user_msg ?? b?.error?.message ?? b?.message ?? "Erro desconhecido.";
}

async function graphComment(base: string, objectId: string, token: string, message: string): Promise<string> {
  const res = await postJson(`${base}/${objectId}/comments`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ message, access_token: token }),
  });
  if (!res.ok) throw new Error(errorText(res.body));
  return String((res.body as { id?: string } | null)?.id ?? "");
}

async function commentOn(post: { platform: string; clientId: string; externalPostId: string; connection: { externalId: string; accessTokenEnc: string | null } | null }, message: string): Promise<string> {
  const token = post.connection?.accessTokenEnc ? decryptSecret(post.connection.accessTokenEnc) : null;
  if (post.platform === "INSTAGRAM") {
    // Preferência: token IGAA do mini-chat (API do Instagram), que é o que tem permissão de comentário.
    const { loadMessagingTarget } = await import("@/lib/instagram-flow");
    const target = await loadMessagingTarget({ clientId: post.clientId }).catch(() => null);
    if (target?.igToken) return graphComment("https://graph.instagram.com/v26.0", post.externalPostId, target.igToken, message);
    if (!token) throw new Error("Instagram sem acesso para comentar.");
    try {
      return await graphComment(`https://graph.facebook.com/${META_GRAPH_API_VERSION}`, post.externalPostId, token, message);
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : "Falhou."} Conecte o mini-chat do Instagram no perfil do cliente para liberar comentários.`);
    }
  }
  if (!token) throw new Error("Conta sem acesso. Reconecte no perfil do cliente.");
  if (post.platform === "FACEBOOK") {
    try {
      return await graphComment(`https://graph.facebook.com/${META_GRAPH_API_VERSION}`, post.externalPostId, token, message);
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : "Falhou."} Se for permissão, reconecte o Facebook no perfil do cliente.`);
    }
  }
  // LinkedIn: comentário da própria página no post (socialActions).
  const urn = post.externalPostId;
  const res = await postJson(`https://api.linkedin.com/rest/socialActions/${encodeURIComponent(urn)}/comments`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "LinkedIn-Version": "202601", "X-Restli-Protocol-Version": "2.0.0", "Content-Type": "application/json" },
    body: JSON.stringify({ actor: post.connection!.externalId, object: urn, message: { text: message } }),
  });
  if (!res.ok) throw new Error(errorText(res.body));
  return res.headers.get("x-restli-id") ?? String((res.body as { id?: string } | null)?.id ?? "");
}

/** Publica o primeiro comentário de um post já publicado (uma vez só). Nunca lança erro. */
export async function postFirstComment(postId: string): Promise<void> {
  try {
    const post = await prisma.socialPost.findUnique({
      where: { id: postId },
      select: { id: true, agencyId: true, clientId: true, platform: true, format: true, status: true, firstComment: true, firstCommentId: true, externalPostId: true, connection: { select: { externalId: true, accessTokenEnc: true } }, client: { select: { name: true } } },
    });
    if (!post?.firstComment || post.firstCommentId || post.status !== "PUBLISHED" || post.format === "STORY" || !post.externalPostId) return;
    if (!(FIRST_COMMENT_PLATFORMS as readonly string[]).includes(post.platform)) return;
    const key = `social:comment:${post.id}`;
    try {
      const id = await commentOn({ platform: post.platform, clientId: post.clientId, externalPostId: post.externalPostId, connection: post.connection }, post.firstComment);
      await prisma.socialPost.update({ where: { id: post.id }, data: { firstCommentId: id || "ok", firstCommentError: null } });
      await resolveSystemAlert(post.agencyId, key);
    } catch (error) {
      const message = (error instanceof Error ? error.message : "Falhou.").slice(0, 500);
      await prisma.socialPost.update({ where: { id: post.id }, data: { firstCommentError: message } });
      await raiseSystemAlert({
        agencyId: post.agencyId,
        key,
        category: "SOCIAL",
        severity: "WARNING",
        title: `Primeiro comentário não saiu (${post.client?.name ?? "cliente"})`,
        detail: `O post foi publicado, mas o comentário automático falhou: ${message}`,
        href: "/operacao",
      });
    }
  } catch (error) {
    console.error("social_first_comment_failed", postId, error);
  }
}
