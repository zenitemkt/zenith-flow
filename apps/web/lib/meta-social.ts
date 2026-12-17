import { META_GRAPH_API_VERSION, MetaApiError, getMetaOAuthRedirectUri } from "@/lib/meta-ads";

/**
 * Agendador de redes (2026-10-20): conectar Página do Facebook + Instagram
 * profissional de um cliente e publicar neles. Mesmo app da Meta e mesma
 * URL de retorno do OAuth de Ads (`flow: "social"` no state separa os dois),
 * pra não precisar cadastrar outra URL no painel da Meta.
 *
 * Sem SDK, `fetch` direto na Graph API — mesmo padrão de lib/meta-ads.ts.
 */
const GRAPH = `https://graph.facebook.com/${META_GRAPH_API_VERSION}`;

/**
 * Permissões do fluxo de publicação + mini-chat de Instagram (Blueprint de
 * Automações, seção 4 — reaproveita esta MESMA conexão/token de Página em
 * vez de um fluxo de OAuth separado, só com escopo a mais: `pages_messaging`
 * e `pages_manage_metadata`). `instagram_manage_messages`/
 * `instagram_manage_comments` foram tentados primeiro mas a Meta rejeita
 * esses dois nomes nesse app ("Invalid Scopes" direto no diálogo, antes de
 * mostrar a tela) — `pages_messaging` sozinho já é a permissão exigida pra
 * assinar os campos de mensagem (confirmado pelo próprio erro da API ao
 * tentar assinar o webhook). Em modo desenvolvimento do app, quem tem papel
 * no app (admin) pode usá-las sem App Review, nas Páginas que já administra
 * — o caso da Zenite hoje.
 */
export const META_SOCIAL_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  // Números da Página (aba Desempenho do cliente): sem ela a Meta devolve os insights vazios.
  "read_insights",
  "pages_manage_posts",
  // Primeiro comentário automático nos posts da Página.
  "pages_manage_engagement",
  "pages_manage_metadata",
  "pages_messaging",
  "instagram_basic",
  "instagram_content_publish",
  "business_management",
  // Business Discovery exige ads_read/ads_management quando a Página é administrada via Business Manager.
  // A Zenite já usa ads_read no mesmo app para o módulo de tráfego.
  "ads_read",
] as const;

function requireEnv(name: "META_APP_ID"): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} não configurada.`);
  return value;
}

export function buildMetaSocialAuthorizeUrl(state: string, extraScopes: readonly string[] = []): string {
  const url = new URL(`https://www.facebook.com/${META_GRAPH_API_VERSION}/dialog/oauth`);
  url.searchParams.set("client_id", requireEnv("META_APP_ID"));
  url.searchParams.set("redirect_uri", getMetaOAuthRedirectUri());
  url.searchParams.set("state", state);
  // Permissões extras ligadas por variável (ex.: instagram_manage_insights para a Análise de Concorrentes):
  // só entram depois de adicionadas ao app na Meta, senão a tela de autorização dá "Invalid Scopes".
  const envScopes = (process.env.META_SOCIAL_EXTRA_SCOPES ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  url.searchParams.set("scope", Array.from(new Set([...META_SOCIAL_SCOPES, ...extraScopes, ...envScopes])).join(","));
  url.searchParams.set("response_type", "code");
  // Sempre mostra a tela de escolha de Páginas, mesmo que já tenha autorizado antes (pra incluir Páginas novas).
  url.searchParams.set("auth_type", "rerequest");
  return url.toString();
}

function graphErrorMessage(body: unknown): string {
  const error = (body as { error?: { message?: string; error_user_msg?: string; error_user_title?: string } } | null)?.error;
  return error?.error_user_msg ?? error?.message ?? "Erro na Graph API da Meta.";
}

