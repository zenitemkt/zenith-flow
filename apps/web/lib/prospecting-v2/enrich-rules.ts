/**
 * Regras puras do enriquecimento da Prospecção V2 (sem rede nem banco): ler o HTML do site, achar CNPJ e
 * Instagram, escolher o sócio da Receita e montar o mini-diagnóstico. Testadas sem rede.
 */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

/** Texto visível do HTML (sem script/style/svg), espaços normalizados, limitado. */
export function htmlToText(html: string, max = 6000): string {
  return html
    .replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|section|article|footer|header)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#?\w+);/g, (m, e: string) => ENTITIES[e.toLowerCase()] ?? (e.startsWith("#") ? String.fromCharCode(Number(e.slice(1)) || 32) : m))
    .replace(/[ \t\f\v\r]+/g, " ")
    .replace(/\n\s*/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim()
    .slice(0, max);
}

/** CNPJ válido (dígitos verificadores). */
export function isValidCnpj(digits: string): boolean {
  if (!/^\d{14}$/.test(digits) || /^(\d)\1{13}$/.test(digits)) return false;
  const calc = (len: number) => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((total, w, i) => total + w * Number(digits[i]), 0);
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return calc(12) === Number(digits[12]) && calc(13) === Number(digits[13]);
}

/** Primeiro CNPJ válido escrito no texto (formatado ou só dígitos). */
export function findCnpj(text: string): string | null {
  for (const m of text.matchAll(/\b(\d{2})\.?(\d{3})\.?(\d{3})\/?(\d{4})-?(\d{2})\b/g)) {
    const digits = m.slice(1, 6).join("");
    if (isValidCnpj(digits)) return digits;
  }
  return null;
}

const IG_RESERVED = new Set(["p", "reel", "reels", "explore", "stories", "accounts", "tv", "about", "developer", "legal", "direct", "sharer"]);

/** Perfil do Instagram linkado no HTML (ignora post, reel, explore...). */
export function findInstagram(html: string): string | null {
  for (const m of html.matchAll(/instagram\.com\/([A-Za-z0-9._]{1,30})/gi)) {
    const handle = m[1]!.replace(/\.+$/, "").toLowerCase();
    if (handle && !IG_RESERVED.has(handle)) return handle;
  }
  return null;
}

/** Link da página "sobre / quem somos / equipe" no mesmo site, absoluto. */
export function findAboutLink(html: string, baseUrl: string): string | null {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return null;
  }
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1]!;
    const label = htmlToText(m[2]!, 80).toLowerCase();
    if (!/(sobre|quem somos|nossa hist|equipe|institucional|a escola|a cl[ií]nica|conhe[cç]a)/.test(`${href.toLowerCase()} ${label}`)) continue;
    try {
      const url = new URL(href, base);
      if (url.hostname === base.hostname && url.href !== base.href) return url.href;
    } catch {
      // link quebrado: ignora
    }
  }
  return null;
}

export const hasMobileViewport = (html: string) => /<meta[^>]+name=["']viewport["'][^>]*>/i.test(html);

export interface Partner {
  name: string;
  role: string | null;
}

/** Sócio mais provável de decidir: administrador primeiro, senão o primeiro da lista. */
export function pickPartner(partners: Partner[]): Partner | null {
  if (!partners.length) return null;
  return partners.find((p) => /administrador|diretor|presidente/i.test(p.role ?? "")) ?? partners[0]!;
}

/** Nome em CAIXA ALTA da Receita para "Patricia Souza". */
export function titleCaseName(name: string): string {
  return name
    .toLocaleLowerCase("pt-BR")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (/^(da|de|do|das|dos|e)$/.test(w) ? w : w.charAt(0).toLocaleUpperCase("pt-BR") + w.slice(1)))
    .join(" ");
}

// ---------------------------------------------------------------- mini-diagnóstico

export type DiagnosisStatus = "good" | "warn" | "bad";
export interface DiagnosisItem {
  key: "google" | "site" | "instagram";
  status: DiagnosisStatus;
  text: string;
}
export interface Diagnosis {
  items: DiagnosisItem[];
}

export interface DiagnosisInput {
  rating: number | null;
  reviewCount: number | null;
  website: string | null;
  site: { ok: boolean; ms: number; https: boolean; mobile: boolean } | null;
  instagram: { handle: string; followers: number | null; daysSinceLastPost: number | null } | null;
  instagramChecked: boolean;
}

const fmt = (n: number) => n.toLocaleString("pt-BR");

/** Fatos simples e verificáveis: nada de nota inventada. */
export function buildDiagnosis(d: DiagnosisInput): Diagnosis {
  const items: DiagnosisItem[] = [];

  if (d.rating == null) items.push({ key: "google", status: "bad", text: "Sem nota no Google" });
  else {
    const reviews = d.reviewCount ?? 0;
    const status: DiagnosisStatus = d.rating >= 4.6 && reviews >= 50 ? "good" : d.rating < 4.2 || reviews < 20 ? "bad" : "warn";
    items.push({ key: "google", status, text: `Nota ${d.rating.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} no Google com ${fmt(reviews)} avaliações` });
  }

  if (!d.website) items.push({ key: "site", status: "bad", text: "Sem site próprio" });
  else if (!d.site?.ok) items.push({ key: "site", status: "bad", text: "Site fora do ar ou com erro" });
  else {
    const problems = [!d.site.https && "sem cadeado (https)", !d.site.mobile && "não adaptado ao celular", d.site.ms > 4000 && "lento para abrir"].filter(Boolean) as string[];
    items.push(problems.length ? { key: "site", status: "warn", text: `Site ${problems.join(", ")}` } : { key: "site", status: "good", text: "Site no ar e adaptado ao celular" });
  }

  if (d.instagram) {
    const { followers, daysSinceLastPost } = d.instagram;
    const base = `Instagram @${d.instagram.handle}${followers != null ? ` com ${fmt(followers)} seguidores` : ""}`;
    if (daysSinceLastPost == null) items.push({ key: "instagram", status: "warn", text: base });
    else if (daysSinceLastPost > 30) items.push({ key: "instagram", status: "bad", text: `${base}, sem post há ${daysSinceLastPost} dias` });
    else if (daysSinceLastPost > 10) items.push({ key: "instagram", status: "warn", text: `${base}, último post há ${daysSinceLastPost} dias` });
    else items.push({ key: "instagram", status: "good", text: `${base}, postando com frequência` });
  } else if (d.instagramChecked) {
    items.push({ key: "instagram", status: "bad", text: "Instagram não encontrado no site" });
  }
  return { items };
}

/** Texto do {diagnostico} nas mensagens: só o que precisa melhorar, em tópicos. */
export function diagnosisText(diagnosis: unknown): string {
  const items = (diagnosis as Diagnosis | null)?.items;
  if (!Array.isArray(items)) return "";
  return items
    .filter((i) => i.status !== "good")
    .map((i) => `• ${i.text}`)
    .join("\n");
}
