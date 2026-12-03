import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { verifyOAuthState } from "@/lib/oauth-state";
import { encryptSecret } from "@/lib/crypto-secrets";
import { exchangeYouTubeCode, fetchMyYouTubeChannel } from "@/lib/youtube-social";

/** Retorno do OAuth do Google para o YouTube: o canal vem da escolha feita na tela do Google, sem seletor extra. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const verified = verifyOAuthState(url.searchParams.get("state"));
  if (!verified || verified.extra.flow !== "youtube" || !verified.extra.clientId || !verified.extra.userId) {
    return NextResponse.redirect(new URL("/clientes?social=error&reason=invalid_state", request.url));
  }
  const { clientId, userId } = verified.extra;
  const back = (params: Record<string, string>) => {
    const target = new URL(`/clientes/${clientId}`, request.url);
    for (const [k, v] of Object.entries(params)) target.searchParams.set(k, v);
    target.hash = "redes";
    return NextResponse.redirect(target);
  };
  if (url.searchParams.get("error")) return back({ social: "error", reason: "authorization_denied" });
  const code = url.searchParams.get("code");
  if (!code) return back({ social: "error", reason: "missing_code" });

  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { agencyId: true } });
  if (!client || client.agencyId !== verified.agencyId) return back({ social: "error", reason: "client_not_found" });

  try {
    const token = await exchangeYouTubeCode(code);
    if (!token.refresh_token) throw new Error("O Google não devolveu o refresh token.");
    const channel = await fetchMyYouTubeChannel(token.access_token);
    const data = {
      externalId: channel.id,
      name: channel.name,
      username: channel.username,
      pictureUrl: channel.pictureUrl,
      accessTokenEnc: encryptSecret(token.refresh_token),
      tokenExpiresAt: null,
      status: "ACTIVE" as const,
      lastError: null,
      connectedByUserId: userId,
    };
    await prisma.$transaction([
      prisma.socialConnection.upsert({
        where: { clientId_platform: { clientId, platform: "YOUTUBE" } },
        create: { ...data, agencyId: verified.agencyId, clientId, platform: "YOUTUBE" },
        update: data,
      }),
      prisma.auditLog.create({
        data: { agencyId: verified.agencyId, actorUserId: userId, actorType: "user", action: "social.connected", resourceType: "client", resourceId: clientId, metadata: { platform: "YOUTUBE", channel: channel.name } },
      }),
    ]);
    return back({ social: "connected" });
  } catch (error) {
    await prisma.auditLog.create({
      data: { agencyId: verified.agencyId, actorUserId: userId, actorType: "user", action: "social.connect_failed", resourceType: "client", resourceId: clientId, metadata: { platform: "YOUTUBE", error: error instanceof Error ? error.message : "Erro desconhecido." } },
    });
    return back({ social: "error", reason: "youtube_api_error" });
  }
}
