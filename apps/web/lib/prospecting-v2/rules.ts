import { prospectEmail, prospectPhone, scoreProspect, type ApifyPlace, type Temperature } from "@/lib/prospecting/scoring";

/**
 * Regras puras da Prospecção V2 (sem banco): validação da campanha, conversão do resultado do Google Maps
 * e quem a V1 já abordou. Ficam aqui pra serem testadas sem Prisma.
 */

export const CAMPAIGN_STATUSES = ["active", "paused", "archived"] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];
export const CAMPAIGN_STATUS_LABEL: Record<CampaignStatus, string> = { active: "Ativa", paused: "Pausada", archived: "Arquivada" };

/** Cidades por campanha: cada cidade é uma execução paga no Apify por busca. */
export const MAX_CAMPAIGN_CITIES = 6;
export const MIN_PER_SEARCH = 5;
export const MAX_PER_SEARCH = 100;

export const PROSPECT_STAGES = ["novo", "descartado"] as const;
export type ProspectStage = (typeof PROSPECT_STAGES)[number];

export interface CampaignInput {
  name: string;
  segment: string;
  cities: string[];
  offer: string;
  maxPerSearch: number;
  status: CampaignStatus;
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Cidades vindas de lista ou de texto (uma por linha ou separadas por ";"), sem repetir. */
export function parseCities(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\n;]/) : [];
  const seen = new Set<string>();
  const cities: string[] = [];
  for (const item of raw) {
    const city = text(item, 80);
    const key = city.toLowerCase();
    if (city && !seen.has(key)) {
      seen.add(key);
      cities.push(city);
    }
  }
  return cities;
}

export function parseCampaignInput(input: unknown, partial = false): { error: string } | { data: Partial<CampaignInput> } {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const data: Partial<CampaignInput> = {};
  const has = (key: string) => !partial || key in body;

  if (has("name")) {
    data.name = text(body.name, 80);
    if (!data.name) return { error: "Dê um nome à campanha." };
  }
  if (has("segment")) {
    data.segment = text(body.segment, 80);
    if (!data.segment) return { error: "Informe o nicho (o que buscar no Google Maps)." };
  }
  if (has("cities")) {
    data.cities = parseCities(body.cities);
    if (!data.cities.length) return { error: "Informe pelo menos uma cidade." };
    if (data.cities.length > MAX_CAMPAIGN_CITIES) return { error: `No máximo ${MAX_CAMPAIGN_CITIES} cidades por campanha.` };
  }
  if (has("offer")) {
    data.offer = text(body.offer, 300);
    if (!data.offer) return { error: "Descreva a oferta da campanha (ex.: Campanha de Matrículas 2027)." };
  }
  if (has("maxPerSearch") && body.maxPerSearch !== undefined) {
    const n = Math.round(Number(body.maxPerSearch));
    if (!Number.isFinite(n) || n < MIN_PER_SEARCH || n > MAX_PER_SEARCH) return { error: `Empresas por cidade: entre ${MIN_PER_SEARCH} e ${MAX_PER_SEARCH}.` };
    data.maxPerSearch = n;
  }
  if (has("status") && body.status !== undefined) {
    if (!CAMPAIGN_STATUSES.includes(body.status as CampaignStatus)) return { error: "Situação inválida." };
    data.status = body.status as CampaignStatus;
  }
  return { data };
}

/** Empresa do Google Maps pronta pra gravar (ou o motivo de ficar de fora). */
export interface PlaceData {
  name: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  category: string | null;
  mapsUrl: string | null;
  placeId: string | null;
  rating: number | null;
  reviewCount: number | null;
  score: number;
  temperature: Temperature;
  potential: string;
}

export function placeToProspect(place: ApifyPlace): { skip: "sem_nome" | "fechada" | "sem_contato" } | { data: PlaceData } {
  const name = place.title?.trim();
  if (!name) return { skip: "sem_nome" };
  if (place.permanentlyClosed) return { skip: "fechada" };
  const phone = prospectPhone(place);
  const email = prospectEmail(place);
  const placeId = place.placeId?.trim() || null;
  // Sem telefone nem e-mail não há como abordar (o Direct sozinho não sustenta a cadência).
  if (!phone && !email) return { skip: "sem_contato" };
  const { score, temperature, potential } = scoreProspect(place);
  return {
    data: {
      name: name.slice(0, 200),
      phone,
      email,
      website: place.website?.trim().slice(0, 300) || null,
      address: place.address?.trim().slice(0, 300) || null,
      category: place.categoryName?.trim().slice(0, 120) || null,
      mapsUrl: place.url?.slice(0, 500) || null,
      placeId,
      rating: place.totalScore ?? null,
      reviewCount: place.reviewsCount ?? null,
      score,
      temperature,
      potential,
    },
  };
}

/** Situação da empresa na V1 que impede a V2 de abordar de novo. */
export interface V1ProspectState {
  status: "NOVO" | "CONTATADO" | "RESPONDEU" | "DESQUALIFICADO" | "VIROU_LEAD";
  optOut: boolean;
  whatsappSentAt: Date | null;
  ownerWhatsappSentAt: Date | null;
  emailStep: number;
  ownerEmailStep: number;
  emailExportedAt: Date | null;
  ownerEmailExportedAt: Date | null;
}

/**
 * A V1 já falou com essa empresa (ou ela pediu pra sair)? Então a V2 não importa. Empresa só encontrada
 * pela V1, ainda sem contato, pode entrar na V2.
 */
export function v1AlreadyTouched(p: V1ProspectState): boolean {
  return (
    p.optOut ||
    p.status !== "NOVO" ||
    Boolean(p.whatsappSentAt || p.ownerWhatsappSentAt || p.emailExportedAt || p.ownerEmailExportedAt) ||
    p.emailStep > 0 ||
    p.ownerEmailStep > 0
  );
}
