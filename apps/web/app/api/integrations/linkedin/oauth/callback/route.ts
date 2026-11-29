import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { verifyOAuthState } from "@/lib/oauth-state";
import { exchangeLinkedInCodeForToken } from "@/lib/linkedin-social";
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
