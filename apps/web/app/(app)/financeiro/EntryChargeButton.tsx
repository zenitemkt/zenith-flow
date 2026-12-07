"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@zenite-mkt/ui";
import { FormField } from "@/app/_components/FormField";
import { chargeMessage, whatsappHref, type ChargePayMethod, type ChargeResult } from "@/lib/finance-charge-message";

const SELECT_CLASS = "h-11 rounded-lg border border-[#D0D5DD] px-3 text-sm outline-none focus:border-[#FF2B00]";
const BUTTON_CLASS = "flex h-7 items-center justify-center rounded-md border border-[#D0D5DD] px-2 text-xs font-medium text-[#344054] hover:bg-[#F6F7FB] disabled:opacity-60";

/**
 * Contas a receber: "Enviar cobrança" (reabre a mensagem com link/Pix pra mandar no WhatsApp) para quem já tem cobrança no
 * Asaas, ou "Gerar cobrança" (única, Pix ou cartão) para receita em aberto que ainda não tem.
 */
export function EntryChargeButton({ entryId, hasCharge, amountCents, description }: { entryId: string; hasCharge: boolean; amountCents: number; description: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<ChargeResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [method, setMethod] = useState<Exclude<ChargePayMethod, "nenhuma">>("pix");
  const [installments, setInstallments] = useState(1);
  const [interestMode, setInterestMode] = useState<"" | "assumir" | "repassar">("");
  const [payerName, setPayerName] = useState("");
  const [payerDocument, setPayerDocument] = useState("");
  const [payerEmail, setPayerEmail] = useState("");
  const [payerPhone, setPayerPhone] = useState("");
  const effectiveInterest = interestMode || (amountCents >= 150000 ? "assumir" : "repassar");

  function close() {
    setOpen(false);
    setError(null);
    setResult(null);
    setMessage("");
    setCopied(false);
  }

  async function openResend() {
    setOpen(true);
    setLoading(true);
    const response = await fetch(`/api/finance/entries/${entryId}/charge`);
    const body = await response.json().catch(() => null);
    setLoading(false);
    if (!response.ok) return setError(body?.error ?? "Não foi possível carregar a cobrança.");
    setResult(body.charge);
    setMessage(chargeMessage(body.charge, body.description, body.method, body.installments, body.recurring));
  }

  async function generate(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    const response = await fetch(`/api/finance/entries/${entryId}/charge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paymentMethod: method, installments: method === "credito" ? installments : 1, interestMode: effectiveInterest, payerName, payerDocument, payerEmail, payerPhone }),
    });
    const body = await response.json().catch(() => null);
    setLoading(false);
    if (!response.ok) return setError(body?.error ?? "Não foi possível gerar a cobrança.");
    setResult(body.charge);
    setMessage(chargeMessage(body.charge, description, method, method === "credito" ? installments : 1, false));
    router.refresh();
  }

  return (
    <>
      <button type="button" className={BUTTON_CLASS} onClick={() => (hasCharge ? void openResend() : setOpen(true))}>
        {hasCharge ? "Enviar cobrança" : "Gerar cobrança"}
      </button>
      <Modal open={open} onClose={close} title={result ? "Enviar cobrança" : hasCharge ? "Enviar cobrança" : "Gerar cobrança no Asaas"}>
        {result ? (
          <div className="flex flex-col gap-3">
            <textarea aria-label="Mensagem para o cliente" value={message} onChange={(e) => setMessage(e.target.value)} rows={10} className="rounded-lg border border-[#D0D5DD] p-3 text-sm outline-none focus:border-[#FF2B00]" />
            {!result.whatsapp && <p className="text-xs text-[#667085]">Sem WhatsApp cadastrado no cliente: o botão abre o WhatsApp para você escolher o contato.</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => void navigator.clipboard.writeText(message).then(() => setCopied(true))} className="flex h-10 items-center justify-center rounded-lg border border-[#E4E7EC] px-4 text-sm font-medium text-[#344054]">
                {copied ? "Copiada!" : "Copiar mensagem"}
              </button>
              {result.invoiceUrl && (
                <button type="button" onClick={() => void navigator.clipboard.writeText(result.invoiceUrl ?? "")} className="flex h-10 items-center justify-center rounded-lg border border-[#E4E7EC] px-4 text-sm font-medium text-[#344054]">
                  Copiar link
                </button>
              )}
              <a href={whatsappHref(result.whatsapp, message)} target="_blank" rel="noreferrer" className="flex h-10 items-center justify-center rounded-lg px-4 text-sm font-semibold text-white" style={{ backgroundColor: "#16A36A" }}>
                Enviar no WhatsApp
              </a>
            </div>
          </div>
        ) : hasCharge ? (
          <p className="text-sm text-[#475467]">{loading ? "Carregando a cobrança..." : error}</p>
        ) : (
          <form onSubmit={generate} className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`charge-method-${entryId}`} className="text-sm font-medium text-[#344054]">Forma de pagamento</label>
                <select id={`charge-method-${entryId}`} value={method} onChange={(e) => setMethod(e.target.value as "pix" | "credito")} className={SELECT_CLASS}>
                  <option value="pix">Pix</option>
                  <option value="credito">Cartão de crédito</option>
                </select>
              </div>
              {method === "credito" && (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={`charge-inst-${entryId}`} className="text-sm font-medium text-[#344054]">Parcelas</label>
                  <select id={`charge-inst-${entryId}`} value={installments} onChange={(e) => setInstallments(Number(e.target.value))} className={SELECT_CLASS}>
                    {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>{n === 1 ? "À vista (1x)" : `${n}x`}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            {method === "credito" && installments > 1 && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`charge-interest-${entryId}`} className="text-sm font-medium text-[#344054]">Juros do parcelamento</label>
                <select id={`charge-interest-${entryId}`} value={effectiveInterest} onChange={(e) => setInterestMode(e.target.value as "assumir" | "repassar")} className={SELECT_CLASS}>
                  <option value="assumir">Zenite assume</option>
                  <option value="repassar">Repassar ao cliente</option>
                </select>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Nome de quem paga" name="payerName" value={payerName} onChange={(e) => setPayerName(e.target.value)} placeholder="Vazio = nome do cliente" />
              <FormField label="CPF ou CNPJ" name="payerDocument" inputMode="numeric" value={payerDocument} onChange={(e) => setPayerDocument(e.target.value)} placeholder="Vazio = do cliente" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="E-mail (opcional)" name="payerEmail" type="email" value={payerEmail} onChange={(e) => setPayerEmail(e.target.value)} />
              <FormField label="WhatsApp (opcional)" name="payerPhone" inputMode="tel" value={payerPhone} onChange={(e) => setPayerPhone(e.target.value)} placeholder="Vazio = do cliente" />
            </div>
            {error && <p className="text-sm font-medium text-[#D94343]">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={close} className="flex h-10 items-center justify-center rounded-lg px-4 text-sm font-medium text-[#475467] hover:bg-[#F6F7FB]">Cancelar</button>
              <button type="submit" disabled={loading} className="flex h-10 items-center justify-center rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-60" style={{ backgroundColor: "#FF2B00" }}>
                {loading ? "Gerando..." : "Gerar cobrança"}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
