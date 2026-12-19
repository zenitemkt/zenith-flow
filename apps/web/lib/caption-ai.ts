import { prisma, type CaptionRequest } from "@zenite-mkt/db";
import { loadGithubRef } from "./content-automation-connection";
import { githubPutFile } from "./github-content";

/**
 * Legendas por rede e títulos do YouTube escritos pela rotina "Zenite Flow - Legendas por rede",
 * na assinatura do Claude (sem custo de API). Mesmo esquema dos artigos extraordinários do blog:
 *  1. a tela cria o pedido e o portal grava `caption-requests/<id>.json` no repositório do site
 *     (o push dispara a rotina pelo app do Claude no GitHub);
 *  2. a rotina pega o pedido em /api/admin/caption-requests/next (já com as regras) e devolve
 *     o texto em /api/admin/caption-requests/<id>; o portal confere as regras e recusa o que não passar;
 *  3. a tela consulta o pedido até ficar pronto e põe o texto nos campos. Nada é publicado sozinho.
 */

export type CaptionGroup = "META" | "YOUTUBE" | "LINKEDIN" | "GOOGLE_BUSINESS" | "TIKTOK";
export const CAPTION_GROUPS: CaptionGroup[] = ["META", "TIKTOK", "YOUTUBE", "LINKEDIN", "GOOGLE_BUSINESS"];

export type CaptionInput = {
  clientName: string;
  segment: string | null;
  site: string | null;
  mainGroup: CaptionGroup;
  mainCaption: string;
  /** Redes que recebem legenda nova (nunca a principal). */
  targets: CaptionGroup[];
  /** Pedir 3 títulos do YouTube. */
  youtubeTitles: boolean;
  format: string;
  youtubeTitle: string | null;
  googleType: string | null;
  googleCallToAction: string | null;
  firstComment: string | null;
};

export type CaptionResult = { captions: Partial<Record<CaptionGroup, string>>; youtubeTitles: string[]; youtubeTags: string[] };

/** O formulário aceita no máximo 2.200 caracteres por legenda; o Google, 1.500. */
export const CAPTION_LIMIT: Record<CaptionGroup, number> = { META: 2200, TIKTOK: 2200, YOUTUBE: 2200, LINKEDIN: 2200, GOOGLE_BUSINESS: 1500 };
const MAX_HASHTAGS: Record<CaptionGroup, number> = { META: 5, TIKTOK: 5, YOUTUBE: 3, LINKEDIN: 5, GOOGLE_BUSINESS: 0 };
const TITLE_MAX = 70;
const QUEUED_TIMEOUT_MS = 10 * 60_000;
const WRITING_TIMEOUT_MS = 15 * 60_000;

