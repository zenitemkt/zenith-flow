import { getAppBaseUrl } from "@/lib/meta-ads";

/**
 * Agendador de redes: YouTube (vídeo horizontal e Shorts). Usa o mesmo projeto
 * do Google Cloud do Google Meu Negócio (GOOGLE_BUSINESS_CLIENT_ID/SECRET), com a
 * "YouTube Data API v3" ativada. Guarda o refresh token cifrado em
 * SocialConnection.accessTokenEnc e gera um access token a cada envio.
 *
 * Shorts não tem flag na API: o YouTube classifica sozinho vídeo vertical/quadrado
 * de até 3 min. O formato REEL só acrescenta #Shorts ao título/descrição.
 */
// `youtube` (gerenciar a conta) é o que permite pôr o vídeo numa playlist; a capa só precisa de youtube.upload.
export const YOUTUBE_SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly", "https://www.googleapis.com/auth/yt-analytics.readonly", "https://www.googleapis.com/auth/youtube"] as const;

function requireEnv(name: "GOOGLE_BUSINESS_CLIENT_ID" | "GOOGLE_BUSINESS_CLIENT_SECRET"): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} não configurada.`);
  return value;
}

export function getYouTubeRedirectUri(): string {
  return `${getAppBaseUrl()}/api/integrations/youtube/oauth/callback`;
}

export function buildYouTubeAuthorizeUrl(state: string): string {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", requireEnv("GOOGLE_BUSINESS_CLIENT_ID"));
  url.searchParams.set("redirect_uri", getYouTubeRedirectUri());
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", YOUTUBE_SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent select_account");
  url.searchParams.set("state", state);
  return url.toString();
}

export class YouTubeApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "YouTubeApiError";
  }
}

async function errorFrom(response: Response): Promise<YouTubeApiError> {
  const body = (await response.json().catch(() => null)) as { error?: { message?: string } | string; error_description?: string } | null;
  const message = typeof body?.error === "object" ? body.error.message : body?.error_description ?? body?.error;
  return new YouTubeApiError(`YouTube ${response.status}: ${message ?? "erro na API"}`, response.status);
}

export async function exchangeYouTubeCode(code: string): Promise<{ access_token: string; refresh_token?: string }> {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: requireEnv("GOOGLE_BUSINESS_CLIENT_ID"), client_secret: requireEnv("GOOGLE_BUSINESS_CLIENT_SECRET"), redirect_uri: getYouTubeRedirectUri(), grant_type: "authorization_code" }),
    cache: "no-store",
  });
  if (!response.ok) throw await errorFrom(response);
  return response.json();
}

export async function refreshYouTubeAccessToken(refreshToken: string): Promise<string> {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ refresh_token: refreshToken, client_id: requireEnv("GOOGLE_BUSINESS_CLIENT_ID"), client_secret: requireEnv("GOOGLE_BUSINESS_CLIENT_SECRET"), grant_type: "refresh_token" }),
    cache: "no-store",
  });
  if (!response.ok) throw await errorFrom(response);
  return ((await response.json()) as { access_token: string }).access_token;
}

/** Canal escolhido na tela de consentimento do Google (conta de marca entra aqui). */
export async function fetchMyYouTubeChannel(token: string) {
  const response = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  if (!response.ok) throw await errorFrom(response);
  const body = (await response.json()) as { items?: { id: string; snippet: { title: string; customUrl?: string; thumbnails?: { default?: { url?: string } } } }[] };
  const channel = body.items?.[0];
  if (!channel) throw new Error("Esta conta Google não tem canal no YouTube.");
  return { id: channel.id, name: channel.snippet.title, username: channel.snippet.customUrl ?? null, pictureUrl: channel.snippet.thumbnails?.default?.url ?? null };
}

/** Título (máx. 100) e descrição (máx. 5000) a partir do título da peça e da legenda. */
export function youtubeMetadata(input: { title: string | null; caption: string; short: boolean }) {
  const lines = input.caption.split("\n");
  let title = (input.title?.trim() || lines[0]?.trim() || "Novo vídeo").replace(/[<>]/g, "");
  let description = (input.title?.trim() ? input.caption : lines.slice(1).join("\n")).trim().replace(/[<>]/g, "");
  if (input.short && !/#shorts/i.test(`${title} ${description}`)) {
    if (title.length <= 92) title = `${title} #Shorts`;
    else description = `${description}\n\n#Shorts`.trim();
  }
  return { title: title.slice(0, 100), description: description.slice(0, 5000) };
}

