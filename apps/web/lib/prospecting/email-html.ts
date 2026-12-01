import { renderCopy, type ProspectCopyInput } from "./copy";

/**
 * HTML dos e-mails da prospecção. O editor (contentEditable, igual ao do Gmail) gera HTML no navegador;
 * aqui ele é higienizado com uma lista fechada de tags/atributos antes de salvar e de enviar, e as
 * variáveis são trocadas com o valor escapado. Sem dependências: roda no servidor e no navegador.
 */

const ALLOWED_TAGS = new Set(["p", "div", "br", "b", "strong", "i", "em", "u", "s", "a", "ul", "ol", "li", "img", "h2", "h3", "blockquote", "hr"]);
const VOID_TAGS = new Set(["br", "img", "hr"]);
/** Conteúdo inteiro descartado (não só a tag). */
const DROP_WITH_CONTENT = /<(script|style|iframe|object|embed|noscript|template|svg|math|head|title)\b[\s\S]*?<\/\1\s*>/gi;

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function attr(raw: string, name: string): string | null {
  const match = raw.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i"));
  if (!match) return null;
  return (match[1] ?? match[2] ?? match[3] ?? "").replace(/&amp;/g, "&").trim();
}

/** Largura de imagem aceita no corpo do e-mail (o e-mail tem 560px de largura). */
export const MIN_IMG_WIDTH = 40;
export const MAX_IMG_WIDTH = 1200;

const SAFE_HREF =/^(https?:\/\/|mailto:|tel:)/i;
/** Imagem no corpo: https ou a rota pública do sistema (o editor grava o caminho relativo; vira absoluto no envio). */
const SAFE_SRC = /^(https:\/\/|\/api\/public\/prospect-media\?k=)/i;

/** Mantém só formatação simples, links http(s)/mailto/tel e imagens https. Tudo o mais vira texto ou some. */
export function sanitizeEmailHtml(html: string): string {
  const input = html.replace(/<!--[\s\S]*?-->/g, "").replace(DROP_WITH_CONTENT, "");
  let out = "";
  let last = 0;
  const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^<>]*)>/g;
  for (let m = tagRe.exec(input); m; m = tagRe.exec(input)) {
    out += escapeStray(input.slice(last, m.index));
    last = tagRe.lastIndex;
    const tag = m[1]!.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) continue;
    const closing = m[0].startsWith("</");
    if (closing) {
      if (!VOID_TAGS.has(tag)) out += `</${tag}>`;
      continue;
    }
    const raw = m[2] ?? "";
    if (tag === "a") {
      const href = attr(raw, "href");
      out += href && SAFE_HREF.test(href) ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">` : "<a>";
    } else if (tag === "img") {
      const src = attr(raw, "src");
      if (!src || !SAFE_SRC.test(src)) continue;
      const alt = attr(raw, "alt") ?? "";
      // Largura escolhida no editor (em px). O atributo `width` é o que o Outlook respeita; o style cobre o resto.
      const width = Number(attr(raw, "width"));
      const sized = Number.isInteger(width) && width >= MIN_IMG_WIDTH && width <= MAX_IMG_WIDTH;
      out += sized
        ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" width="${width}" style="width:${width}px;max-width:100%;height:auto">`
        : `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" style="max-width:100%;height:auto">`;
    } else {
      out += `<${tag}>`;
    }
  }
  out += escapeStray(input.slice(last));
  return out.trim();
}

/** Texto entre tags: o navegador já entrega com entidades; só sobra "<" ou ">" solto de HTML quebrado. */
const escapeStray = (text: string) => text.replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Texto puro (modelos antigos e lembretes padrão) → HTML de parágrafos. */
export function textToEmailHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/** Versão em texto puro do e-mail (parte "text" do envio, menos chance de cair no spam). */
export function emailHtmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h2|h3|blockquote)>/gi, "\n\n")
    .replace(/<li>/gi, "- ")
    .replace(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, label: string) => (label.replace(/<[^>]+>/g, "").trim() === href ? href : `${label} (${href})`))
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Troca as variáveis num modelo HTML, com os valores escapados. */
export function renderEmailHtml(template: string, p: ProspectCopyInput, hook: string, ownerName?: string | null): string {
  const safe: ProspectCopyInput = { ...p, name: escapeHtml(p.name), segment: escapeHtml(p.segment), city: escapeHtml(p.city) };
  return renderCopy(template, safe, escapeHtml(hook), ownerName ? escapeHtml(ownerName) : null);
}

/** Assunto: texto puro, sem HTML. */
export function renderEmailSubject(template: string, p: ProspectCopyInput, hook: string, ownerName?: string | null): string {
  return renderCopy(template, p, hook, ownerName).replace(/\s+/g, " ").slice(0, 200);
}

/** Moldura do e-mail com o link de sair da lista. `baseUrl` torna absolutas as imagens subidas no editor. */
export function wrapProspectEmail(bodyHtml: string, optOutUrl: string, baseUrl = ""): string {
  const styled = bodyHtml.replace(/<p>/g, '<p style="margin:0 0 14px">').replace(/src="\/api\/public\//g, `src="${baseUrl}/api/public/`);
  return `<div style="font-family:sans-serif;max-width:560px;color:#101828;font-size:15px;line-height:1.5">${styled}<p style="margin-top:24px;color:#98A2B3;font-size:12px">Não quer mais receber nossos e-mails? <a href="${escapeHtml(optOutUrl)}" style="color:#98A2B3">Sair da lista</a>.</p></div>`;
}
