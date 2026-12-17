import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { canSeeClient } from "@/lib/client-access";
import { decryptSecret } from "@/lib/crypto-secrets";
import { META_GRAPH_API_VERSION } from "@/lib/meta-ads";
import { listMyPlaylists, refreshYouTubeAccessToken } from "@/lib/youtube-social";

/**
 * Opções extras de publicação do cliente: locais salvos do Instagram e playlists do YouTube.
 * GET → { locations, playlists, playlistsError? }
 * POST { action: "addLocation", input, name? } | { action: "removeLocation", id }
 */
type Location = { id: string; name: string };

async function guard(clientId: string) {
  const session = await getServerSession();
  if (!session) return { error: NextResponse.json({ error: "Não autenticado." }, { status: 401 }) };
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || isClientRole(membership.role)) return { error: NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 }) };
  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true, agencyId: true, instagramLocations: true } });
  if (!client || client.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, client.id))) return { error: NextResponse.json({ error: "Cliente não encontrado." }, { status: 404 }) };
  return { client };
}

const locationsOf = (value: unknown): Location[] => (Array.isArray(value) ? (value as Location[]).filter((l) => l && typeof l.id === "string" && typeof l.name === "string") : []);

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const g = await guard(params.id);
  if ("error" in g) return g.error;
  let playlists: { id: string; title: string }[] = [];
  let playlistsError: string | undefined;
  const yt = await prisma.socialConnection.findFirst({ where: { clientId: params.id, platform: "YOUTUBE", status: { not: "REVOKED" } }, select: { accessTokenEnc: true } });
  if (yt?.accessTokenEnc) {
    try {
      playlists = await listMyPlaylists(await refreshYouTubeAccessToken(decryptSecret(yt.accessTokenEnc)));
    } catch (error) {
      playlistsError = error instanceof Error ? error.message : "Não consegui ler as playlists.";
    }
  }
  return NextResponse.json({ locations: locationsOf(g.client.instagramLocations), playlists, playlistsError });
}

/** Link ou ID de uma Página de lugar do Facebook → { id, name }. Tenta ler o nome pela Meta com o token do cliente. */
async function resolveLocation(clientId: string, input: string, name: string): Promise<Location | { error: string }> {
  const raw = input.trim();
  const fromUrl = raw.match(/facebook\.com\/(?:profile\.php\?id=(\d+)|pages\/[^/]+\/(\d+)|(?:[^/?#]+-)?(\d{8,})|([A-Za-z0-9.]+))/i);
  const ref = /^\d{5,30}$/.test(raw) ? raw : fromUrl ? (fromUrl[1] ?? fromUrl[2] ?? fromUrl[3] ?? fromUrl[4] ?? "") : "";
  if (!ref) return { error: "Cole o link da Página do local no Facebook ou o número de ID dela." };
  const connection = await prisma.socialConnection.findFirst({ where: { clientId, platform: { in: ["FACEBOOK", "INSTAGRAM"] }, status: { not: "REVOKED" } }, select: { accessTokenEnc: true } });
  if (connection?.accessTokenEnc) {
    const url = new URL(`https://graph.facebook.com/${META_GRAPH_API_VERSION}/${encodeURIComponent(ref)}`);
    url.searchParams.set("fields", "id,name,location");
    url.searchParams.set("access_token", decryptSecret(connection.accessTokenEnc));
    const res = await fetch(url, { cache: "no-store" }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { id?: string; name?: string; location?: unknown } | null;
    if (res?.ok && body?.id) {
      if (!body.location) return { error: `"${body.name ?? ref}" não é uma Página de lugar (sem endereço no Facebook). O Instagram só aceita local com endereço.` };
      return { id: body.id, name: name || body.name || ref };
    }
  }
  if (/^\d{5,30}$/.test(ref)) return { id: ref, name: name || `Local ${ref}` };
  return { error: "Não consegui ler esse link pela Meta. Cole o número de ID da Página do local (fica em Sobre → Transparência da Página)." };
}

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const g = await guard(params.id);
  if ("error" in g) return g.error;
  const body = await request.json().catch(() => null);
  let locations = locationsOf(g.client.instagramLocations);
  if (body?.action === "addLocation") {
    const resolved = await resolveLocation(params.id, String(body.input ?? ""), String(body.name ?? "").trim().slice(0, 120));
    if ("error" in resolved) return NextResponse.json({ error: resolved.error }, { status: 400 });
    locations = [resolved, ...locations.filter((l) => l.id !== resolved.id)].slice(0, 30);
  } else if (body?.action === "removeLocation") {
    locations = locations.filter((l) => l.id !== String(body.id ?? ""));
  } else {
    return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
  }
  await prisma.client.update({ where: { id: params.id }, data: { instagramLocations: locations } });
  return NextResponse.json({ locations });
}
