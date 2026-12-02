import { firstName } from "./copy";

/**
 * Resumo do cadastro da prospecção que vai no prompt da Milena. Só o que está gravado (Google Maps e
 * dados do proprietário preenchidos à mão): ela usa isso pra personalizar sem inventar nada.
 */
export interface ProspectBriefInput {
  name: string;
  segment: string;
  city: string;
  category: string | null;
  address: string | null;
  website: string | null;
  rating: number | null;
  reviewCount: number | null;
  potential: string | null;
  ownerName: string | null;
}

export function prospectBrief(p: ProspectBriefInput, talkingToOwner: boolean): string {
  const owner = firstName(p.ownerName);
  const lines = [
    `Empresa: ${p.name}`,
    `Segmento: ${p.segment}${p.category && p.category.toLowerCase() !== p.segment.toLowerCase() ? ` (categoria no Google: ${p.category})` : ""}`,
    `Cidade: ${p.city.split(",")[0]!.trim()}`,
    p.address ? `Endereço: ${p.address}` : null,
    talkingToOwner
      ? `Você está falando com o proprietário${owner ? `, ${owner}` : ""} (número do cadastro público do CNPJ).`
      : "Você está falando com o número da empresa no Google Maps (normalmente a recepção, não necessariamente o dono).",
    p.website ? `Site cadastrado no Google: ${p.website} (você NÃO abriu nem analisou o site)` : "No Google Maps a empresa aparece sem site próprio.",
    p.rating !== null ? `Nota no Google: ${p.rating.toLocaleString("pt-BR")} com ${p.reviewCount ?? 0} avaliações.` : "Sem nota no Google.",
    p.potential && p.potential !== "perfil padrão" ? `Pontos levantados na pesquisa: ${p.potential}.` : null,
  ];
  return lines.filter(Boolean).join("\n");
}
