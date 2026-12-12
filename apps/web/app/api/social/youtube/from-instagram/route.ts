import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { canSeeClient } from "@/lib/client-access";
import { decryptSecret } from "@/lib/crypto-secrets";
import { agencyHasDriveUser, withAgencyDrive } from "@/lib/drive-auth";
import { createDriveResumableUpload } from "@/lib/google-drive";
import { ensureClientDriveFolders, isAgencyOwnClient } from "@/lib/client-drive";
import { ensureSocialDriveFolders } from "@/lib/social-drive";
import { REPOST_AUDIT_ACTION, getInstagramVideo, listInstagramVideos } from "@/lib/instagram-repost";
import { CAPTION_MAX, ScheduleError, scheduleContentPosts } from "@/lib/social-scheduling";
import { publishPostsNow } from "@/lib/social-publisher";
import { listRecentYouTubeUploads, matchesYouTubeUpload, refreshYouTubeAccessToken } from "@/lib/youtube-social";

export const maxDuration = 300;
const MAX_BYTES = 500 * 1024 * 1024;

async function load(clientId: string) {
  const session = await getServerSession();
  if (!session) return { error: NextResponse.json({ error: "Não autenticado." }, { status: 401 }) } as const;
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || isClientRole(membership.role)) return { error: NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 }) } as const;
  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true, agencyId: true } });
  if (!client || client.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, client.id))) {
    return { error: NextResponse.json({ error: "Cliente não encontrado." }, { status: 404 }) } as const;
  }
  const connections = await prisma.socialConnection.findMany({ where: { clientId: client.id, platform: { in: ["INSTAGRAM", "YOUTUBE"] }, status: "ACTIVE" } });
  const instagram = connections.find((c) => c.platform === "INSTAGRAM");
  if (!instagram) return { error: NextResponse.json({ error: "Conecte o Instagram no perfil do cliente." }, { status: 400 }) } as const;
  if (!connections.some((c) => c.platform === "YOUTUBE")) return { error: NextResponse.json({ error: "Conecte o YouTube no perfil do cliente." }, { status: 400 }) } as const;
  const youtube = connections.find((c) => c.platform === "YOUTUBE")!;
  return { session, agencyId: membership.agencyId, clientId: client.id, igUserId: instagram.externalId, token: decryptSecret(instagram.accessTokenEnc), youtubeRefreshEnc: youtube.accessTokenEnc } as const;
}

