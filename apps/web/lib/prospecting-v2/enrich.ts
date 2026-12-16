import { Prisma, prisma, type OutreachProspect } from "@zenite-mkt/db";
import { decryptSecret } from "@/lib/crypto-secrets";
import { META_GRAPH_API_VERSION } from "@/lib/meta-ads";
import { normalizeWebsiteUrl } from "@/lib/competitor-pagespeed";
import {
  buildDiagnosis,
  findAboutLink,
  findCnpj,
  findInstagram,
  hasMobileViewport,
  htmlToText,
  pickPartner,
  titleCaseName,
  type Partner,
} from "./enrich-rules";

/**
 * Enriquecimento da Prospecção V2: com o que é público (site da empresa, perfil comercial do Instagram,
 * sócios na Receita pela BrasilAPI) a IA aponta quem decide, com a fonte e o trecho que comprova, e
 * escreve uma frase de abertura só com esses fatos. Nada de telefone ou e-mail pessoal: o contato
 * continua sendo o da empresa. Sem chave da IA, fica só o sócio-administrador da Receita (quando há CNPJ).
 */

const MODEL = "claude-opus-5-5";
const GRAPH = `https://graph.facebook.com/${META_GRAPH_API_VERSION}`;
const UA = "Mozilla/5.0 (compatible; ZeniteFlow/1.0; +https://hubzenite.com.br)";
/** Empresas por chamada (cada uma leva alguns segundos: site, Receita, Instagram e IA em paralelo). */
export const ENRICH_BATCH = 3;

interface Page {
  ok: boolean;
  url: string;
  ms: number;
  html: string;
}

async function fetchPage(url: string, timeoutMs = 8000): Promise<Page> {
  const started = Date.now();
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html" }, redirect: "follow", signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
    const type = res.headers.get("content-type") ?? "";
    const html = res.ok && type.includes("html") ? (await res.text()).slice(0, 600_000) : "";
    return { ok: res.ok, url: res.url || url, ms: Date.now() - started, html };
  } catch {
    return { ok: false, url, ms: Date.now() - started, html: "" };
  }
}

async function fetchPartners(cnpj: string): Promise<{ partners: Partner[]; company: string | null }> {
  try {
    const res = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    if (!res.ok) return { partners: [], company: null };
    const data = (await res.json()) as { razao_social?: string; qsa?: { nome_socio?: string; qualificacao_socio?: string }[] };
    const partners = (data.qsa ?? []).filter((q) => q.nome_socio).map((q) => ({ name: titleCaseName(q.nome_socio!), role: q.qualificacao_socio ?? null }));
    return { partners: partners.slice(0, 10), company: data.razao_social ?? null };
  } catch {
    return { partners: [], company: null };
  }
}

interface InstagramInfo {
  handle: string;
  name: string | null;
  bio: string | null;
  followers: number | null;
  daysSinceLastPost: number | null;
}

/** Perfil comercial pela Business Discovery, com a conexão de Instagram de qualquer cliente ativo da agência. */
async function fetchInstagram(agencyId: string, handle: string): Promise<InstagramInfo | null> {
  const connection = await prisma.socialConnection.findFirst({ where: { agencyId, platform: "INSTAGRAM", status: "ACTIVE" }, select: { externalId: true, accessTokenEnc: true } });
  if (!connection) return null;
  const fields = `business_discovery.username(${handle}){username,name,biography,followers_count,media.limit(1){timestamp}}`;
  try {
    const res = await fetch(`${GRAPH}/${connection.externalId}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(decryptSecret(connection.accessTokenEnc))}`, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    const data = (await res.json().catch(() => null)) as { business_discovery?: { name?: string; biography?: string; followers_count?: number; media?: { data?: { timestamp: string }[] } } } | null;
    const d = data?.business_discovery;
    if (!res.ok || !d) return null;
    const last = d.media?.data?.[0]?.timestamp;
    return { handle, name: d.name ?? null, bio: d.biography ?? null, followers: d.followers_count ?? null, daysSinceLastPost: last ? Math.floor((Date.now() - new Date(last).getTime()) / 86_400_000) : null };
  } catch {
    return null;
  }
}

export interface AiResult {
  decisionMaker: string | null;
  role: string | null;
  source: "site" | "instagram" | "receita" | null;
  evidence: string | null;
  hook: string | null;
}

// Strings simples (vazio = não sabemos): schema estrito sem uniões com null.
const AI_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["decision_maker", "role", "source", "evidence", "hook"],
  properties: {
    decision_maker: { type: "string", description: "Nome da pessoa que decide (dono, sócio, diretor, coordenador). Vazio se as fontes não dizem." },
    role: { type: "string", description: "Cargo como aparece na fonte, ou vazio." },
    source: { type: "string", enum: ["site", "instagram", "receita", "nenhuma"] },
    evidence: { type: "string", description: "Trecho curto, copiado da fonte, que mostra o nome e o papel, ou vazio." },
    hook: { type: "string", description: "Uma frase de abertura, até 160 caracteres, ou vazio." },
  },
} as const;