export const CAPTION_RULES = `Você adapta a legenda principal de um post para outras redes e sugere títulos do YouTube. A equipe revisa tudo antes de publicar.

REGRAS GERAIS
- Não invente nada: preço, data, promessa, número, nome e link só se estiverem na legenda principal ou nos dados do pedido.
- Mantenha o tom e o assunto do cliente. Adapte à rede, não reescreva do zero.
- Português revisado, frases começando com maiúscula, acentos corretos.
- Proibido: travessão (— ou –), "não é X, é Y", "é importante", "vale ressaltar", "vale lembrar", "no mundo de hoje", "no cenário atual", "mergulhe", "desbloqueie", "potencialize", "alavanque". Fato antes de adjetivo.
- Cliente de saúde (nutrição, medicina, odontologia, estética, psicologia): sem promessa de resultado, sem "antes e depois", sem garantia de cura ou emagrecimento.
- Menção com @ só marca no Instagram; nas outras redes escreva o nome por extenso.
- "Link na bio" só existe no Instagram; nas outras redes use o site do cliente se ele vier no pedido, senão tire a frase.

FACEBOOK (grupo META)
- Próximo do Instagram, mais enxuto; no máximo 3 hashtags, no fim; o começo precisa fazer sentido sozinho.

LINKEDIN
- Tom profissional, primeira pessoa da empresa. A primeira frase prende a atenção (o "ver mais" corta por volta de 200 caracteres).
- Parágrafos curtos com linha em branco entre eles. No máximo 2 emojis, e só se a legenda principal tiver.
- De 3 a 5 hashtags, no fim. Sem link no texto (o link vai no primeiro comentário).

GOOGLE_BUSINESS (Google Meu Negócio)
- Curto e direto: o essencial nas primeiras 2 linhas (cerca de 100 caracteres). Até 1.500 caracteres.
- Sem hashtag. Sem telefone (o Google reprova). O contato fica no botão de ação.
- Pode citar bairro ou cidade. Oferta: deixe a condição clara. Evento: não repita data e hora.

TIKTOK
- Gancho nas primeiras palavras (o TikTok mostra só o começo da legenda sobre o vídeo).
- Texto curto e direto, linguagem falada. De 3 a 5 hashtags, no fim. Sem link (não é clicável).

YOUTUBE (descrição)
- As 2 primeiras linhas resumem o vídeo com as palavras que a pessoa buscaria.
- Depois um resumo um pouco maior e um convite para se inscrever ou visitar o site (se vier no pedido).
- No máximo 3 hashtags, no fim. Não mexa no título.

TÍTULOS DO YOUTUBE (3 opções, cada uma com um gatilho diferente)
- Gatilhos: número ou especificidade, problema que a pessoa tem, curiosidade com resposta no vídeo, benefício direto, pergunta, novidade ou data, local.
- Palavra principal no começo. Até 60 caracteres (máximo ${TITLE_MAX}).
- A promessa precisa ser cumprida pelo vídeo: curiosidade sim, mentira não.
- Sem hashtag, sem palavra inteira em maiúsculas (no máximo uma), sem travessão. Shorts: mais curto e direto.

TAGS DO YOUTUBE (sempre que input.youtubeTitles for true)
- Entregue também "youtubeTags" no JSON: lista de 8 a 15 tags, das mais específicas para as mais amplas.
- São as palavras que alguém digitaria na busca do YouTube para achar este vídeo: tema principal, variações, sinônimos, termos relacionados ao nicho do cliente e, se fizer sentido, a cidade.
- Sem #, sem emoji, minúsculas (exceto nome próprio e sigla), cada tag com até 30 caracteres, soma de todas até 450 caracteres.
- Não repita a mesma tag e não use tag sem relação com o vídeo (o YouTube trata como spam).

LIMITES CONFERIDOS PELO PORTAL (o envio é recusado se não passar)
- Tamanho: META, TIKTOK, LINKEDIN e YOUTUBE até 2.200 caracteres; GOOGLE_BUSINESS até 1.500.
- Hashtags: META até 5, TIKTOK até 5, LINKEDIN até 5, YOUTUBE até 3, GOOGLE_BUSINESS nenhuma.
- Títulos: exatamente 3, de 10 a ${TITLE_MAX} caracteres.
- Tags do YouTube: de 8 a 15, cada uma até 30 caracteres, soma até 450, sem #.

FORMATO DA ENTREGA
{"captions": {...}, "youtubeTitles": ["...", "...", "..."], "youtubeTags": ["...", "..."]} (youtubeTitles e youtubeTags só quando input.youtubeTitles for true).`;

// Limites de palavra que entendem acento (\b do JS não vê "é" como letra).
const W0 = "(?<![\\p{L}\\p{N}])";
const W1 = "(?![\\p{L}\\p{N}])";
const word = (body: string) => new RegExp(`${W0}(?:${body})${W1}`, "iu");
const BANNED: [RegExp, string][] = [
  [/[—–]/u, "travessão"],
  [new RegExp(`${W0}não (?:é|se trata de|são)${W1}[^.!?\\n]{1,60}?,\\s*(?:é|são|mas)${W1}`, "iu"), '"não é X, é Y"'],
  [word("é importante"), '"é importante"'],
  [word("vale (?:ressaltar|lembrar)"), '"vale ressaltar/lembrar"'],
  [word("no mundo de hoje"), '"no mundo de hoje"'],
  [word("no cenário atual"), '"no cenário atual"'],
  [word("mergulhe|desbloqueie|potencialize|alavanque"), "verbo de texto de IA"],
];

