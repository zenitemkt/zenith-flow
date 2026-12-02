/** Contexto é todo pt-BR/BRL — assume DDI 55 quando o número vem sem código de país. */
export function normalizeWhatsappNumber(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length <= 11) return `55${digits}`;
  return digits;
}

/**
 * Link de conversa com texto pronto. Usa `api.whatsapp.com/send` e não `wa.me`: o redirect do wa.me
 * re-codifica o texto e quebra emojis de 4 bytes (😊 vira "�"). Sem texto, abre a conversa vazia.
 */
export function buildWhatsappLink(phone: string, message?: string): string {
  const base = `https://api.whatsapp.com/send?phone=${encodeURIComponent(phone)}`;
  return message ? `${base}&text=${encodeURIComponent(message)}` : base;
}

/** Mensagem padrão pros links manuais de WhatsApp — cada fluxo escreve sua própria intro. */
export function buildWhatsappMessage(intro: string, url: string): string {
  return `${intro} ${url}`;
}