/** Envio resumível: cria a sessão com os metadados e manda o arquivo em streaming direto da origem. */
export async function publishToYouTube(input: {
  token: string;
  title: string | null;
  caption: string;
  videoUrl: string;
  short: boolean;
  privacy?: "public" | "unlisted" | "private";
  synthetic?: boolean;
  categoryId?: string;
  tags?: string[];
  notify?: boolean;
}) {
  const { title, description } = youtubeMetadata(input);
  const source = await fetch(input.videoUrl);
  if (!source.ok || !source.body) throw new Error("Não foi possível baixar o vídeo para enviar ao YouTube.");
  const length = source.headers.get("content-length");
  const contentType = source.headers.get("content-type") ?? "video/mp4";

  const init = await fetch(`https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status&notifySubscribers=${input.notify === false ? "false" : "true"}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.token}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": contentType,
      ...(length ? { "X-Upload-Content-Length": length } : {}),
    },
    body: JSON.stringify({
      snippet: { title, description, categoryId: input.categoryId || "22", ...(input.tags?.length ? { tags: input.tags } : {}) },
      status: { privacyStatus: input.privacy ?? "public", selfDeclaredMadeForKids: false, containsSyntheticMedia: !!input.synthetic },
    }),
  });
  if (!init.ok) throw await errorFrom(init);
  const uploadUrl = init.headers.get("location");
  if (!uploadUrl) throw new YouTubeApiError("O YouTube não abriu a sessão de envio.", 502);

  const upload = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": contentType, ...(length ? { "Content-Length": length } : {}) },
    body: source.body,
    // @ts-expect-error duplex é exigido pelo fetch do Node para corpo em streaming
    duplex: "half",
  });
  if (!upload.ok) throw await errorFrom(upload);
  const video = (await upload.json()) as { id?: string };
  if (!video.id) throw new YouTubeApiError("O YouTube recebeu o vídeo, mas não devolveu o identificador.", 502);
  return { externalPostId: video.id, permalink: input.short ? `https://www.youtube.com/shorts/${video.id}` : `https://www.youtube.com/watch?v=${video.id}` };
}

/** Capa personalizada (exige canal verificado por telefone). Imagem JPG/PNG até 2 MB. */
export async function setYouTubeThumbnail(token: string, videoId: string, imageUrl: string): Promise<void> {
  const source = await fetch(imageUrl);
  if (!source.ok) throw new Error("Não foi possível baixar a capa para o YouTube.");
  const bytes = new Uint8Array(await source.arrayBuffer());
  if (bytes.byteLength > 2 * 1024 * 1024) throw new Error("A capa passou de 2 MB, o limite do YouTube.");
  const res = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": source.headers.get("content-type") ?? "image/jpeg" },
    body: bytes,
  });
  if (!res.ok) {
    const err = await errorFrom(res);
    throw new Error(/forbidden|permission|verify/i.test(err.message) ? `Capa recusada: o canal precisa estar verificado por telefone no YouTube para usar capa personalizada (${err.message}).` : `Capa recusada pelo YouTube: ${err.message}`);
  }
}

export async function addVideoToPlaylist(token: string, playlistId: string, videoId: string): Promise<void> {
  const res = await fetch("https://www.googleapis.com/youtube/v3/playlistItems?part=snippet", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ snippet: { playlistId, resourceId: { kind: "youtube#video", videoId } } }),
  });
  if (!res.ok) {
    const err = await errorFrom(res);
    throw new Error(res.status === 403 ? "Sem permissão para mexer nas playlists: reconecte o YouTube do cliente no portal." : `Playlist: ${err.message}`);
  }
}

export async function listMyPlaylists(token: string): Promise<{ id: string; title: string }[]> {
  const out: { id: string; title: string }[] = [];
  let pageToken = "";
  for (let i = 0; i < 4; i++) {
    const url = new URL("https://www.googleapis.com/youtube/v3/playlists");
    url.search = new URLSearchParams({ part: "snippet", mine: "true", maxResults: "50", ...(pageToken ? { pageToken } : {}) }).toString();
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    if (!res.ok) throw await errorFrom(res);
    const body = (await res.json()) as { items?: { id: string; snippet: { title: string } }[]; nextPageToken?: string };
    out.push(...(body.items ?? []).map((p) => ({ id: p.id, title: p.snippet.title })));
    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
  }
  return out;
}

export interface YouTubeUpload { title: string; description: string; publishedAt: string }

/** Últimos envios do canal (playlist de uploads), pra reconhecer vídeo que já foi pro YouTube por fora do portal. */
export async function listRecentYouTubeUploads(token: string, max = 100): Promise<YouTubeUpload[]> {
  const headers = { Authorization: `Bearer ${token}` };
  const ch = await fetch("https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true", { headers, cache: "no-store" });
  if (!ch.ok) throw await errorFrom(ch);
  const uploads = ((await ch.json()) as { items?: { contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] }).items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) return [];
  const out: YouTubeUpload[] = [];
  let pageToken = "";
  while (out.length < max) {
    const url = new URL("https://www.googleapis.com/youtube/v3/playlistItems");
    url.search = new URLSearchParams({ part: "snippet", playlistId: uploads, maxResults: "50", ...(pageToken ? { pageToken } : {}) }).toString();
    const r = await fetch(url, { headers, cache: "no-store" });
    if (!r.ok) throw await errorFrom(r);
    const body = (await r.json()) as { items?: { snippet?: { title?: string; description?: string; publishedAt?: string } }[]; nextPageToken?: string };
    for (const it of body.items ?? []) out.push({ title: it.snippet?.title ?? "", description: it.snippet?.description ?? "", publishedAt: it.snippet?.publishedAt ?? "" });
    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
  }
  return out;
}

const words = (text: string) =>
  new Set(
    text
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/#\w+/g, " ")
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4),
  );

/**
 * O vídeo do Instagram já está no canal? Compara o texto (título/descrição do YouTube com a legenda) e a data
 * (publicado no YouTube entre 2 dias antes e 60 dias depois do Instagram).
 */
export function matchesYouTubeUpload(ig: { caption: string; timestamp: string }, uploads: YouTubeUpload[]): boolean {
  const caption = words(ig.caption);
  if (caption.size < 2) return false;
  const igAt = Date.parse(ig.timestamp);
  return uploads.some((u) => {
    const at = Date.parse(u.publishedAt);
    if (Number.isFinite(igAt) && Number.isFinite(at) && (at < igAt - 2 * 86_400_000 || at > igAt + 60 * 86_400_000)) return false;
    const title = [...words(u.title)];
    if (title.length >= 2 && title.filter((w) => caption.has(w)).length / title.length >= 0.6) return true;
    const desc = words(`${u.title} ${u.description}`);
    const head = [...caption].slice(0, 25);
    return head.length >= 4 && head.filter((w) => desc.has(w)).length / head.length >= 0.6;
  });
}
