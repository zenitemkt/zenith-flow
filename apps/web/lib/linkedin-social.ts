import { getAppBaseUrl } from "@/lib/meta-ads";

/**
 * Agendador de redes — LinkedIn (Páginas de empresa), mesmo espírito de
 * lib/meta-social.ts: sem SDK, `fetch` direto na API, um app próprio
 * ("Zenite Flow" no LinkedIn Developer Portal) com o produto "Community
 * Management API". Publica só em nome de Organization (Company Page), nunca
 * em nome de perfil pessoal.
 */
const LINKEDIN_VERSION = "202601"; // formato YYYYMM exigido no header LinkedIn-Version
const API = "https://api.linkedin.com/rest";

export const LINKEDIN_SOCIAL_SCOPES = ["w_organization_social", "r_organization_social", "rw_organization_admin"] as const;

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
}): Promise<LinkedInPublishResult> {
  const { organizationUrn, token, caption, media } = input;
  if (media.length > 1) throw new Error("O LinkedIn ainda só publica texto ou uma imagem por post neste sistema, não várias.");
  if (media.length === 1 && media[0]!.isVideo) throw new Error("Publicação de vídeo no LinkedIn ainda não está disponível neste sistema.");

  const content = media.length === 1 ? { media: { id: await uploadLinkedInImage(organizationUrn, token, media[0]!.url) } } : undefined;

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
      commentary: caption,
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