async function graphGet<T>(path: string, params: Record<string, string>): Promise<T> {
  const url = path.startsWith("https://") ? new URL(path) : new URL(`${GRAPH}${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = await fetch(url, { method: "GET", cache: "no-store" });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new MetaApiError(graphErrorMessage(body), response.status, body);
  return body as T;
}

async function graphPost<T>(path: string, params: Record<string, string>): Promise<T> {
  const response = await fetch(`${GRAPH}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
    cache: "no-store",
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new MetaApiError(graphErrorMessage(body), response.status, body);
  return body as T;
}

// ---------------------------------------------------------------------------
// Páginas e Instagram do usuário que autorizou
// ---------------------------------------------------------------------------

export interface MetaPageOption {
  id: string;
  name: string;
  accessToken: string;
  pictureUrl: string | null;
  instagram: { id: string; username: string | null; pictureUrl: string | null } | null;
}

interface RawPage {
  id: string;
  name: string;
  access_token: string;
  picture?: { data?: { url?: string } };
  instagram_business_account?: { id: string; username?: string; profile_picture_url?: string };
}

/**
 * Páginas que o usuário administra (inclui as dos clientes geridas pelo
 * Gerenciador de Negócios). O token de Página obtido a partir de um token de
 * usuário de longa duração não expira — é ele que guardamos.
 */
export async function fetchMetaPages(userAccessToken: string): Promise<MetaPageOption[]> {
  const pages: MetaPageOption[] = [];
  let next: string | null = `${GRAPH}/me/accounts`;
  let params: Record<string, string> = {
    access_token: userAccessToken,
    fields: "id,name,access_token,picture{url},instagram_business_account{id,username,profile_picture_url}",
    limit: "100",
  };
  for (let page = 0; next && page < 5; page++) {
    const result: { data: RawPage[]; paging?: { next?: string } } = await graphGet(next, params);
    for (const raw of result.data) {
      pages.push({
        id: raw.id,
        name: raw.name,
        accessToken: raw.access_token,
        pictureUrl: raw.picture?.data?.url ?? null,
        instagram: raw.instagram_business_account
          ? {
              id: raw.instagram_business_account.id,
              username: raw.instagram_business_account.username ?? null,
              pictureUrl: raw.instagram_business_account.profile_picture_url ?? null,
            }
          : null,
      });
    }
    next = result.paging?.next ?? null;
    params = {}; // a URL `next` já traz todos os parâmetros
  }
  return pages.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

// ---------------------------------------------------------------------------
// Publicação
// ---------------------------------------------------------------------------

export interface PublishMedia {
  url: string;
  isVideo: boolean;
}

export interface PublishResult {
  externalPostId: string;
  permalink: string | null;
}

/** Erro que vale tentar de novo mais tarde (mídia ainda processando, instabilidade). */
export class RetryableSocialError extends Error {
  constructor(
    message: string,
    public readonly containerId?: string,
  ) {
    super(message);
    this.name = "RetryableSocialError";
  }
}

// ----- Facebook (Página) -----

/**
 * Procura na Página um post publicado depois de `since` com a mesma legenda: usado quando a
 * função caiu no meio do envio (timeout) e não sabemos se a Meta chegou a publicar.
 */
export async function findPublishedFacebookPost(input: { pageId: string; token: string; caption: string; since: Date }): Promise<PublishResult | null> {
  const norm = (t: string | undefined | null) => (t ?? "").replace(/\s+/g, " ").trim().slice(0, 80).toLowerCase();
  const want = norm(input.caption);
  const since = String(Math.floor(input.since.getTime() / 1000));
  const lists = await Promise.all([
    graphGet<{ data?: { id: string; message?: string; permalink_url?: string }[] }>(`/${input.pageId}/published_posts`, { access_token: input.token, fields: "id,message,permalink_url", since, limit: "25" }).then((b) => (b.data ?? []).map((p) => ({ id: p.id, text: p.message, permalink: p.permalink_url }))).catch(() => []),
    graphGet<{ data?: { id: string; description?: string; permalink_url?: string }[] }>(`/${input.pageId}/videos`, { access_token: input.token, fields: "id,description,permalink_url", since, limit: "25" }).then((b) => (b.data ?? []).map((p) => ({ id: p.id, text: p.description, permalink: p.permalink_url }))).catch(() => []),
  ]);
  const hit = lists.flat().find((p) => (want ? norm(p.text) === want : true));
  if (!hit) return null;
  const permalink = hit.permalink ? (hit.permalink.startsWith("http") ? hit.permalink : `https://www.facebook.com${hit.permalink}`) : null;
  return { externalPostId: hit.id, permalink };
}

export async function publishToFacebookPage(input: {
  pageId: string;
  token: string;
  caption: string;
  media: PublishMedia[];
  aiGenerated?: boolean;
}): Promise<PublishResult> {
  const { pageId, token, caption, media } = input;
  let postId: string;

  if (media.length === 0) {
    postId = (await graphPost<{ id: string }>(`/${pageId}/feed`, { access_token: token, message: caption })).id;
  } else if (media.length === 1 && media[0]!.isVideo) {
    const params = { access_token: token, file_url: media[0]!.url, description: caption };
    // Rótulo de IA em vídeo de Página não é documentado pela Meta: tenta e, se recusar o campo, publica sem.
    const video = input.aiGenerated
      ? await graphPost<{ id: string }>(`/${pageId}/videos`, { ...params, is_ai_generated: "true" }).catch((error: unknown) => {
          if (error instanceof Error && /is_ai_generated|param/i.test(error.message)) return graphPost<{ id: string }>(`/${pageId}/videos`, params);
          throw error;
        })
      : await graphPost<{ id: string }>(`/${pageId}/videos`, params);
    postId = video.id;
  } else if (media.length === 1) {
    const photo = await graphPost<{ id: string; post_id?: string }>(`/${pageId}/photos`, {
      access_token: token,
      url: media[0]!.url,
      caption,
    });
    postId = photo.post_id ?? photo.id;
  } else {
    if (media.some((m) => m.isVideo)) {
      throw new Error("O Facebook não aceita carrossel com vídeo. Publique só imagens ou um vídeo sozinho.");
    }
    // Várias fotos: sobe cada uma sem publicar e cria um único post com todas.
    const attached: Record<string, string> = {};
    for (const [index, item] of media.entries()) {
      const photo = await graphPost<{ id: string }>(`/${pageId}/photos`, {
        access_token: token,
        url: item.url,
        published: "false",
      });
      attached[`attached_media[${index}]`] = JSON.stringify({ media_fbid: photo.id });
    }
    postId = (await graphPost<{ id: string }>(`/${pageId}/feed`, { access_token: token, message: caption, ...attached })).id;
  }

  let permalink: string | null = null;
  try {
    permalink = (await graphGet<{ permalink_url?: string }>(`/${postId}`, { access_token: token, fields: "permalink_url" })).permalink_url ?? null;
  } catch {
    // Vídeo recém-enviado ainda não tem post consultável — sem link, mas publicado.
  }
  return { externalPostId: postId, permalink };
}

/**
 * Reels na Página do Facebook (um vídeo vertical, 3 a 90 s). Mesmo envio em três fases do Story:
 * start em /video_reels (video_id + upload_url), envio pela URL pública (`file_url` no rupload) e
 * finish com video_state=PUBLISHED e a legenda. A Meta termina o processamento sozinha depois do
 * finish; o id do Reels é o video_id. Antes disso, Reels agendado saía como vídeo comum da Página.
 */
export async function publishFacebookReel(input: { pageId: string; token: string; caption: string; media: PublishMedia[] }): Promise<PublishResult> {
  const { pageId, token, caption, media } = input;
  if (media.length !== 1 || !media[0]!.isVideo) throw new Error("Reels do Facebook precisa de exatamente um vídeo.");
  const start = await graphPost<{ video_id: string; upload_url: string }>(`/${pageId}/video_reels`, {
    access_token: token,
    upload_phase: "start",
  });
  const upload = await fetch(start.upload_url, {
    method: "POST",
    headers: { Authorization: `OAuth ${token}`, file_url: media[0]!.url },
    cache: "no-store",
  });
  const uploadBody = await upload.json().catch(() => null);
  if (!upload.ok) throw new MetaApiError(graphErrorMessage(uploadBody), upload.status, uploadBody);
  const finish = await graphPost<{ success?: boolean; post_id?: string }>(`/${pageId}/video_reels`, {
    access_token: token,
    upload_phase: "finish",
    video_id: start.video_id,
    video_state: "PUBLISHED",
    ...(caption ? { description: caption } : {}),
  });
  if (finish.success === false) throw new MetaApiError("O Facebook não aceitou publicar o Reels.", 400, finish);
  return { externalPostId: finish.post_id ?? start.video_id, permalink: `https://www.facebook.com/reel/${start.video_id}` };
}

/**
 * Story na Página do Facebook (um arquivo, sem legenda — a API não tem texto em story).
 * Foto: sobe sem publicar em /photos e publica em /photo_stories.
 * Vídeo: /video_stories em três fases — start (devolve video_id e upload_url),
 * envio pela URL pública (`file_url` no rupload) e finish, que publica.
 * Mesmas permissões do feed (`pages_manage_posts`). Story não tem permalink.
 */
export async function publishFacebookStory(input: { pageId: string; token: string; media: PublishMedia[] }): Promise<PublishResult> {
  const { pageId, token, media } = input;
  if (media.length !== 1) throw new Error("Story aceita um arquivo só.");
  const item = media[0]!;

  if (!item.isVideo) {
    const photo = await graphPost<{ id: string }>(`/${pageId}/photos`, { access_token: token, url: item.url, published: "false" });
    const story = await graphPost<{ success?: boolean; post_id?: string }>(`/${pageId}/photo_stories`, {
      access_token: token,
      photo_id: photo.id,
    });
    return { externalPostId: story.post_id ?? photo.id, permalink: null };
  }

  const start = await graphPost<{ video_id: string; upload_url: string }>(`/${pageId}/video_stories`, {
    access_token: token,
    upload_phase: "start",
  });
  const upload = await fetch(start.upload_url, {
    method: "POST",
    headers: { Authorization: `OAuth ${token}`, file_url: item.url },
    cache: "no-store",
  });
  const uploadBody = await upload.json().catch(() => null);
  if (!upload.ok) throw new MetaApiError(graphErrorMessage(uploadBody), upload.status, uploadBody);
  const story = await graphPost<{ success?: boolean; post_id?: string }>(`/${pageId}/video_stories`, {
    access_token: token,
    upload_phase: "finish",
    video_id: start.video_id,
  });
  return { externalPostId: story.post_id ?? start.video_id, permalink: null };
}

// ----- Instagram -----

type IgFormat = "FEED" | "REEL" | "STORY";

async function igContainerStatus(containerId: string, token: string): Promise<string> {
  const result = await graphGet<{ status_code?: string }>(`/${containerId}`, { access_token: token, fields: "status_code" });
  return result.status_code ?? "FINISHED";
}

/** Espera o container (vídeo) ficar pronto dentro do tempo disponível; devolve o último status. */
async function waitForContainer(containerId: string, token: string, budgetMs: number): Promise<string> {
  const deadline = Date.now() + budgetMs;
  let status = await igContainerStatus(containerId, token);
  while (status === "IN_PROGRESS" && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 4000));
    status = await igContainerStatus(containerId, token);
  }
  return status;
}