const hashtagCount = (text: string) => (text.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length;
const PHONE_RE = /(?:\(?\b\d{2}\)?\s?)?\b9?\d{4}[-.\s]?\d{4}\b/;

/** Confere o texto devolvido pela rotina; lista vazia = pode entregar. */
export function checkCaptionResult(input: Pick<CaptionInput, "targets" | "youtubeTitles">, result: CaptionResult): string[] {
  const issues: string[] = [];
  for (const g of input.targets) {
    const text = result.captions[g]?.trim() ?? "";
    if (!text) {
      issues.push(`${g}: legenda vazia.`);
      continue;
    }
    if (text.length > CAPTION_LIMIT[g]) issues.push(`${g}: ${text.length} caracteres (máximo ${CAPTION_LIMIT[g]}).`);
    const tags = hashtagCount(text);
    if (tags > MAX_HASHTAGS[g]) issues.push(`${g}: ${tags} hashtags (máximo ${MAX_HASHTAGS[g]}).`);
    if (g === "GOOGLE_BUSINESS" && PHONE_RE.test(text)) issues.push("GOOGLE_BUSINESS: tem telefone no texto (o Google reprova).");
    if (/link na bio/i.test(text)) issues.push(`${g}: "link na bio" só existe no Instagram.`);
    for (const [re, label] of BANNED) if (re.test(text)) issues.push(`${g}: ${label}.`);
  }
  if (input.youtubeTitles) {
    const titles = result.youtubeTitles.map((t) => t.trim()).filter(Boolean);
    if (titles.length !== 3) issues.push(`Títulos do YouTube: mande exatamente 3 (vieram ${titles.length}).`);
    const tags = result.youtubeTags.map((t) => t.trim()).filter(Boolean);
    if (tags.length < 8 || tags.length > 15) issues.push(`Tags do YouTube: mande de 8 a 15 em "youtubeTags" (vieram ${tags.length}).`);
    if (tags.some((t) => t.startsWith("#"))) issues.push("Tags do YouTube: sem #.");
    if (tags.some((t) => t.length > 30)) issues.push("Tags do YouTube: cada uma com até 30 caracteres.");
    if (tags.join(",").length > 450) issues.push("Tags do YouTube: a soma passa de 450 caracteres.");
    if (new Set(tags.map((t) => t.toLowerCase())).size !== tags.length) issues.push("Tags do YouTube: há tags repetidas.");
    titles.forEach((t, i) => {
      const n = i + 1;
      if (t.length < 10 || t.length > TITLE_MAX) issues.push(`Título ${n}: ${t.length} caracteres (de 10 a ${TITLE_MAX}).`);
      if (t.includes("#")) issues.push(`Título ${n}: sem hashtag.`);
      if ((t.match(/\b\p{Lu}{4,}\b/gu) ?? []).length > 1) issues.push(`Título ${n}: no máximo uma palavra em maiúsculas.`);
      for (const [re, label] of BANNED) if (re.test(t)) issues.push(`Título ${n}: ${label}.`);
    });
  }
  return issues;
}

/** Normaliza o corpo enviado pela rotina. */
export function parseCaptionResult(body: unknown): CaptionResult {
  const b = (body ?? {}) as { captions?: Record<string, unknown>; youtubeTitles?: unknown; youtubeTags?: unknown };
  const captions: CaptionResult["captions"] = {};
  for (const g of CAPTION_GROUPS) {
    const v = b.captions?.[g];
    if (typeof v === "string") captions[g] = v.trim();
  }
  const youtubeTitles = Array.isArray(b.youtubeTitles) ? b.youtubeTitles.filter((t): t is string => typeof t === "string").map((t) => t.trim()) : [];
  const youtubeTags = Array.isArray(b.youtubeTags) ? b.youtubeTags.filter((t): t is string => typeof t === "string").map((t) => t.trim()) : [];
  return { captions, youtubeTitles, youtubeTags };
}

const ROUTINE_FIRE_URL = "https://api.anthropic.com/v1/claude_code/routines/trig_01SYQsWKieT4717QBy36q2zR/fire";

/**
 * Avisa a rotina pelo gatilho de API dela (token em CAPTION_ROUTINE_TOKEN, roda na assinatura, sem custo de API).
 * Sem token, cai no aviso antigo pelo repositório do site (push em caption-requests/).
 */
export async function notifyCaptionRoutine(request: Pick<CaptionRequest, "id" | "agencyId">): Promise<void> {
  const token = process.env.CAPTION_ROUTINE_TOKEN?.trim();
  if (token) {
    const res = await fetch(ROUTINE_FIRE_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "experimental-cc-routine-2026-04-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({ text: `Pedido novo: ${request.id}` }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`gatilho da rotina respondeu ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
    return;
  }
  const ref = await loadGithubRef(request.agencyId);
  await githubPutFile(
    ref,
    { path: `caption-requests/${request.id}.json`, content: JSON.stringify({ id: request.id, at: new Date().toISOString() }) + "\n" },
    `chore(social): pedido de legendas ${request.id}`,
  );
}

/** Entrega o pedido mais antigo da fila e marca como "escrevendo". */
export async function takeNextCaptionRequest(agencyId: string) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const next = await prisma.captionRequest.findFirst({
      where: { agencyId, status: "queued", createdAt: { gte: new Date(Date.now() - QUEUED_TIMEOUT_MS) } },
      orderBy: { createdAt: "asc" },
    });
    if (!next) return null;
    const taken = await prisma.captionRequest.updateMany({ where: { id: next.id, status: "queued" }, data: { status: "writing" } });
    if (taken.count === 1) return next;
  }
  return null;
}

/** Pedido esquecido (rotina não veio ou sumiu no meio) vira falha, para a tela parar de esperar. */
export async function expireCaptionRequest(request: CaptionRequest): Promise<CaptionRequest> {
  const age = Date.now() - request.updatedAt.getTime();
  const expired = (request.status === "queued" && Date.now() - request.createdAt.getTime() > QUEUED_TIMEOUT_MS) || (request.status === "writing" && age > WRITING_TIMEOUT_MS);
  if (!expired) return request;
  return prisma.captionRequest.update({
    where: { id: request.id },
    data: { status: "failed", error: request.status === "queued" ? "A rotina não pegou o pedido em 10 minutos." : "A rotina parou no meio da escrita." },
  });
}