/** Lista os vídeos do Instagram e marca os que já foram para o YouTube. */
export async function GET(request: Request) {
  const loaded = await load(new URL(request.url).searchParams.get("clientId") ?? "");
  if ("error" in loaded) return loaded.error;
  try {
    const videos = await listInstagramVideos(loaded.igUserId, loaded.token);
    const done = await prisma.auditLog.findMany({ where: { agencyId: loaded.agencyId, action: REPOST_AUDIT_ACTION, resourceType: "client", resourceId: loaded.clientId }, select: { metadata: true } });
    const reposted = new Set(done.map((d) => (d.metadata as { mediaId?: string } | null)?.mediaId).filter(Boolean));
    // Também marca o que foi publicado no YouTube por fora do portal (mesmo texto, data próxima).
    const uploads = await refreshYouTubeAccessToken(decryptSecret(loaded.youtubeRefreshEnc))
      .then((t) => listRecentYouTubeUploads(t))
      .catch((error) => {
        console.error("youtube_uploads_list_failed", loaded.clientId, error instanceof Error ? error.message : error);
        return [];
      });
    return NextResponse.json({ videos: videos.map((v) => ({ ...v, reposted: reposted.has(v.id) || matchesYouTubeUpload(v, uploads) })) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Não foi possível ler o Instagram." }, { status: 502 });
  }
}

/** Baixa o vídeo do Instagram, guarda como peça e agenda (ou publica agora) no YouTube Shorts. Body: { clientId, mediaId, title, caption?, publishAt? | now } */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const loaded = await load(typeof body?.clientId === "string" ? body.clientId : "");
  if ("error" in loaded) return loaded.error;
  const mediaId = typeof body?.mediaId === "string" && /^\d{5,30}$/.test(body.mediaId) ? body.mediaId : "";
  const now = body?.now === true;
  const publishAt = now ? new Date() : new Date(typeof body?.publishAt === "string" ? body.publishAt : "");
  if (!mediaId) return NextResponse.json({ error: "Escolha um vídeo." }, { status: 400 });
  if (Number.isNaN(publishAt.getTime())) return NextResponse.json({ error: "Escolha data e hora." }, { status: 400 });

  let video;
  try {
    video = await getInstagramVideo(loaded.igUserId, loaded.token, mediaId);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Não foi possível ler o vídeo." }, { status: 400 });
  }
  const caption = (typeof body?.caption === "string" ? body.caption : video.caption).trim().slice(0, CAPTION_MAX);
  const title = (typeof body?.title === "string" && body.title.trim() ? body.title.trim() : caption.split("\n")[0]?.trim() || "Vídeo do Instagram").slice(0, 100);

  const file = await fetch(video.mediaUrl);
  if (!file.ok) return NextResponse.json({ error: "Não foi possível baixar o vídeo do Instagram." }, { status: 502 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > MAX_BYTES) return NextResponse.json({ error: "Vídeo grande demais (máx. 500 MB)." }, { status: 400 });
  const contentType = file.headers.get("content-type")?.startsWith("video/") ? file.headers.get("content-type")! : "video/mp4";

  if (!(await agencyHasDriveUser(loaded.agencyId))) return NextResponse.json({ error: "Conecte o Google Drive da agência: os arquivos ficam só no Drive." }, { status: 409 });
  const item = await prisma.contentItem.create({
    data: { agencyId: loaded.agencyId, clientId: loaded.clientId, title, channel: "YOUTUBE", format: "Reels / Shorts", caption: caption || null, scheduledDate: publishAt, status: "APROVADO", assigneeUserIds: [loaded.session.user.id] },
  });
  // Arquivo vai pro Drive do cliente (pasta Aprovado), nunca pro armazenamento interno.
  let driveFileId: string;
  try {
    driveFileId = await withAgencyDrive(loaded.agencyId, async () => {
      const parentId = (await isAgencyOwnClient(loaded.clientId)) ? (await ensureSocialDriveFolders(loaded.agencyId)).scheduledId : (await ensureClientDriveFolders(loaded.agencyId, loaded.clientId)).approvedId;
      const day = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
      const uploadUrl = await createDriveResumableUpload({ name: `${day} ${title}`.slice(0, 120) + ` - instagram-${mediaId}.mp4`, mimeType: contentType, size: bytes.byteLength, parentId, origin: new URL(request.url).origin });
      const put = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Type": contentType }, body: bytes });
      const saved = (await put.json().catch(() => null)) as { id?: string } | null;
      if (!put.ok || !saved?.id) throw new Error("O Drive recusou o vídeo.");
      return saved.id;
    });
  } catch (error) {
    await prisma.contentItem.delete({ where: { id: item.id } });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Não foi possível salvar o vídeo no Drive." }, { status: 502 });
  }
  const key = `drive:${driveFileId}`;
  await prisma.$transaction([
    prisma.contentVersion.create({
      data: { contentItemId: item.id, versionNumber: 1, notes: `Reaproveitado do Instagram${video.permalink ? `: ${video.permalink}` : ""}`, createdByUserId: loaded.session.user.id, media: { create: { key, driveFileId, fileName: `instagram-${mediaId}.mp4`, contentType, sizeBytes: bytes.byteLength } } },
    }),
    prisma.contentStatusHistory.create({ data: { contentItemId: item.id, toStatus: "APROVADO", reason: "Reaproveitado do Instagram para o YouTube Shorts", actorUserId: loaded.session.user.id } }),
  ]);

  let ids: string[];
  try {
    ids = await scheduleContentPosts({ contentItemId: item.id, platforms: ["YOUTUBE"], format: "REEL", caption, publishAt, userId: loaded.session.user.id, youtubeTitle: title });
  } catch (error) {
    await prisma.contentItem.delete({ where: { id: item.id } });
    if (error instanceof ScheduleError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  await prisma.auditLog.create({
    data: { agencyId: loaded.agencyId, actorUserId: loaded.session.user.id, actorType: "user", action: REPOST_AUDIT_ACTION, resourceType: "client", resourceId: loaded.clientId, metadata: { mediaId, contentItemId: item.id } },
  });
  const result = now ? await publishPostsNow(ids, 240_000) : null;
  return NextResponse.json({ ok: true, contentItemId: item.id, result });
}