async function createIgItemContainer(
  igUserId: string,
  token: string,
  item: PublishMedia,
  opts: { caption?: string; format: IgFormat; carouselItem?: boolean; collaborators?: string[]; coverUrl?: string | null; thumbOffsetMs?: number | null; trialStrategy?: string | null; aiGenerated?: boolean; userTags?: { username: string; x: number; y: number }[]; locationId?: string | null; shareToFeed?: boolean },
): Promise<string> {
  const params: Record<string, string> = { access_token: token };
  // Marcação de perfis: foto leva posição (0-1); Reels só o @. Story não aceita pela API.
  if (opts.format !== "STORY" && opts.userTags?.length) {
    params.user_tags = JSON.stringify(item.isVideo ? opts.userTags.map((t) => ({ username: t.username })) : opts.userTags.map((t) => ({ username: t.username, x: Number(t.x.toFixed(3)), y: Number(t.y.toFixed(3)) })));
  }
  if (!opts.carouselItem && opts.format !== "STORY" && opts.locationId) params.location_id = opts.locationId;
  // Collab: até 3 perfis convidados (feed e Reels; Story e itens de carrossel não aceitam).
  if (!opts.carouselItem && opts.format !== "STORY" && opts.collaborators?.length) params.collaborators = JSON.stringify(opts.collaborators.slice(0, 3));
  if (opts.carouselItem) {
    params.is_carousel_item = "true";
    if (item.isVideo) {
      params.media_type = "VIDEO";
      params.video_url = item.url;
    } else params.image_url = item.url;
  } else if (opts.format === "STORY") {
    params.media_type = "STORIES";
    if (item.isVideo) params.video_url = item.url;
    else params.image_url = item.url;
  } else if (item.isVideo) {
    params.media_type = "REELS";
    params.video_url = item.url;
    params.share_to_feed = opts.shareToFeed === false ? "false" : "true";
    // Capa: imagem enviada ou um momento do vídeo.
    // Reel de teste: aparece só para não seguidores.
    if (opts.trialStrategy === "MANUAL" || opts.trialStrategy === "SS_PERFORMANCE") params.trial_params = JSON.stringify({ graduation_strategy: opts.trialStrategy });
    if (opts.coverUrl) params.cover_url = opts.coverUrl;
    else if (opts.thumbOffsetMs != null) params.thumb_offset = String(Math.max(0, Math.round(opts.thumbOffsetMs)));
  } else {
    params.image_url = item.url;
  }
  if (opts.caption && opts.format !== "STORY" && !opts.carouselItem) params.caption = opts.caption;
  // Rótulo de IA: só no container principal (em item de carrossel a Meta dá erro).
  if (opts.aiGenerated && !opts.carouselItem) params.is_ai_generated = "true";
  return (await graphPost<{ id: string }>(`/${igUserId}/media`, params)).id;
}

