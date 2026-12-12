import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { verifyOAuthState } from "@/lib/oauth-state";
import { exchangeLinkedInCodeForToken, fetchLinkedInMe } from "@/lib/linkedin-social";
import { LINKEDIN_OAUTH_PENDING_COOKIE, LINKEDIN_OAUTH_PENDING_TTL_SECONDS, encodeLinkedInOAuthPending } from "@/lib/linkedin-oauth-pending";

/**
 * Callback do OAuth do LinkedIn — chamado pelo navegador do usuário depois de
 * autorizar (ou cancelar) no diálogo do LinkedIn. Sempre termina num
 * redirect de volta pro perfil do cliente com `?social=...` (mesmo padrão do
 * callback da Meta).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const linkedinError = url.searchParams.get("error_description") ?? url.searchParams.get("error");

  const verified = verifyOAuthState(state);
  const back = (clientId: string, params: Record<string, string>) => {
    const target = new URL(`/clientes/${clientId}`, request.url);
    for (const [k, v] of Object.entries(params)) target.searchParams.set(k, v);
    return NextResponse.redirect(target);
  };

  if (verified?.extra.flow === "linkedin-member") {
    // Sócio autorizou o próprio perfil: salva como opção de marcação nos posts da página.
    const page = (title: string, text: string, status = 200) =>
      new NextResponse(
        `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#FFF7F3"><div style="max-width:420px;padding:32px;background:#fff;border-radius:16px;text-align:center;box-shadow:0 4px 24px #0001"><h1 style="color:#F84C12;font-size:22px">${title}</h1><p style="color:#344054">${text}</p></div></body></html>`,
        { status, headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    if (linkedinError || !code) return page("Autorização cancelada", "Nada foi salvo. Se quiser, abra o link de novo e autorize.", 400);
    try {
      const token = await exchangeLinkedInCodeForToken(code);
      const me = await fetchLinkedInMe(token.access_token);
      await prisma.linkedInMemberTag.upsert({
        where: { agencyId_personUrn: { agencyId: verified.agencyId, personUrn: me.urn } },
        create: { agencyId: verified.agencyId, personUrn: me.urn, name: me.name },
        update: { name: me.name },
      });
      const safe = me.name.replace(/[<>&"]/g, "");
      return page("Perfil salvo!", `Pronto, ${safe}. Seu perfil do LinkedIn já pode ser marcado nas publicações da Zenite. Pode fechar esta página.`);
    } catch (error) {
      console.error("linkedin_member_auth_failed", error instanceof Error ? error.message : error);
      return page("Não deu certo", "O LinkedIn não liberou os dados do perfil. Tente de novo em alguns minutos.", 502);
    }
  }

  if (!verified || verified.extra.flow !== "linkedin" || !verified.extra.clientId || !verified.extra.userId) {
    return NextResponse.redirect(new URL("/clientes?social=error&reason=invalid_state", request.url));
  }
  const { clientId, userId } = verified.extra;

  if (linkedinError) return back(clientId, { social: "error", reason: "authorization_denied" });
  if (!code) return back(clientId, { social: "error", reason: "missing_code" });

  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { agencyId: true } });
  if (!client || client.agencyId !== verified.agencyId) return back(clientId, { social: "error", reason: "client_not_found" });

  try {
    const token = await exchangeLinkedInCodeForToken(code);
    // Quem conectou a página também vira opção de marcação nos posts (sem travar a conexão se falhar).
    await fetchLinkedInMe(token.access_token)
      .then((me) => prisma.linkedInMemberTag.upsert({ where: { agencyId_personUrn: { agencyId: verified.agencyId, personUrn: me.urn } }, create: { agencyId: verified.agencyId, personUrn: me.urn, name: me.name }, update: { name: me.name } }))
      .catch(() => null);
    const response = back(clientId, { social: "choose-linkedin" });
    response.cookies.set(
      LINKEDIN_OAUTH_PENDING_COOKIE,
      encodeLinkedInOAuthPending({
        agencyId: verified.agencyId,
        clientId,
        userId,
        userAccessToken: token.access_token,
        tokenExpiresAt: new Date(Date.now() + token.expires_in * 1000).toISOString(),
      }),
      {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: LINKEDIN_OAUTH_PENDING_TTL_SECONDS,
      },
    );
    return response;
  } catch (error) {
    await prisma.auditLog.create({
      data: {
        agencyId: verified.agencyId,
        actorUserId: userId,
        actorType: "user",
        action: "social.connect_failed",
        resourceType: "client",
        resourceId: clientId,
        metadata: { platform: "LINKEDIN", error: error instanceof Error ? error.message : "Erro desconhecido." },
      },
    });
    return back(clientId, { social: "error", reason: "linkedin_api_error" });
  }
}
