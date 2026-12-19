import { getAppBaseUrl } from "@/lib/meta-ads";
import { imagesToPdf } from "@/lib/images-to-pdf";
import { RetryableSocialError } from "@/lib/meta-social";

/**
 * Agendador de redes — LinkedIn (Páginas de empresa), mesmo espírito de
 * lib/meta-social.ts: sem SDK, `fetch` direto na API, um app próprio
 * ("Zenite Flow" no LinkedIn Developer Portal) com o produto "Community
 * Management API". Publica só em nome de Organization (Company Page), nunca
 * em nome de perfil pessoal.
 */
const LINKEDIN_VERSION = "202601"; // formato YYYYMM exigido no header LinkedIn-Version
const API = "https://api.linkedin.com/rest";

// r_basicprofile: quem conecta a página já fica salvo como opção de marcação (@) nos posts.
// w_organization_social_feed: comentar como a página (primeiro comentário).
export const LINKEDIN_SOCIAL_SCOPES = ["w_organization_social", "r_organization_social", "rw_organization_admin", "r_basicprofile", "w_organization_social_feed"] as const;

function requireEnv(name: "LINKEDIN_CLIENT_ID" | "LINKEDIN_CLIENT_SECRET"): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} não configurada.`);
  return value;
}

export function getLinkedInOAuthRedirectUri(): string {
  return `${getAppBaseUrl()}/api/integrations/linkedin/oauth/callback`;
}

export function buildLinkedInAuthorizeUrl(state: string): string {
  const url = new URL("https://www.linkedin.com/oauth/v2/authorization");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", requireEnv("LINKEDIN_CLIENT_ID"));
  url.searchParams.set("redirect_uri", getLinkedInOAuthRedirectUri());
  url.searchParams.set("state", state);
  url.searchParams.set("scope", LINKEDIN_SOCIAL_SCOPES.join(" "));
  return url.toString();
}

export class LinkedInApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body: unknown,
  ) {
    super(message);
    this.name = "LinkedInApiError";
  }
}

function linkedinErrorMessage(body: unknown): string {
  const b = body as { message?: string } | null;
  return b?.message ?? "Erro na API do LinkedIn.";
}

async function restRequest<T>(
  path: string,
  token: string,
  init: { method?: string; body?: unknown; extraHeaders?: Record<string, string> } = {},
): Promise<T> {
  const response = await fetch(path.startsWith("https://") ? path : `${API}${path}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "LinkedIn-Version": LINKEDIN_VERSION,
      "X-Restli-Protocol-Version": "2.0.0",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.extraHeaders,
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  if (!response.ok) throw new LinkedInApiError(linkedinErrorMessage(body), response.status, body);
  return body as T;
}

export interface LinkedInTokenResponse {
  access_token: string;
  expires_in: number; // segundos (~5.184.000, 60 dias)
}

/** Troca o `code` do diálogo de autorização pelo token de usuário. Sem refresh token: expirado, só reconectando. */
export async function exchangeLinkedInCodeForToken(code: string): Promise<LinkedInTokenResponse> {
  const response = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: getLinkedInOAuthRedirectUri(),
      client_id: requireEnv("LINKEDIN_CLIENT_ID"),
      client_secret: requireEnv("LINKEDIN_CLIENT_SECRET"),
    }),
    cache: "no-store",
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new LinkedInApiError(linkedinErrorMessage(body), response.status, body);
  return body as LinkedInTokenResponse;
}

export interface LinkedInOrganizationOption {
  urn: string; // "urn:li:organization:12345"
  id: string; // "12345"
  name: string;
  pictureUrl: string | null;
}