/**
 * Publica no Instagram: cria o container (ou os filhos + carrossel), espera
 * vídeo processar e publica. Se o vídeo não ficar pronto no tempo da função,
 * lança `RetryableSocialError` com o `containerId` — o cron termina depois
 * via `finishInstagramContainer`.
 */
export async function publishToInstagram(input: {
  igUserId: string;
  token: string;
  caption: string;
  media: PublishMedia[];
  format: IgFormat;
  budgetMs: number;
  collaborators?: string[];
  coverUrl?: string | null;
  thumbOffsetMs?: number | null;
  trialStrategy?: string | null;
  aiGenerated?: boolean;
  /**
   * Chamado assim que o container é criado, antes de esperar o processamento —
   * salva o id logo de cara pra, se a função cair no meio (timeout/queda da
   * plataforma), a próxima tentativa reaproveitar este container (via
   * `finishInstagramContainer`) em vez de criar outro vídeo do zero e publicar
   * duplicado.
   */
  onContainerCreated?: (containerId: string) => Promise<void>;
  /** Marcação, local e Reels no feed (SocialPost.extras.instagram). */
  extras?: { userTags?: { username: string; x: number; y: number }[]; locationId?: string; shareToFeed?: boolean } | null;
}): Promise<PublishResult> {
  const { igUserId, token, caption, media, format, budgetMs, collaborators, coverUrl, thumbOffsetMs, trialStrategy, aiGenerated, onContainerCreated } = input;
  const userTags = input.extras?.userTags;
  const locationId = input.extras?.locationId ?? null;
  if (media.length === 0) throw new Error("O Instagram exige pelo menos uma imagem ou vídeo.");
  if (format === "STORY" && media.length > 1) throw new Error("Story aceita um arquivo só.");
  const started = Date.now();
  const remaining = () => Math.max(0, budgetMs - (Date.now() - started));

  let containerId: string;
  if (media.length === 1) {
    containerId = await createIgItemContainer(igUserId, token, media[0]!, { caption, format, collaborators, coverUrl, thumbOffsetMs, trialStrategy, aiGenerated, userTags, locationId, shareToFeed: input.extras?.shareToFeed });
  } else {
    const children: string[] = [];
    // Marcação vai na primeira foto do carrossel (é onde a posição foi escolhida).
    const tagIndex = media.findIndex((m) => !m.isVideo);
    for (const [i, item] of media.entries()) children.push(await createIgItemContainer(igUserId, token, item, { format, carouselItem: true, userTags: i === tagIndex ? userTags : undefined }));
    for (const child of children) {
      const status = await waitForContainer(child, token, remaining());
      if (status === "IN_PROGRESS") throw new RetryableSocialError("Vídeos do carrossel ainda processando no Instagram.");
      if (status !== "FINISHED") throw new Error(`Um item do carrossel falhou no Instagram (${status}).`);
    }
    containerId = (
      await graphPost<{ id: string }>(`/${igUserId}/media`, {
        access_token: token,
        media_type: "CAROUSEL",
        children: children.join(","),
        caption,
        ...(locationId ? { location_id: locationId } : {}),
        ...(collaborators?.length ? { collaborators: JSON.stringify(collaborators.slice(0, 3)) } : {}),
        ...(aiGenerated ? { is_ai_generated: "true" } : {}),
      })
    ).id;
  }

  await onContainerCreated?.(containerId);
  return finishInstagramContainer({ igUserId, token, containerId, budgetMs: remaining() });
}

