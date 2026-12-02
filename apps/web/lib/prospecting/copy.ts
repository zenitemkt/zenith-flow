/**
 * Textos da prospecção. Variáveis: {nome}, {empresa}, {nicho}, {cidade}, {gancho}. O {gancho} é montado por
 * empresa a partir do que o Google Maps mostra (sem site, nota, nº de avaliações). O {nome} é o primeiro
 * nome do proprietário; sem nome, some junto com a vírgula ("Olá, {nome}, tudo bem?" → "Olá, tudo bem?").
 */
export interface ProspectCopyInput {
  name: string;
  segment: string;
  city: string;
  website: string | null;
  rating: number | null;
  reviewCount: number | null;
  /** Tem Instagram? Marcado à mão (nulo = não verificado). */
  hasInstagram?: boolean | null;
}

const cityName = (city: string) => city.split(",")[0]!.trim();

/**
 * Dor da empresa, que escolhe a mensagem 3: sem site → site; tem site mas sem Instagram (marcado à mão)
 * → rede social; tem os dois ou Instagram não verificado → geral (anúncios, sem afirmar o que não sabemos).
 */
export type ProspectPain = "site" | "social" | "general";

export function prospectPain(p: Pick<ProspectCopyInput, "website" | "hasInstagram">): ProspectPain {
  if (!p.website) return "site";
  return p.hasInstagram === false ? "social" : "general";
}

export const PAIN_LABEL: Record<ProspectPain | "reception", string> = { site: "Sem site", social: "Sem Instagram", general: "Geral", reception: "Recepção" };

/**
 * {gancho} do WhatsApp (modelos antigos), em minúscula pra vir depois do nome ("Carlos, pesquisei...").
 * Só afirma o que sabemos: sem site e sem Instagram (marcado à mão) são fatos; "mal ranqueado" não.
 */
export function whatsappHook(p: ProspectCopyInput): string {
  const pain = prospectPain(p);
  if (pain === "site") return `pesquisei aqui a ${p.name} e não encontrei um site de vocês na internet.`;
  if (pain === "social") return `vi que a ${p.name} tem site, mas não encontrei o Instagram de vocês.`;
  return `vi que a ${p.name} já tem site, e dá pra fazer a internet trazer bem mais cliente pra vocês.`;
}

/** Uma das variações separadas por uma linha só com "---", sempre a mesma pra mesma empresa (`seed`). */
export function pickVariant(text: string, seed: string): string {
  const variants = splitVariants(text);
  if (variants.length <= 1) return variants[0] ?? text.trim();
  let hash = 0;
  for (const ch of seed) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return variants[hash % variants.length]!;
}

export const splitVariants = (text: string) =>
  text
    .split(/^[ \t]*---[ \t]*$/m)
    .map((v) => v.trim())
    .filter(Boolean);

/** Gancho de e-mail, um pouco mais explicado. */
export function emailHook(p: ProspectCopyInput): string {
  const city = cityName(p.city);
  if (!p.website) return `Vi que a ${p.name} ainda não tem site próprio. Quem pesquisa ${p.segment} em ${city} no Google costuma clicar em quem aparece com site e avaliações.`;
  if (p.rating !== null && p.rating < 4.5) return `A ${p.name} tem nota ${p.rating.toLocaleString("pt-BR")} no Google. Melhorar avaliações e perfil costuma trazer mais ligações sem aumentar o gasto com anúncio.`;
  return `A ${p.name} já tem ${p.reviewCount ?? 0} avaliações no Google. Dá pra transformar essa presença em mais clientes com anúncios bem direcionados.`;
}

/** Primeiro nome, com só a inicial maiúscula (a base pública costuma vir em CAIXA ALTA). */
export function firstName(fullName: string | null | undefined): string {
  const first = fullName?.trim().split(/\s+/)[0] ?? "";
  return first ? first.charAt(0).toLocaleUpperCase("pt-BR") + first.slice(1).toLocaleLowerCase("pt-BR") : "";
}

/** Troca o {nome}; sem nome, tira a variável e a vírgula/espaço que vinham antes dela. */
export function fillName(template: string, name: string): string {
  if (name) return template.replaceAll("{nome}", name);
  // "{nome}, você já..." no começo da linha vira "Você já...".
  return template.replace(/[ \t]*,?[ \t]*\{nome\}/g, "").replace(/(^|\n|>)[ \t]*,[ \t]*(\S?)/g, (_m, start: string, next: string) => start + capitalize(next));
}

function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase("pt-BR") + text.slice(1);
}