const AI_SYSTEM = `Você ajuda uma agência de marketing a preparar a primeira mensagem para uma pequena empresa.
Com os dados públicos recebidos (texto do site, bio do Instagram, sócios na Receita), responda:
1. Quem decide na empresa: dono, sócio, diretor ou coordenador, com nome de pessoa. Use só nomes escritos nas fontes. Prefira quem aparece no site ou no Instagram como dono/diretor; se só houver a Receita, use o sócio-administrador. Se não houver nome de pessoa, deixe vazio e use a fonte "nenhuma". Nunca invente nem deduza nomes a partir de e-mails ou do nome da empresa.
2. "evidence": copie o trecho curto da fonte que comprova (até 200 caracteres).
3. "hook": uma frase de abertura em português do Brasil, cordial e específica, citando um fato concreto das fontes (ex.: um diferencial do site, tempo de mercado, algo da bio). Sem elogio genérico, sem citar problemas da empresa, sem emoji, sem o nome da pessoa, até 160 caracteres. Vazio se não houver fato concreto.`;

/** Chamada à API do Claude com saída JSON pelo schema; null se não houver chave, se recusar ou se falhar. */
export async function askClaude(input: string): Promise<AiResult | null> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "x-zf-feature": "prospeccao_v2", "anthropic-beta": "server-side-fallback-2026-07-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 2000,
        // Extração curta: esforço baixo. Recusa de segurança cai no modelo de reserva padrão.
        output_config: { effort: "low", format: { type: "json_schema", schema: AI_SCHEMA } },
        fallbacks: "default",
        system: AI_SYSTEM,
        messages: [{ role: "user", content: input }],
      }),
      signal: AbortSignal.timeout(40_000),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.stop_reason === "refusal" || data.stop_reason === "max_tokens") {
      console.error("outreach_enrich_ai_failed", res.status, data?.stop_reason ?? data?.error?.message);
      return null;
    }
    const text = (Array.isArray(data.content) ? data.content : []).filter((b: { type?: string }) => b.type === "text").map((b: { text?: string }) => b.text ?? "").join("");
    const parsed = JSON.parse(text) as { decision_maker?: string; role?: string; source?: string; evidence?: string; hook?: string };
    const clean = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
    const name = clean(parsed.decision_maker, 120);
    return {
      decisionMaker: name,
      role: name ? clean(parsed.role, 80) : null,
      source: name && ["site", "instagram", "receita"].includes(parsed.source ?? "") ? (parsed.source as AiResult["source"]) : null,
      evidence: name ? clean(parsed.evidence, 300) : null,
      hook: clean(parsed.hook, 200),
    };
  } catch (error) {
    console.error("outreach_enrich_ai_error", error);
    return null;
  }
}

/** Monta a entrada da IA: só o que foi coletado, cada fonte marcada. */
export function aiInput(p: { name: string; segment: string; city: string }, sources: { siteText: string; aboutText: string; instagram: InstagramInfo | null; partners: Partner[]; company: string | null }): string {
  const parts = [`Empresa: ${p.name} (${p.segment}, ${p.city.split(",")[0]})`];
  if (sources.siteText) parts.push(`<site>\n${sources.siteText}\n</site>`);
  if (sources.aboutText) parts.push(`<site_sobre>\n${sources.aboutText}\n</site_sobre>`);
  if (sources.instagram) parts.push(`<instagram>\n@${sources.instagram.handle}${sources.instagram.name ? ` (${sources.instagram.name})` : ""}\n${sources.instagram.bio ?? ""}\n</instagram>`);
  if (sources.partners.length) parts.push(`<receita>\n${sources.company ? `Razão social: ${sources.company}\n` : ""}${sources.partners.map((s) => `${s.name}${s.role ? ` — ${s.role}` : ""}`).join("\n")}\n</receita>`);
  return parts.join("\n\n");
}

