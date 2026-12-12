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
import { linkedinMention } from "@/lib/linkedin-social";
import { listRecentYouTubeUploads, matchesYouTubeUpload, refreshYouTubeAccessToken } from "@/lib/youtube-social";

export const maxDuration = 300;
const MAX_BYTES = 500 * 1024 * 1024;

type Target = "YOUTUBE" | "LINKEDIN";
const TARGET_LABEL: Record<Target, string> = { YOUTUBE: "YouTube", LINKEDIN: "LinkedIn" };

async function load(clientId: string, target?: Target) {
  const session = await getServerSession();
  if (!session) return { error: NextResponse.json({ error: "Não autenticado." }, { status: 401 }) } as const;
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || isClientRole(membership.role)) return { error: NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 }) } as const;
  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true, agencyId: true } });
  if (!client || client.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, client.id))) {
    return { error: NextResponse.json({ error: "Cliente não encontrado." }, { status: 404 }) } as const;
  }
  const connections = await prisma.socialConnection.findMany({ where: { clientId: client.id, platform: { in: ["INSTAGRAM", "YOUTUBE", "LINKEDIN"] }, status: "ACTIVE" } });
  const instagram = connections.find((c) => c.platform === "INSTAGRAM");
  if (!instagram) return { error: NextResponse.json({ error: "Conecte o Instagram no perfil do cliente." }, { status: 400 }) } as const;
  const youtube = connections.find((c) => c.platform === "YOUTUBE");
  const linkedin = connections.find((c) => c.platform === "LINKEDIN");
  if (target ? !connections.some((c) => c.platform === target) : !youtube && !linkedin) {
    return { error: NextResponse.json({ error: `Conecte o ${target ? TARGET_LABEL[target] : "YouTube ou o LinkedIn"} no perfil do cliente.` }, { status: 400 }) } as const;
  }
  return { session, agencyId: membership.agencyId, clientId: client.id, igUserId: instagram.externalId, token: decryptSecret(instagram.accessTokenEnc), youtubeRefreshEnc: youtube?.accessTokenEnc ?? null, hasLinkedIn: Boolean(linkedin) } as const;
}

