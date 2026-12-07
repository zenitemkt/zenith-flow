/** Mensagem pronta para mandar a cobrança do Asaas no WhatsApp do cliente (Nova receita e "Enviar cobrança"). */
export type ChargePayMethod = "pix" | "credito" | "nenhuma";

export interface ChargeResult {
  invoiceUrl: string | null;
  pixPayload: string | null;
  amountCents: number;
  payerName: string;
  whatsapp: string | null;
}

export const brlCents = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function chargeMessage(c: ChargeResult, description: string, method: ChargePayMethod, installments: number, recurring: boolean, setupFeeCents = 0): string {
  const first = c.payerName.split(" ")[0] ?? "";
  const how = method === "pix" ? "no Pix" : installments > 1 ? `em ${installments}x de ${brlCents(Math.round(c.amountCents / installments))} no cartão` : "no cartão";
  const lines = [
    `Olá${first ? `, ${first}` : ""}! Tudo bem? 😊`,
    "",
    setupFeeCents > 0
      ? `Segue a primeira cobrança de ${description}: ${brlCents(c.amountCents)} ${how}, sendo ${brlCents(c.amountCents - setupFeeCents)} da mensalidade e ${brlCents(setupFeeCents)} da taxa de implementação. Nos próximos meses, a cobrança é de ${brlCents(c.amountCents - setupFeeCents)}.`
      : `Segue a cobrança de ${description}: ${brlCents(c.amountCents)} ${how}${recurring ? ", com cobrança mensal" : ""}.`,
    "",
    `Link para pagamento: ${c.invoiceUrl ?? ""}`,
  ];
  if (c.pixPayload) lines.push("", "Se preferir, use o Pix copia e cola abaixo:", c.pixPayload);
  lines.push("", "Qualquer dúvida, é só me chamar!");
  return lines.join("\n");
}

export function whatsappHref(phone: string | null, message: string): string {
  return `https://wa.me/${phone ?? ""}?text=${encodeURIComponent(message)}`;
}