/** Enriquece uma empresa e grava o resultado. Nunca sobrescreve um decisor preenchido à mão. */
export async function enrichProspect(p: OutreachProspect & { campaign: { segment: string } }): Promise<{ ok: boolean; decisionMaker: string | null }> {
  const website = normalizeWebsiteUrl(p.website);
  const home = website ? await fetchPage(website) : null;
  const aboutUrl = home?.html ? findAboutLink(home.html, home.url) : null;
  const about = aboutUrl ? await fetchPage(aboutUrl, 6000) : null;
  const allHtml = `${home?.html ?? ""}\n${about?.html ?? ""}`;

  const handle = p.instagram ?? findInstagram(allHtml);
  const cnpj = p.cnpj ?? findCnpj(htmlToText(allHtml, 200_000));
  const [instagram, receita] = await Promise.all([handle ? fetchInstagram(p.agencyId, handle) : null, cnpj ? fetchPartners(cnpj) : { partners: [], company: null }]);

  const diagnosis = buildDiagnosis({
    rating: p.rating,
    reviewCount: p.reviewCount,
    website,
    site: home ? { ok: home.ok && Boolean(home.html), ms: home.ms, https: home.url.startsWith("https://"), mobile: hasMobileViewport(home.html) } : null,
    instagram: instagram ? { handle: instagram.handle, followers: instagram.followers, daysSinceLastPost: instagram.daysSinceLastPost } : handle ? { handle, followers: null, daysSinceLastPost: null } : null,
    instagramChecked: Boolean(home?.html),
  });

  const siteText = home?.html ? htmlToText(home.html, 5000) : "";
  const aboutText = about?.html ? htmlToText(about.html, 3000) : "";
  const hasSources = Boolean(siteText || aboutText || instagram || receita.partners.length);
  const ai = hasSources ? await askClaude(aiInput({ name: p.name, segment: p.campaign.segment, city: p.city }, { siteText, aboutText, instagram, partners: receita.partners, company: receita.company })) : null;

  // Sem IA (sem chave ou falha): o sócio-administrador da Receita ainda é uma boa pista.
  const partner = pickPartner(receita.partners);
  const found: Pick<AiResult, "decisionMaker" | "role" | "source" | "evidence"> = ai?.decisionMaker
    ? ai
    : partner
      ? { decisionMaker: partner.name, role: partner.role, source: "receita", evidence: `Quadro de sócios na Receita (CNPJ ${cnpj})` }
      : { decisionMaker: null, role: null, source: null, evidence: null };
  const manual = p.decisionMakerSource === "manual";

  await prisma.outreachProspect.update({
    where: { id: p.id },
    data: {
      ...(manual ? {} : { decisionMaker: found.decisionMaker, decisionMakerRole: found.role, decisionMakerSource: found.source, decisionMakerEvidence: found.evidence }),
      instagram: p.instagram ?? handle,
      cnpj,
      diagnosis: diagnosis as unknown as Prisma.InputJsonValue,
      hook: ai?.hook ?? null,
      enrichedAt: new Date(),
      enrichError: !hasSources ? "Sem site, Instagram ou CNPJ para consultar." : ai === null && process.env.ANTHROPIC_API_KEY ? "A IA não respondeu; ficou só o que foi coletado." : null,
    },
  });
  return { ok: true, decisionMaker: manual ? p.decisionMaker : found.decisionMaker };
}

/** Enriquece até ENRICH_BATCH empresas "na lista" (as escolhidas, ou as melhores ainda não enriquecidas). */
export async function enrichBatch(agencyId: string, input: { ids?: string[]; campaignId?: string }, actorUserId: string): Promise<{ done: number; found: number; remaining: number }> {
  const ids = Array.isArray(input.ids) ? input.ids.filter((id) => typeof id === "string").slice(0, ENRICH_BATCH) : [];
  const where: Prisma.OutreachProspectWhereInput = { agencyId, stage: "novo", ...(ids.length ? { id: { in: ids } } : { enrichedAt: null }), ...(input.campaignId ? { campaignId: input.campaignId } : {}) };
  const rows = await prisma.outreachProspect.findMany({ where, include: { campaign: { select: { segment: true } } }, orderBy: [{ score: "desc" }, { createdAt: "asc" }], take: ENRICH_BATCH });
  const results = await Promise.all(
    rows.map((row) =>
      enrichProspect(row).catch(async (e) => {
        console.error("outreach_enrich_failed", row.id, e);
        await prisma.outreachProspect.update({ where: { id: row.id }, data: { enrichedAt: new Date(), enrichError: "Falha ao consultar as fontes." } });
        return { ok: false, decisionMaker: null };
      }),
    ),
  );
  if (rows.length) {
    await prisma.auditLog.create({ data: { agencyId, actorUserId, actorType: "user", action: "outreach.enriched", resourceType: "outreach_prospect", metadata: { ids: rows.map((r) => r.id), found: results.filter((r) => r.decisionMaker).length } } });
  }
  const remaining = ids.length ? 0 : await prisma.outreachProspect.count({ where: { agencyId, stage: "novo", enrichedAt: null, ...(input.campaignId ? { campaignId: input.campaignId } : {}) } });
  return { done: rows.length, found: results.filter((r) => r.decisionMaker).length, remaining };
}

/** Decisor preenchido ou corrigido à mão (vazio apaga). Fica marcado como "manual" e o enriquecimento não troca. */
export async function setDecisionMaker(agencyId: string, prospectId: string, input: unknown, actorUserId: string): Promise<{ error: string; status?: number } | { ok: true }> {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.replace(/\s+/g, " ").trim().slice(0, 120) : "";
  const role = typeof body.role === "string" ? body.role.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  const result = await prisma.outreachProspect.updateMany({
    where: { id: prospectId, agencyId },
    data: name ? { decisionMaker: name, decisionMakerRole: role || null, decisionMakerSource: "manual", decisionMakerEvidence: null } : { decisionMaker: null, decisionMakerRole: null, decisionMakerSource: null, decisionMakerEvidence: null },
  });
  if (!result.count) return { error: "Empresa não encontrada.", status: 404 };
  await prisma.auditLog.create({ data: { agencyId, actorUserId, actorType: "user", action: "outreach.decision_maker.updated", resourceType: "outreach_prospect", resourceId: prospectId, metadata: { set: Boolean(name) } } });
  return { ok: true };
}
