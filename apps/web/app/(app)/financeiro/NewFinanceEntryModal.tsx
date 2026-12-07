"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@zenite-mkt/ui";
import { FormField } from "@/app/_components/FormField";
import { FINANCE_CATEGORY_NATURE_LABELS, DESPESA_CATEGORY_NATURES } from "@/lib/finance";
import type { FinanceEntryType, FinanceCategoryNature } from "@zenite-mkt/db";
import { useSubmitGuard } from "@/lib/useSubmitGuard";
import {
  EMPTY_SPLIT,
  amountInputToCents,
  splitProportionally,
  splitValueFromShares,
  splitValueToBody,
  type ShareInput,
  type SplitFormValue,
} from "@/lib/finance-shares";
import { PartnerSplitFields, type PartnerChoice } from "./PartnerSplitFields";

interface Option {
  id: string;
  name: string;
}

const NEW_CATEGORY = "__new__";
const SELECT_CLASS = "h-11 rounded-lg border border-[#D0D5DD] px-3 text-sm outline-none focus:border-[#FF2B00]";

type BillingKind = "" | "escopo_fechado" | "recorrente";
type PayMethod = "pix" | "credito" | "nenhuma";
interface ChargeResult {
  invoiceUrl: string | null;
  pixPayload: string | null;
  amountCents: number;
  payerName: string;
  whatsapp: string | null;
}

const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Mensagem pronta para mandar a cobrança no WhatsApp do cliente. */
function chargeMessage(c: ChargeResult, description: string, method: PayMethod, installments: number, recurring: boolean, setupFeeCents = 0): string {
  const first = c.payerName.split(" ")[0] ?? "";
  const how = method === "pix" ? "no Pix" : installments > 1 ? `em ${installments}x de ${brl(Math.round(c.amountCents / installments))} no cartão` : "no cartão";
  const lines = [
    `Olá${first ? `, ${first}` : ""}! Tudo bem? 😊`,
    "",
    setupFeeCents > 0
      ? `Segue a primeira cobrança de ${description}: ${brl(c.amountCents)} ${how}, sendo ${brl(c.amountCents - setupFeeCents)} da mensalidade e ${brl(setupFeeCents)} da taxa de implementação. Nos próximos meses, a cobrança é de ${brl(c.amountCents - setupFeeCents)}.`
      : `Segue a cobrança de ${description}: ${brl(c.amountCents)} ${how}${recurring ? ", com cobrança mensal" : ""}.`,
    "",
    `Link para pagamento: ${c.invoiceUrl ?? ""}`,
  ];
  if (c.pixPayload) lines.push("", "Se preferir, use o Pix copia e cola abaixo:", c.pixPayload);
  lines.push("", "Qualquer dúvida, é só me chamar!");
  return lines.join("\n");
}

