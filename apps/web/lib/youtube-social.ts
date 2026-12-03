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
export const YOUTUBE_SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly", "https://www.googleapis.com/auth/yt-analytics.readonly"] as const;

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
export async function publishToYouTube(input: { token: string; title: string | null; caption: string; videoUrl: string; short: boolean }) {
  const { title, description } = youtubeMetadata(input);
  const source = await fetch(input.videoUrl);
  if (!source.ok || !source.body) throw new Error("Não foi possível baixar o vídeo para enviar ao YouTube.");
  const length = source.headers.get("content-length");
  const contentType = source.headers.get("content-type") ?? "video/mp4";

  const init = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.token}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": contentType,
      ...(length ? { "X-Upload-Content-Length": length } : {}),
    },
    body: JSON.stringify({ snippet: { title, description, categoryId: "22" }, status: { privacyStatus: "public", selfDeclaredMadeForKids: false } }),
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