/** Organizations que o usuário administra (precisa ser ADMINISTRATOR aprovado, mesmo papel de quem publica à mão). */
export async function fetchLinkedInOrganizations(userAccessToken: string): Promise<LinkedInOrganizationOption[]> {
  const acls = await restRequest<{ elements: { organization: string }[] }>(
    "/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED",
    userAccessToken,
  );
  const options: LinkedInOrganizationOption[] = [];
  for (const el of acls.elements) {
    const id = el.organization.split(":").pop()!;
    try {
      const org = await restRequest<{
        localizedName: string;
        logoV2?: { original?: string };
      }>(`/organizations/${id}`, userAccessToken);
      let pictureUrl: string | null = null;
      // `logoV2.original` é um URN de imagem (ex.: urn:li:digitalmediaAsset:C...), precisa resolver via Assets API.
      if (org.logoV2?.original) {
        try {
          const asset = await restRequest<{ downloadUrl?: string }>(`/digitalmediaAssets/${encodeURIComponent(org.logoV2.original.split(":").pop()!)}`, userAccessToken);
          pictureUrl = asset.downloadUrl ?? null;
        } catch {
          pictureUrl = null;
        }
      }
      options.push({ urn: el.organization, id, name: org.localizedName, pictureUrl });
    } catch {
      options.push({ urn: el.organization, id, name: `Organização ${id}`, pictureUrl: null });
    }
  }
  return options;
}

export interface LinkedInPublishMedia {
  url: string;
  isVideo: boolean;
}

export interface LinkedInPublishResult {
  externalPostId: string;
  permalink: string | null;
}