export function NewFinanceEntryModal({
  type,
  categories,
  clients,
  projects,
  partners = [],
  clientShares = {},
}: {
  type: FinanceEntryType;
  categories: Option[];
  clients: Option[];
  projects: Option[];
  partners?: PartnerChoice[];
  /** Padrão de divisão de cada cliente (id → partes), para pré-preencher receitas. */
  clientShares?: Record<string, ShareInput[]>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [competencyDate, setCompetencyDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryNature, setNewCategoryNature] = useState<FinanceCategoryNature>("DESPESA_OPERACIONAL");
  const [clientId, setClientId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [split, setSplit] = useState<SplitFormValue>(EMPTY_SPLIT);
  /** Enquanto a pessoa não mexe na divisão, ela segue o padrão do cliente escolhido. */
  const [splitTouched, setSplitTouched] = useState(false);
  const [billingKind, setBillingKind] = useState<BillingKind>("");
  const [payMethod, setPayMethod] = useState<PayMethod>("pix");
  const [installments, setInstallments] = useState(1);
  const [interestMode, setInterestMode] = useState<"" | "assumir" | "repassar">("");
  const [hasSetupFee, setHasSetupFee] = useState(false);
  const [setupFee, setSetupFee] = useState("");
  const [contractMonths, setContractMonths] = useState("12");
  const [dunningDay, setDunningDay] = useState("");
  const [dunningTime, setDunningTime] = useState("18:00");
  const [payerName, setPayerName] = useState("");
  const [payerDocument, setPayerDocument] = useState("");
  const [payerEmail, setPayerEmail] = useState("");
  const [payerPhone, setPayerPhone] = useState("");
  const [result, setResult] = useState<ChargeResult | null>(null);
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);
  /** Lançamento já criado mas cobrança falhou: não deixa criar de novo (duplicaria a receita). */
  const [created, setCreated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const guardSubmit = useSubmitGuard();

  const label = type === "RECEITA" ? "Nova receita" : "Nova despesa";
  const isRevenue = type === "RECEITA";
  const recurring = billingKind === "recorrente";
  // Recorrente com taxa de implementação: o 1º mês = mensalidade + taxa (os próximos, só a mensalidade).
  const setupFeeCents = isRevenue && recurring && hasSetupFee ? (amountInputToCents(setupFee) ?? 0) : 0;
  const monthlyCents = amountInputToCents(amount);
  const totalCents = monthlyCents === null ? null : monthlyCents + setupFeeCents;
  const showInstallments = isRevenue && payMethod === "credito" && !recurring;
  const recurringPix = isRevenue && recurring && payMethod === "pix";
  // Sem dia escolhido, a Milena cobra no próprio dia do vencimento.
  const effectiveDunningDay = dunningDay || (dueDate ? String(Number(dueDate.slice(8, 10))) : "");
  // Regra da Zenite: a partir de R$ 1.500 a Zenite assume os juros; abaixo disso, repassa ao cliente.
  const effectiveInterest = interestMode || ((totalCents ?? 0) >= 150000 ? "assumir" : "repassar");

  /** Receita de cliente com padrão cadastrado: já vem dividida como no cadastro dele. */
  function followClientDefault(nextClientId: string, nextAmount: string) {
    if (type !== "RECEITA" || splitTouched) return;
    const weights = clientShares[nextClientId] ?? [];
    if (weights.length === 0) return setSplit(EMPTY_SPLIT);
    if (weights.length === 1) return setSplit({ choice: weights[0]!.partnerId, amounts: {} });
    const cents = amountInputToCents(nextAmount);
    setSplit(cents && cents > 0 ? splitValueFromShares(splitProportionally(cents, weights)) : { choice: "split", amounts: {} });
  }

  function close() {
    setDescription("");
    setAmount("");
    setDueDate("");
    setCategoryId("");
    setNewCategoryName("");
    setNewCategoryNature("DESPESA_OPERACIONAL");
    setClientId("");
    setProjectId("");
    setSplit(EMPTY_SPLIT);
    setSplitTouched(false);
    setBillingKind("");
    setPayMethod("pix");
    setInstallments(1);
    setInterestMode("");
    setHasSetupFee(false);
    setSetupFee("");
    setContractMonths("12");
    setDunningDay("");
    setDunningTime("18:00");
    setPayerName("");
    setPayerDocument("");
    setPayerEmail("");
    setPayerPhone("");
    setResult(null);
    setMessage("");
    setCopied(false);
    setCreated(false);
    setError(null);
    setOpen(false);
  }

  /** Divisão no valor final (com taxa de implementação somada), se ainda segue o padrão do cliente. */
  function submitSplit(): SplitFormValue {
    const weights = clientShares[clientId] ?? [];
    if (type !== "RECEITA" || splitTouched || weights.length < 2 || !totalCents) return split;
    return splitValueFromShares(splitProportionally(totalCents, weights));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    await guardSubmit(async () => {
      setError(null);
      setLoading(true);

      const response = await fetch("/api/finance/entries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type,
          description,
          amount: (totalCents ?? 0) / 100,
          setupFee: setupFeeCents / 100,
          competencyDate,
          dueDate,
          categoryId: categoryId && categoryId !== NEW_CATEGORY ? categoryId : null,
          categoryName: categoryId === NEW_CATEGORY ? newCategoryName : null,
          categoryNature: categoryId === NEW_CATEGORY && type === "DESPESA" ? newCategoryNature : null,
          clientId: clientId || null,
          projectId: projectId || null,
          shares: splitValueToBody(submitSplit()),
          ...(isRevenue
            ? {
                billingKind,
                paymentMethod: payMethod === "nenhuma" ? null : payMethod,
                installments: showInstallments ? installments : 1,
                interestMode: effectiveInterest,
                ...(recurringPix ? { contractMonths: Number(contractMonths), dunningDay: Number(effectiveDunningDay), dunningTime } : {}),
                payerName: payerName || null,
                payerDocument: payerDocument || null,
                payerEmail: payerEmail || null,
                payerPhone: payerPhone || null,
              }
            : {}),
        }),
      });

      setLoading(false);
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setError(body?.error ?? "Não foi possível criar o lançamento.");
        return;
      }

      const body = await response.json().catch(() => null);
      router.refresh();
      if (body?.chargeError) {
        setCreated(true);
        setError(`${body.chargeError} Gere a cobrança manualmente no Asaas ou exclua o lançamento e tente de novo.`);
        return;
      }
      if (body?.charge) {
        const charge = body.charge as ChargeResult;
        setResult(charge);
        setMessage(chargeMessage(charge, description, payMethod, showInstallments ? installments : 1, recurring, setupFeeCents));
        return;
      }
      close();
    });
  }

  const waHref = result ? `https://wa.me/${result.whatsapp ?? ""}?text=${encodeURIComponent(message)}` : "#";

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-10 items-center justify-center rounded-lg px-4 text-sm font-semibold text-white"
        style={{ backgroundColor: "#FF2B00" }}
      >
        {label}
      </button>
      <Modal open={open} onClose={close} title={result ? "Cobrança gerada" : label}>
        {result ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-[#475467]">
              Receita criada e cobrança de <strong className="text-[#101828]">{brl(result.amountCents)}</strong> gerada no Asaas. Revise a mensagem e envie ao cliente.
            </p>
            <textarea
              aria-label="Mensagem para o cliente"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={10}
              className="rounded-lg border border-[#D0D5DD] p-3 text-sm outline-none focus:border-[#FF2B00]"
            />
            {!result.whatsapp && <p className="text-xs text-[#667085]">Sem WhatsApp cadastrado no cliente: o botão abre o WhatsApp para você escolher o contato.</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(message).then(() => setCopied(true));
                }}
                className="flex h-10 items-center justify-center rounded-lg border border-[#E4E7EC] px-4 text-sm font-medium text-[#344054]"
              >
                {copied ? "Copiada!" : "Copiar mensagem"}
              </button>
              <a href={waHref} target="_blank" rel="noreferrer" className="flex h-10 items-center justify-center rounded-lg px-4 text-sm font-semibold text-white" style={{ backgroundColor: "#16A36A" }}>
                Enviar no WhatsApp
              </a>
              <button type="button" onClick={close} className="flex h-10 items-center justify-center rounded-lg px-4 text-sm font-medium text-[#475467] hover:bg-[#F6F7FB]">
                Concluir
              </button>
            </div>
          </div>
        ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <FormField
            label="Descrição"
            name="description"
            required
            autoFocus
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <div className="grid grid-cols-2 gap-3">
            <FormField
              label={isRevenue && recurring ? "Mensalidade (R$)" : "Valor (R$)"}
              name="amount"
              type="text"
              inputMode="decimal"
              required
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                followClientDefault(clientId, e.target.value);
              }}
              placeholder="1500,00"
            />
            <FormField
              label="Vencimento"
              name="dueDate"
              type="date"
              required
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>
          <FormField
            label="Competência"
            name="competencyDate"
            type="date"
            required
            value={competencyDate}
            onChange={(e) => setCompetencyDate(e.target.value)}
          />

          <div className="flex flex-col gap-1.5">
            <label htmlFor="finance-category" className="text-sm font-medium text-[#344054]">
              Categoria (opcional)
            </label>
            <select
              id="finance-category"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="h-11 rounded-lg border border-[#D0D5DD] px-3 text-sm outline-none focus:border-[#FF2B00]"
            >
              <option value="">Sem categoria</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              <option value={NEW_CATEGORY}>+ Nova categoria...</option>
            </select>
            {categoryId === NEW_CATEGORY && (
              <input
                type="text"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="Nome da categoria"
                className="h-11 rounded-lg border border-[#D0D5DD] px-3 text-sm outline-none focus:border-[#FF2B00]"
              />
            )}
            {categoryId === NEW_CATEGORY && type === "DESPESA" && (
              <select
                aria-label="Natureza da nova categoria"
                value={newCategoryNature}
                onChange={(e) => setNewCategoryNature(e.target.value as FinanceCategoryNature)}
                className="h-11 rounded-lg border border-[#D0D5DD] px-3 text-sm outline-none focus:border-[#FF2B00]"
              >
                {DESPESA_CATEGORY_NATURES.map((nature) => (
                  <option key={nature} value={nature}>
                    {FINANCE_CATEGORY_NATURE_LABELS[nature]}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="finance-client" className="text-sm font-medium text-[#344054]">
                Cliente (opcional)
              </label>
              <select
                id="finance-client"
                value={clientId}
                onChange={(e) => {
                  setClientId(e.target.value);
                  followClientDefault(e.target.value, amount);
                }}
                className="h-11 rounded-lg border border-[#D0D5DD] px-3 text-sm outline-none focus:border-[#FF2B00]"
              >
                <option value="">Nenhum</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="finance-project" className="text-sm font-medium text-[#344054]">
                Projeto (opcional)
              </label>
              <select
                id="finance-project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="h-11 rounded-lg border border-[#D0D5DD] px-3 text-sm outline-none focus:border-[#FF2B00]"
              >
                <option value="">Nenhum</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <PartnerSplitFields
            partners={partners}
            value={split}
            onChange={(next) => {
              setSplitTouched(true);
              setSplit(next);
            }}
            totalCents={totalCents}
            label={type === "RECEITA" ? "Quem recebe" : "De quem é a despesa"}
            hint={type === "RECEITA" ? "Ao escolher o cliente, vem a divisão cadastrada nele; dá para trocar aqui." : undefined}
            idPrefix="new-entry"
          />

          {isRevenue && (
            <div className="flex flex-col gap-3 rounded-lg border border-[#E4E7EC] p-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="finance-kind" className="text-sm font-medium text-[#344054]">Tipo de serviço</label>
                  <select id="finance-kind" required value={billingKind} onChange={(e) => setBillingKind(e.target.value as BillingKind)} className={SELECT_CLASS}>
                    <option value="">Escolha...</option>
                    <option value="escopo_fechado">Escopo fechado</option>
                    <option value="recorrente">Serviço recorrente</option>
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="finance-method" className="text-sm font-medium text-[#344054]">Forma de pagamento</label>
                  <select id="finance-method" value={payMethod} onChange={(e) => setPayMethod(e.target.value as PayMethod)} className={SELECT_CLASS}>
                    <option value="pix">Pix</option>
                    <option value="credito">Cartão de crédito</option>
                    <option value="nenhuma">Não gerar cobrança</option>
                  </select>
                </div>
              </div>
              {showInstallments && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="finance-installments" className="text-sm font-medium text-[#344054]">Parcelas</label>
                    <select id="finance-installments" value={installments} onChange={(e) => setInstallments(Number(e.target.value))} className={SELECT_CLASS}>
                      {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={n}>{n === 1 ? "À vista (1x)" : `${n}x`}</option>
                      ))}
                    </select>
                  </div>
                  {installments > 1 && (
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="finance-interest" className="text-sm font-medium text-[#344054]">Juros do parcelamento</label>
                      <select id="finance-interest" value={effectiveInterest} onChange={(e) => setInterestMode(e.target.value as "assumir" | "repassar")} className={SELECT_CLASS}>
                        <option value="assumir">Zenite assume</option>
                        <option value="repassar">Repassar ao cliente</option>
                      </select>
                    </div>
                  )}
                </div>
              )}
              {recurring && payMethod !== "nenhuma" && <p className="text-xs text-[#667085]">Recorrente: assinatura no Asaas, uma cobrança por mês a partir do vencimento. Cada mês entra como um lançamento e o link aparece no portal do cliente.</p>}
              {recurring && (
                <div className="flex flex-col gap-2">
                  <label className="flex items-center gap-2 text-sm font-medium text-[#344054]">
                    <input type="checkbox" checked={hasSetupFee} onChange={(e) => setHasSetupFee(e.target.checked)} className="h-4 w-4 accent-[#FF2B00]" />
                    Tem taxa de implementação?
                  </label>
                  {hasSetupFee && (
                    <FormField label="Taxa de implementação (R$)" name="setupFee" inputMode="decimal" required value={setupFee} onChange={(e) => setSetupFee(e.target.value)} placeholder="500,00" />
                  )}
                  {hasSetupFee && totalCents !== null && setupFeeCents > 0 && (
                    <p className="text-xs text-[#667085]">
                      1º mês: <strong className="text-[#101828]">{brl(totalCents)}</strong> (mensalidade + implementação). Próximos meses: {brl(monthlyCents ?? 0)}.
                    </p>
                  )}
                </div>
              )}
              {recurringPix && (
                <div className="grid grid-cols-3 gap-3">
                  <FormField label="Meses de contrato" name="contractMonths" type="number" min={1} max={60} required value={contractMonths} onChange={(e) => setContractMonths(e.target.value)} />
                  <FormField label="Milena cobra no dia" name="dunningDay" type="number" min={1} max={31} required value={effectiveDunningDay} onChange={(e) => setDunningDay(e.target.value)} />
                  <FormField label="Às (hora)" name="dunningTime" type="time" required value={dunningTime} onChange={(e) => setDunningTime(e.target.value)} />
                </div>
              )}
              {recurringPix && <p className="text-xs text-[#667085]">Se a mensalidade do mês não for paga até esse dia e hora, a Milena manda a cobrança no WhatsApp do cliente. Escolha o cliente acima.</p>}
              {payMethod !== "nenhuma" && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <FormField label="Nome de quem paga" name="payerName" value={payerName} onChange={(e) => setPayerName(e.target.value)} placeholder="Vazio = nome do cliente" />
                    <FormField label="CPF ou CNPJ" name="payerDocument" inputMode="numeric" value={payerDocument} onChange={(e) => setPayerDocument(e.target.value)} placeholder="Vazio = do cliente" />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <FormField label="E-mail (opcional)" name="payerEmail" type="email" value={payerEmail} onChange={(e) => setPayerEmail(e.target.value)} />
                    <FormField label="WhatsApp (opcional)" name="payerPhone" inputMode="tel" value={payerPhone} onChange={(e) => setPayerPhone(e.target.value)} placeholder="Vazio = do cliente" />
                  </div>
                </>
              )}
            </div>
          )}

          {error && <p className="text-sm font-medium text-[#D94343]">{error}</p>}

          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={close}
              className="flex h-10 items-center justify-center rounded-lg px-4 text-sm font-medium text-[#475467] hover:bg-[#F6F7FB]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={loading || created}
              className="flex h-10 items-center justify-center rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-60"
              style={{ backgroundColor: "#FF2B00" }}
            >
              {loading ? "Criando..." : isRevenue && payMethod !== "nenhuma" ? "Criar e gerar cobrança" : "Criar"}
            </button>
          </div>
        </form>
        )}
      </Modal>
    </>
  );
}
