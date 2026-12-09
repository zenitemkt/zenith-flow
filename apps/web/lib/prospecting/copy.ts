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

/** "Não" direto, sem motivo ("não tenho interesse", "não quero"): agradece e se despede, sem insistir. */
export const PROSPECT_GOODBYE = "Tudo bem, {nome}, obrigada pelo retorno e pela atenção! Fico à disposição para uma próxima oportunidade 😊";

/** Número errado: pede desculpas e sai, sem nenhum follow-up depois. */
export const PROSPECT_WRONG_NUMBER = "Me desculpe pelo engano e pelo incômodo! Vou tirar seu número da nossa lista e não mando mais mensagem. Tenha um ótimo dia 😊";

/** Depois do contorno, a pessoa manteve o "não": fecha em uma linha, sem nova tentativa. */
export const PROSPECT_OBJECTION_CLOSE = "Combinado, {nome}! Obrigada pela atenção, fico à disposição 😊";

export type ProspectObjection = "provider" | "self" | "budget" | "timing" | "referral" | "other";

/**
 * Contorno de objeção (resposta à mensagem 3 com um motivo, não um "não" seco). Boas práticas do
 * comercial: acolher sem rebater, nunca falar mal de quem já atende, um fato concreto (o que vimos no
 * Google) em vez de adjetivo, e porta aberta sem pergunta nem pressão: se a pessoa quiser saber mais,
 * ela responde e vira lead aquecido. Bolhas separadas por "---".
 * {oportunidade}: o que o cadastro mostra que falta (site/Instagram), ou nada quando não sabemos.
 */
export const PROSPECT_OBJECTION_REPLIES: Record<ProspectObjection, string> = {
  // "Já tenho agência", "meu sobrinho faz", "uma empresa da família cuida".
  provider:
    "Que legal, {nome}! Ter alguém de confiança cuidando disso faz toda a diferença 😊\n---\nQuando pesquisei a {empresa} no Google, vi algumas oportunidades que ainda não estão sendo aproveitadas{oportunidade}. Se um dia quiserem uma segunda opinião, é só me chamar por aqui. Fico à disposição!",
  // "Eu mesmo cuido", "a gente mesmo posta".
  self:
    "Que legal que vocês mesmos cuidam disso, {nome}! Quem conhece o negócio de perto faz muita diferença na divulgação 😊\n---\nQuando pesquisei a {empresa} no Google, vi algumas oportunidades que dá pra aproveitar{oportunidade}. A gente ajuda muito quem já faz e quer ganhar tempo pra cuidar do resto da empresa. Se um dia quiser trocar uma ideia, é só me chamar. Fico à disposição!",
  // "Sem verba", "tá apertado", "não tenho como investir".
  budget:
    "Entendo, {nome}, faz todo sentido olhar com cuidado pra onde vai cada real.\n---\nA gente tem um formato pensado pra esse momento, com valor único e sem mensalidade, pra empresa dar o primeiro passo no digital e depois seguir sozinha. Se um dia quiser saber como funciona, é só me chamar por aqui. Fico à disposição!",
  // "Agora não", "não é o momento", "mais pra frente".
  timing:
    "Tranquilo, {nome}, entendo! Cada empresa tem o seu momento.\n---\nQuando pesquisei a {empresa} no Google, vi alguns pontos que dá pra melhorar na divulgação de vocês{oportunidade}. Quando fizer sentido, é só me chamar por aqui. Fico à disposição 😊",
  // "Cliente vem tudo por indicação", "não preciso, agenda cheia".
  referral:
    "Que ótimo, {nome}! Cliente que chega por indicação é o melhor que tem 😊\n---\nHoje muita gente que recebe uma indicação pesquisa a empresa no Google ou no Instagram antes de chamar, e uma presença bem cuidada ajuda essa indicação a virar cliente mais rápido. Se um dia quiser trocar uma ideia sobre isso, fico à disposição!",
  other:
    "Entendi, {nome}, obrigada por me contar!\n---\nQuando pesquisei a {empresa} no Google, vi algumas oportunidades que dá pra aproveitar na divulgação de vocês{oportunidade}. Se um dia fizer sentido, é só me chamar por aqui. Fico à disposição!",
};

/** Complemento do {oportunidade}: só o que o cadastro mostra (sem site, sem Instagram). */
export function objectionOpportunity(p: Pick<ProspectCopyInput, "website" | "hasInstagram" | "segment" | "city">): string {
  const pain = prospectPain(p);
  if (pain === "site") return `, principalmente um site pra aparecer pra quem procura ${p.segment.toLocaleLowerCase("pt-BR")} em ${cityName(p.city)}`;
  if (pain === "social") return ", principalmente no Instagram";
  return "";
}

/** Bolhas do contorno (ou da despedida), já com nome, empresa e oportunidade preenchidos. */
export function renderProspectReply(template: string, p: ProspectCopyInput, personName: string | null): string[] {
  const filled = renderCopy(template.replaceAll("{oportunidade}", objectionOpportunity(p)), p, "", personName);
  return splitVariants(filled);
}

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

const strip = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Palavras que aparecem depois de "é a/o" e não são nome de gente. */
const NOT_NAMES = new Set(
  "dona dono responsavel recepcao secretaria funcionaria funcionario atendente milena zenite ela ele eu quem mae pai filha filho esposa marido socia socio gerente proprietaria proprietario professora professor coordenadora coordenador diretora diretor engano numero outra outro pessoa escola empresa loja clinica mesma mesmo propria proprio".split(" "),
);

/**
 * A pessoa corrigiu o nome? ("não é a Monica, é a Laura", "meu nome é Laura", "número errado").
 * `denied`: negou ser quem a gente chamou. `name`: nome que ela disse (só confia em "é a X" solto se ela negou antes).
 */
export function detectNameCorrection(text: string, known: string | null | undefined): { denied: boolean; name: string | null } {
  const knownFirst = strip(firstName(known));
  const plain = strip(text);
  const denied =
    (Boolean(knownFirst) && new RegExp(`n[aã]o\\s+(?:e|eh|sou|se\\s+chama|tem)\\s+(?:a\\s+|o\\s+|nenhuma?\\s+)?${escapeRe(knownFirst)}(?![a-z])`).test(plain)) ||
    /numero errado|\bengano\b/.test(plain);
  const strong = /(?:meu nome (?:é|e|eh)|me chamo|aqui (?:é|e|eh)(?: a| o)?|quem fala (?:é|e|eh)(?: a| o)?|\bsou (?:a|o))\s+([A-Za-zÀ-ÿ]{2,})/gi;
  const weak = /(?:^|[\s,.!?/])(?:é|e|eh)\s+(?:a|o)\s+([A-Za-zÀ-ÿ]{2,})/gi;
  const pick = (re: RegExp) => {
    for (const m of text.matchAll(re)) {
      const word = strip(m[1] ?? "");
      if (word && word !== knownFirst && !NOT_NAMES.has(word)) return firstName(m[1]);
    }
    return null;
  };
  return { denied, name: pick(strong) ?? (denied ? pick(weak) : null) };
}

/** Troca um primeiro nome já escrito na mensagem por outro; sem nome novo, tira o nome (e a vírgula). */
export function swapName(message: string, oldFirst: string, newFirst: string | null): string {
  if (!oldFirst) return message;
  const re = new RegExp(`(?<![\\p{L}])${escapeRe(oldFirst)}(?![\\p{L}])`, "giu");
  return newFirst ? message.replace(re, newFirst) : fillName(message.replace(re, "{nome}"), "");
}