async function uploadLinkedInImage(organizationUrn: string, token: string, imageUrl: string): Promise<string> {
  const init = await restRequest<{ value: { uploadUrl: string; image: string } }>("/images?action=initializeUpload", token, {
    method: "POST",
    body: { initializeUploadRequest: { owner: organizationUrn } },
  });
  const sourceImage = await fetch(imageUrl);
  if (!sourceImage.ok) throw new Error("Não foi possível baixar a imagem para enviar ao LinkedIn.");
  const bytes = await sourceImage.arrayBuffer();
  const upload = await fetch(init.value.uploadUrl, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}` },
    body: bytes,
  });
  if (!upload.ok) throw new Error("O LinkedIn recusou o envio da imagem.");
  return init.value.image;
}

/** Vídeo: initializeUpload → PUT de cada pedaço (guarda o ETag) → finalizeUpload. O processamento é conferido depois. */
async function uploadLinkedInVideo(organizationUrn: string, token: string, videoUrl: string): Promise<string> {
  const source = await fetch(videoUrl);
  if (!source.ok) throw new Error("Não foi possível baixar o vídeo para enviar ao LinkedIn.");
  const bytes = new Uint8Array(await source.arrayBuffer());
  const init = await restRequest<{ value: { video: string; uploadToken?: string; uploadInstructions: { uploadUrl: string; firstByte: number; lastByte: number }[] } }>("/videos?action=initializeUpload", token, {
    method: "POST",
    body: { initializeUploadRequest: { owner: organizationUrn, fileSizeBytes: bytes.byteLength, uploadCaptions: false, uploadThumbnail: false } },
  });
  const partIds: string[] = [];
  for (const part of init.value.uploadInstructions) {
    const put = await fetch(part.uploadUrl, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: bytes.slice(part.firstByte, part.lastByte + 1) });
    const etag = put.headers.get("etag");
    if (!put.ok || !etag) throw new Error("O LinkedIn recusou o envio do vídeo.");
    partIds.push(etag);
  }
  await restRequest("/videos?action=finalizeUpload", token, {
    method: "POST",
    body: { finalizeUploadRequest: { video: init.value.video, uploadToken: init.value.uploadToken ?? "", uploadedPartIds: partIds } },
  });
  return init.value.video;
}

/**
 * O post só pode sair com o vídeo processado. Espera dentro do tempo que sobra; se não der,
 * devolve como "processando" (o vídeo fica guardado e o publicador confere de novo em 1 min).
 */
async function waitLinkedInVideo(token: string, videoUrn: string, budgetMs: number): Promise<void> {
  const deadline = Date.now() + Math.max(0, budgetMs);
  for (;;) {
    const status = await restRequest<{ status?: string }>(`/videos/${encodeURIComponent(videoUrn)}`, token).catch(() => null);
    if (status?.status === "AVAILABLE") return;
    if (status?.status === "PROCESSING_FAILED") throw new Error("O LinkedIn não conseguiu processar o vídeo.");
    if (Date.now() + 3_000 > deadline) throw new RetryableSocialError("O LinkedIn ainda está processando o vídeo.", videoUrn);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
}

/** Carrossel: junta as imagens num PDF e sobe como documento (initializeUpload → PUT). */
async function uploadLinkedInDocument(organizationUrn: string, token: string, imageUrls: string[], title: string): Promise<string> {
  const images: Buffer[] = [];
  for (const url of imageUrls) {
    const source = await fetch(url);
    if (!source.ok) throw new Error("Não foi possível baixar uma das imagens do carrossel para o LinkedIn.");
    images.push(Buffer.from(await source.arrayBuffer()));
  }
  const pdf = imagesToPdf(images, title);
  if (pdf.byteLength > 100 * 1024 * 1024) throw new Error("O PDF do carrossel passou de 100 MB, o limite do LinkedIn. Use imagens menores.");
  const init = await restRequest<{ value: { uploadUrl: string; document: string } }>("/documents?action=initializeUpload", token, {
    method: "POST",
    body: { initializeUploadRequest: { owner: organizationUrn } },
  });
  const upload = await fetch(init.value.uploadUrl, { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/pdf" }, body: new Uint8Array(pdf) });
  if (!upload.ok) throw new Error("O LinkedIn recusou o envio do PDF do carrossel.");
  return init.value.document;
}

async function waitLinkedInDocument(token: string, documentUrn: string, budgetMs: number): Promise<void> {
  const deadline = Date.now() + Math.max(0, budgetMs);
  for (;;) {
    const status = await restRequest<{ status?: string }>(`/documents/${encodeURIComponent(documentUrn)}`, token).catch(() => null);
    if (status?.status === "AVAILABLE") return;
    if (status?.status === "PROCESSING_FAILED") throw new Error("O LinkedIn não conseguiu processar o PDF do carrossel.");
    if (Date.now() + 3_000 > deadline) throw new RetryableSocialError("O LinkedIn ainda está processando o PDF do carrossel.", documentUrn);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
}

/** Menção no texto do post: `@[Nome](urn:li:person:xxx)` (formato "little text" do LinkedIn). */
export const linkedinMention = (name: string, urn: string) => `@[${name.replace(/[[\]()]/g, "")}](${urn})`;
const MENTION_RE = /(@\[[^\]\n]{1,100}\]\(urn:li:(?:person|organization):[A-Za-z0-9_-]+\))/;

/**
 * Legenda → "little text" do LinkedIn: escapa os caracteres reservados (senão o texto some depois de um
 * parêntese), vira #hashtag no formato próprio e mantém as menções intactas.
 */
export function toLinkedInCommentary(caption: string): string {
  return caption
    .split(MENTION_RE)
    .map((part, i) =>
      i % 2
        ? // Na menção, nome e URN também escapam os reservados (URN com "_" quebra o post inteiro em texto cru).
          part.replace(/^@\[([^\]]*)\]\(([^)]*)\)$/, (_m, name: string, urn: string) => `@[${name.replace(/[|{}@<>#\\*_~]/g, "\\$&")}](${urn.replace(/[|{}@<>#\\*_~]/g, "\\$&")})`)
        : part.replace(/#([\p{L}\p{N}_]+)|[|{}@[\]()<>#\\*_~]/gu, (m, tag?: string) => (tag ? `{hashtag|\\#|${tag.replace(/_/g, "\\_")}}` : `\\${m}`)),
    )
    .join("");
}

/** Escopo mínimo pra pessoa (sócio) autorizar o próprio perfil e virar opção de marcação. */
export function buildLinkedInMemberAuthorizeUrl(state: string): string {
  const url = new URL("https://www.linkedin.com/oauth/v2/authorization");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", requireEnv("LINKEDIN_CLIENT_ID"));
  url.searchParams.set("redirect_uri", getLinkedInOAuthRedirectUri());
  url.searchParams.set("state", state);
  // Mesmos escopos da conexão da página: reautorizar com menos escopos não pode atrapalhar o token dela.
  url.searchParams.set("scope", LINKEDIN_SOCIAL_SCOPES.join(" "));
  return url.toString();
}

/** Quem autorizou: id (vira urn:li:person) e nome como aparece no LinkedIn. */
export async function fetchLinkedInMe(token: string): Promise<{ urn: string; name: string }> {
  const response = await fetch("https://api.linkedin.com/v2/me", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  const body = (await response.json().catch(() => null)) as { id?: string; localizedFirstName?: string; localizedLastName?: string } | null;
  if (!response.ok || !body?.id) throw new LinkedInApiError(linkedinErrorMessage(body), response.status, body);
  return { urn: `urn:li:person:${body.id}`, name: [body.localizedFirstName, body.localizedLastName].filter(Boolean).join(" ").trim() || "Perfil do LinkedIn" };
}

/**
 * Publica no feed da Organization (Página de empresa). Suporta texto puro ou
 * texto + uma imagem. Vídeo e carrossel de várias imagens ainda não — o
 * LinkedIn exige upload multipart em pedaços para vídeo, deixado para quando
 * houver demanda real.
 */
export async function publishToLinkedInOrganization(input: {
  organizationUrn: string;
  token: string;
  caption: string;
  media: LinkedInPublishMedia[];
  /** Vídeo já enviado numa tentativa anterior (ainda processando): reaproveita, nunca envia de novo. */
  videoUrn?: string | null;
  /** Tempo que esta execução ainda tem; o vídeo que não ficar pronto nele volta como "processando". */
  budgetMs?: number;
  onVideoUploaded?: (videoUrn: string) => Promise<void>;
  /** Carrossel (2+ imagens): título do documento PDF que aparece em cima dele. */
  documentTitle?: string | null;
  /** Enquete nativa (sem mídia). */
  poll?: { question: string; options: string[]; duration: string } | null;
}): Promise<LinkedInPublishResult> {
  const { organizationUrn, token, caption, media } = input;
  const started = Date.now();
  if (input.poll && media.length) throw new Error("Enquete do LinkedIn não leva imagem nem vídeo. Tire os arquivos ou a enquete.");
  if (media.length > 1 && media.some((m) => m.isVideo)) throw new Error("O carrossel do LinkedIn vira um PDF e só aceita imagens, sem vídeo.");
  const isDocument = media.length > 1 || Boolean(input.videoUrn?.startsWith("urn:li:document:"));
  const documentTitle = (input.documentTitle?.trim() || caption.split("\n").find((l) => l.trim())?.trim() || "Carrossel").slice(0, 100);

  const one = media[0];
  let mediaId: string | null = null;
  if (input.videoUrn) {
    mediaId = input.videoUrn;
  } else if (media.length > 1) {
    mediaId = await uploadLinkedInDocument(organizationUrn, token, media.map((m) => m.url), documentTitle);
    await input.onVideoUploaded?.(mediaId);
  } else if (one?.isVideo) {
    mediaId = await uploadLinkedInVideo(organizationUrn, token, one.url);
    await input.onVideoUploaded?.(mediaId);
  } else if (one) {
    mediaId = await uploadLinkedInImage(organizationUrn, token, one.url);
  }
  if (isDocument) {
    await waitLinkedInDocument(token, mediaId!, (input.budgetMs ?? 60_000) - (Date.now() - started) - 10_000);
  } else if (input.videoUrn || one?.isVideo) {
    await waitLinkedInVideo(token, mediaId!, (input.budgetMs ?? 60_000) - (Date.now() - started) - 10_000);
  }
  const content = input.poll
    ? { poll: { question: input.poll.question, options: input.poll.options.map((text) => ({ text })), settings: { duration: input.poll.duration } } }
    : mediaId
      ? { media: isDocument ? { id: mediaId, title: documentTitle } : { id: mediaId } }
      : undefined;

  const response = await fetch(`${API}/posts`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "LinkedIn-Version": LINKEDIN_VERSION,
      "X-Restli-Protocol-Version": "2.0.0",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      author: organizationUrn,
      commentary: toLinkedInCommentary(caption),
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
      ...(content ? { content } : {}),
    }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new LinkedInApiError(linkedinErrorMessage(body), response.status, body);
  }
  // O LinkedIn devolve o id do post no header `x-restli-id`, sem corpo.
  const postId = response.headers.get("x-restli-id");
  if (!postId) throw new Error("O LinkedIn publicou, mas não devolveu o identificador do post.");
  return { externalPostId: postId, permalink: `https://www.linkedin.com/feed/update/${encodeURIComponent(postId)}/` };
}