/** Lista os vídeos do Instagram e marca os que já foram para o YouTube / LinkedIn. */
export async function GET(request: Request) {
  const loaded = await load(new URL(request.url).searchParams.get("clientId") ?? "");
  if ("error" in loaded) return loaded.error;
  try {
    const videos = await listInstagramVideos(loaded.igUserId, loaded.token);
    const done = await prisma.auditLog.findMany({ where: { agencyId: loaded.agencyId, action: REPOST_AUDIT_ACTION, resourceType: "client", resourceId: loaded.clientId }, select: { metadata: true } });
    // Agendamento apagado (todos os posts da peça cancelados) não conta como "já enviado".
    const itemIds = done.map((d) => (d.metadata as { contentItemId?: string } | null)?.contentItemId).filter((id): id is string => Boolean(id));
    const alive = new Set(
      (await prisma.socialPost.findMany({ where: { contentItemId: { in: itemIds }, status: { not: "CANCELED" } }, select: { contentItemId: true } })).map((p) => p.contentItemId),
    );
    const sent = (platform: Target) =>
      new Set(
        done
          .map((d) => d.metadata as { mediaId?: string; platform?: string; contentItemId?: string } | null)
          .filter((m) => m?.mediaId && (m.platform ?? "YOUTUBE") === platform && (!m.contentItemId || alive.has(m.contentItemId)))
          .map((m) => m!.mediaId),
      );
    const onYouTube = sent("YOUTUBE");
    const onLinkedIn = sent("LINKEDIN");
    // Também marca o que foi publicado no YouTube por fora do portal (mesmo texto, data próxima).
    const youtubeRefreshEnc = loaded.youtubeRefreshEnc;
    const uploads = !youtubeRefreshEnc ? [] : await refreshYouTubeAccessToken(decryptSecret(youtubeRefreshEnc))
      .then((t) => listRecentYouTubeUploads(t))
      .catch((error) => {
        console.error("youtube_uploads_list_failed", loaded.clientId, error instanceof Error ? error.message : error);
        return [];
      });
    return NextResponse.json({
      targets: [...(youtubeRefreshEnc ? ["YOUTUBE"] : []), ...(loaded.hasLinkedIn ? ["LINKEDIN"] : [])],
      videos: videos.map((v) => ({ ...v, onYouTube: onYouTube.has(v.id) || matchesYouTubeUpload(v, uploads), onLinkedIn: onLinkedIn.has(v.id) })),
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Não foi possível ler o Instagram." }, { status: 502 });
  }
}

/**
 * Baixa o vídeo do Instagram, guarda como peça e agenda (ou publica agora) no YouTube Shorts ou na página do LinkedIn.
 * Body: { clientId, mediaId, target?, title, caption?, mentionIds? (LinkedIn), publishAt? | now }
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const target: Target = body?.target === "LINKEDIN" ? "LINKEDIN" : "YOUTUBE";
  const loaded = await load(typeof body?.clientId === "string" ? body.clientId : "", target);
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
  let caption = (typeof body?.caption === "string" ? body.caption : video.caption).trim();
  if (target === "LINKEDIN") {
    // Sócios marcados (@menção) no fim do texto; o LinkedIn não tem post em collab pela API.
    const ids = Array.isArray(body?.mentionIds) ? body.mentionIds.filter((id: unknown): id is string => typeof id === "string").slice(0, 10) : [];
    const tags = ids.length ? await prisma.linkedInMemberTag.findMany({ where: { agencyId: loaded.agencyId, id: { in: ids } } }) : [];
    if (tags.length) caption = `${caption.slice(0, CAPTION_MAX - 400)}\n\n${tags.map((t) => linkedinMention(t.name, t.personUrn)).join(" ")}`;
  }
  caption = caption.slice(0, CAPTION_MAX);
  const title = (typeof body?.title === "string" && body.title.trim() ? body.title.trim() : caption.split("\n")[0]?.trim() || "Vídeo do Instagram").slice(0, 100);

  const file = await fetch(video.mediaUrl);
  if (!file.ok) return NextResponse.json({ error: "Não foi possível baixar o vídeo do Instagram." }, { status: 502 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > MAX_BYTES) return NextResponse.json({ error: "Vídeo grande demais (máx. 500 MB)." }, { status: 400 });
  const contentType = file.headers.get("content-type")?.startsWith("video/") ? file.headers.get("content-type")! : "video/mp4";

  if (!(await agencyHasDriveUser(loaded.agencyId))) return NextResponse.json({ error: "Conecte o Google Drive da agência: os arquivos ficam só no Drive." }, { status: 409 });
  const item = await prisma.contentItem.create({
    data: { agencyId: loaded.agencyId, clientId: loaded.clientId, title, channel: target, format: target === "YOUTUBE" ? "Reels / Shorts" : "Vídeo", caption: caption || null, scheduledDate: publishAt, status: "APROVADO", assigneeUserIds: [loaded.session.user.id] },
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
    prisma.contentStatusHistory.create({ data: { contentItemId: item.id, toStatus: "APROVADO", reason: `Reaproveitado do Instagram para o ${target === "YOUTUBE" ? "YouTube Shorts" : "LinkedIn"}`, actorUserId: loaded.session.user.id } }),
  ]);

  let ids: string[];
  try {
    ids = await scheduleContentPosts({ contentItemId: item.id, platforms: [target], format: target === "YOUTUBE" ? "REEL" : "FEED", caption, publishAt, userId: loaded.session.user.id, youtubeTitle: target === "YOUTUBE" ? title : undefined });
  } catch (error) {
    await prisma.contentItem.delete({ where: { id: item.id } });
    if (error instanceof ScheduleError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  await prisma.auditLog.create({
    data: { agencyId: loaded.agencyId, actorUserId: loaded.session.user.id, actorType: "user", action: REPOST_AUDIT_ACTION, resourceType: "client", resourceId: loaded.clientId, metadata: { mediaId, contentItemId: item.id, platform: target } },
  });
  const result = now ? await publishPostsNow(ids, 240_000) : null;
  return NextResponse.json({ ok: true, contentItemId: item.id, result });
}