/**
 * "A mídia não está pronta para ser publicada" (code 9007 / subcode 2207027):
 * a Meta às vezes ainda está finalizando o container mesmo com status
 * FINISHED — comum logo após criar uma imagem. Não é falha da arte nem da
 * conexão; basta esperar e publicar o MESMO container de novo.
 */
export function isIgMediaNotReadyError(error: unknown): boolean {
  if (!(error instanceof MetaApiError)) return false;
  const err = (error.body as { error?: { code?: number; error_subcode?: number } } | null)?.error;
  return err?.code === 9007 || err?.error_subcode === 2207027;
}

const IG_NOT_READY_WAIT_MS = 5000;

async function publishIgContainer(igUserId: string, token: string, containerId: string, deadline: number) {
  for (;;) {
    try {
      return await graphPost<{ id: string }>(`/${igUserId}/media_publish`, { access_token: token, creation_id: containerId });
    } catch (error) {
      if (!isIgMediaNotReadyError(error)) throw error;
      // Sem tempo nesta execução: guarda o container e o próximo ciclo do cron publica (sem recriar a mídia).
      if (Date.now() + IG_NOT_READY_WAIT_MS >= deadline) {
        throw new RetryableSocialError("Mídia ainda sendo preparada no Instagram.", containerId);
      }
      await new Promise((r) => setTimeout(r, IG_NOT_READY_WAIT_MS));
    }
  }
}

export async function finishInstagramContainer(input: {
  igUserId: string;
  token: string;
  containerId: string;
  budgetMs: number;
}): Promise<PublishResult> {
  const { igUserId, token, containerId, budgetMs } = input;
  const deadline = Date.now() + budgetMs;
  const status = await waitForContainer(containerId, token, budgetMs);
  if (status === "IN_PROGRESS") throw new RetryableSocialError("Vídeo ainda processando no Instagram.", containerId);
  if (status === "EXPIRED") throw new Error("O preparo da mídia expirou no Instagram (24h). Agende de novo.");
  if (status !== "FINISHED") throw new Error(`O Instagram recusou a mídia (${status}). Confira formato e tamanho.`);

  const published = await publishIgContainer(igUserId, token, containerId, deadline);
  let permalink: string | null = null;
  try {
    permalink = (await graphGet<{ permalink?: string }>(`/${published.id}`, { access_token: token, fields: "permalink" })).permalink ?? null;
  } catch {
    // sem link, mas publicado
  }
  return { externalPostId: published.id, permalink };
}
