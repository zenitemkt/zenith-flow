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
}

const cityName = (city: string) => city.split(",")[0]!.trim();

/**
 * Gancho de dor da mensagem 3 do WhatsApp, em minúscula pra vir depois do nome ("Carlos, pesquisei...").
 * Só afirma o que o Google Maps mostra: sem site é fato; com site, não dá pra dizer que está mal ranqueado.
 */
export function whatsappHook(p: ProspectCopyInput): string {
  if (!p.website) return `pesquisei aqui a ${p.name} e não encontrei um site de vocês na internet.`;
  return `vi que a ${p.name} já tem site, e dá pra fazer ele trabalhar bem mais a favor de vocês no Google.`;
}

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

/** Primeira mensagem: só a saudação, mandada à mão pelo botão. */
export const DEFAULT_WHATSAPP_OPENER = "Olá, {nome}! Tudo bem por aí? 😊";

/** Mensagem 2: apresentação. O sistema manda sozinho (sem IA) assim que a pessoa responde a saudação. */
export const DEFAULT_WHATSAPP_SECOND = "Prazer! Aqui é a Milena, da Zenite Marketing Hub, agência de marketing aqui de Americana 😊";

/**
 * Mensagem 3: o gancho de dor, uns segundos depois da mensagem 2, terminando com a pergunta. A resposta
 * a ela decide: negativa desqualifica, qualquer outra vai pra equipe como lead aquecido.
 */
export const DEFAULT_WHATSAPP_THIRD =
  "{gancho} A gente trabalha exatamente com isso: cria sites pensados pra colocar a empresa entre os primeiros resultados do Google. Já pensou alguém pesquisar {nicho} em {cidade} e encontrar vocês logo em primeiro?\n\nA gente também cuida de redes sociais e tráfego pago, que são aqueles anúncios patrocinados que você vê no Instagram e no Facebook 😉\n\n{nome}, você já ouviu falar sobre isso? Posso te explicar melhor como funciona e como a gente trabalha?";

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
