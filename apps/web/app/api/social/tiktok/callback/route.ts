import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { verifyOAuthState } from "@/lib/oauth-state";
import { encryptSecret } from "@/lib/crypto-secrets";
import { exchangeTikTokCode, fetchTikTokUser } from "@/lib/tiktok-social";
import { resolveSystemAlert } from "@/lib/system-alerts";

/** Retorno do login do TikTok: grava a conta (refresh token cifrado) e volta para o perfil do cliente. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const verified = verifyOAuthState(url.searchParams.get("state"));
  if (!verified || verified.extra.flow !== "tiktok" || !verified.extra.clientId || !verified.extra.userId) {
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
    const token = await exchangeTikTokCode(code);
    const missing = ["user.info.basic", "video.publish"].filter((s) => !token.scope.split(",").includes(s));
    if (missing.length) throw new Error(`Permissões não concedidas: ${missing.join(", ")}`);
    const user = await fetchTikTokUser(token.access_token);
    const data = {
      externalId: user.openId,
      name: user.name,
      username: user.username,
      pictureUrl: user.pictureUrl,
      accessTokenEnc: encryptSecret(token.refresh_token),
      tokenExpiresAt: new Date(Date.now() + token.refresh_expires_in * 1000),
      status: "ACTIVE" as const,
      lastError: null,
      connectedByUserId: userId,
    };
    const saved = await prisma.$transaction(async (tx) => {
      const connection = await tx.socialConnection.upsert({
        where: { clientId_platform: { clientId, platform: "TIKTOK" } },
        create: { ...data, agencyId: verified.agencyId, clientId, platform: "TIKTOK" },
        update: data,
      });
      await tx.auditLog.create({
        data: { agencyId: verified.agencyId, actorUserId: userId, actorType: "user", action: "social.connected", resourceType: "client", resourceId: clientId, metadata: { platform: "TIKTOK", account: user.username ?? user.name } },
      });
      return connection;
    });
    await resolveSystemAlert(verified.agencyId, `social:connection:${saved.id}`).catch(() => undefined);
    return back({ social: "connected" });
  } catch (error) {
    await prisma.auditLog.create({
      data: { agencyId: verified.agencyId, actorUserId: userId, actorType: "user", action: "social.connect_failed", resourceType: "client", resourceId: clientId, metadata: { platform: "TIKTOK", error: error instanceof Error ? error.message : "Erro desconhecido." } },
    });
    return back({ social: "error", reason: "tiktok_api_error" });
  }
}