export function renderCopy(template: string, p: ProspectCopyInput, hook: string, ownerName?: string | null): string {
  return fillName(template, firstName(ownerName))
    // Gancho no começo de frase (ou onde o {nome} sumiu) ganha maiúscula; depois de vírgula fica como está.
    .replace(/(^|[.!?\n][ \t]*)\{gancho\}/g, (_m, before: string) => before + capitalize(hook))
    .replaceAll("{empresa}", p.name)
    .replaceAll("{nicho}", p.segment)
    .replaceAll("{cidade}", cityName(p.city))
    .replaceAll("{gancho}", hook)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Primeira mensagem: só a saudação, mandada à mão pelo botão. Variações separadas por uma linha "---";
 * cada empresa recebe sempre a mesma (protege o número de mensagens idênticas em série).
 */
export const DEFAULT_WHATSAPP_OPENER = "Olá, {nome}! Tudo bem por aí? 😊\n---\nOi, {nome}, tudo certo? 😊\n---\nOlá, {nome}! Tudo bem? 😊";

/** Mensagem 2: apresentação. O sistema manda sozinho (sem IA) quando a pessoa responde a saudação. */
export const DEFAULT_WHATSAPP_SECOND = "Prazer! Aqui é a Milena, da Zenite Marketing Hub, agência de marketing aqui de Americana 😊";

/*
 * Mensagem 3 (uns 12 s depois da 2), uma por dor. Termina com uma pergunta de "sim" fácil (ver trabalhos
 * nossos, de qualquer segmento). A resposta decide: negativa desqualifica, o resto vai pra equipe.
 */
export const DEFAULT_WHATSAPP_THIRD =
  "Pesquisei a {empresa} no Google e não encontrei um site de vocês. Hoje quem procura {nicho} em {cidade} costuma chamar quem aparece primeiro e passa mais confiança.\n\nA gente cria sites e cuida de redes sociais e anúncios pra empresas de vários segmentos aqui da região, de academia e escola infantil a transportadora e indústria.\n\n{nome}, posso te mostrar alguns sites que a gente fez?";

export const DEFAULT_WHATSAPP_THIRD_SOCIAL =
  "Vi que a {empresa} tem site, mas não encontrei o Instagram de vocês. Hoje muita gente procura {nicho} pelo Instagram antes de chamar, e quem aparece ali com conteúdo bom sai na frente.\n\nA gente cria sites e cuida de redes sociais e anúncios pra empresas de vários segmentos aqui da região, de academia e escola infantil a transportadora e indústria.\n\n{nome}, posso te mostrar alguns trabalhos que a gente fez?";

export const DEFAULT_WHATSAPP_THIRD_GENERAL =
  "Vi que a {empresa} já tem site, o que é um ótimo começo. O próximo passo costuma ser fazer a internet trazer cliente todo mês, com redes sociais bem cuidadas e anúncios no Instagram e no Google.\n\nA gente cria sites e cuida de redes sociais e anúncios pra empresas de vários segmentos aqui da região, de academia e escola infantil a transportadora e indústria.\n\n{nome}, posso te mostrar alguns trabalhos que a gente fez?";

/** Mensagem 3 pro número do Google Maps (normalmente a recepção): chegar em quem decide. */
export const DEFAULT_WHATSAPP_RECEPTION =
  "Queria falar com quem cuida da divulgação e do marketing da {empresa}. É com você mesmo, ou consegue me passar o contato dessa pessoa?";

export const DEFAULT_WHATSAPP_FOLLOW_UP = "Oi, {nome}! Tudo certo? Passando de novo por aqui 😊";

export const DEFAULT_EMAIL_STEPS: { subject: string; body: string }[] = [
  {
    subject: "{empresa} no Google",
    body: "Olá, tudo bem?\n\nAqui é a Milena, da Zenite, agência de marketing de Americana. Encontrei a {empresa} no Google Maps procurando {nicho} em {cidade}.\n\n{gancho}\n\nA gente ajuda empresas da região a receber mais contatos pelo Google e pelo Instagram. Posso te mandar um diagnóstico rápido e gratuito do que dá pra melhorar?\n\nAbraço,\nMilena | Zenite Marketing",
  },
  {
    subject: "Re: {empresa} no Google",
    body: "Olá, passando pra saber se você viu meu e-mail.\n\nEm 15 minutos mostramos o que está tirando clientes da {empresa} no Google e no Instagram, e o que dá pra ajustar primeiro. Sem custo.\n\nSe fizer sentido, é só responder este e-mail com um horário bom pra você.\n\nAbraço,\nMilena | Zenite Marketing",
  },
];
