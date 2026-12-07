/**
 * Nova receita no Financeiro com cobrança automática no Asaas (2026-12-07): Pix ou cartão, escopo fechado (cobrança única,
 * parcelada no cartão) ou serviço recorrente (assinatura mensal). O webhook do Asaas liquida/vence cada lançamento e lança
 * a taxa como despesa. Nenhum serviço pago extra do Asaas (notificações, nota fiscal, antecipação) é ativado.
 */
import { revalidateTag } from "next/cache";
import { prisma, type FinanceEntry } from "@zenite-mkt/db";
import { canTransitionFinanceEntry } from "@/lib/finance";
import { financeEntriesCacheTag } from "@/lib/finance-cache";
import { cardTotalWithFees, createPayment, createSubscription, estimateCardFee, findOrCreateCustomer, installmentNetValue, onlyDigits, pixCopyPaste, subscriptionPayments } from "@/lib/asaas";
import { recordAsaasFee } from "@/lib/assistant/charge-finance";

export type EntryPaymentMethod = "pix" | "credito";
export interface EntryChargeInput {
  method: EntryPaymentMethod;
  billingKind: "escopo_fechado" | "recorrente";
  installments: number;
  interestMode: "assumir" | "repassar";
  payer: { name: string; cpfCnpj: string; email: string | null };
}

export function validPayerDocument(value: string | null | undefined): string | null {
  const digits = onlyDigits(value ?? "");
  return digits.length === 11 || digits.length === 14 ? digits : null;
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const touch = (agencyId: string) => {
  try {
    revalidateTag(financeEntriesCacheTag(agencyId));
  } catch {
    // fora de request do Next
  }
};

/** Gera a cobrança no Asaas para a receita recém-criada e devolve o que mostrar/enviar ao cliente. */
export async function generateEntryCharge(entry: FinanceEntry, input: EntryChargeInput): Promise<{ invoiceUrl: string | null; pixPayload: string | null; amountCents: number }> {
  const method = input.method === "pix" ? "pix" : "cartao";
  const recurring = input.billingKind === "recorrente";
  const installments = method === "cartao" && !recurring ? Math.min(12, Math.max(1, input.installments)) : 1;
  const base = entry.amountCents / 100;
  const total = method === "cartao" && installments > 1 ? await cardTotalWithFees(base, installments, input.interestMode) : base;
  const customer = await findOrCreateCustomer({ name: input.payer.name, cpfCnpj: input.payer.cpfCnpj, email: input.payer.email });
  const due = entry.dueDate.getTime() < Date.now() - 12 * 3600_000 ? new Date() : entry.dueDate;

  let paymentId: string | null = null;
  let installmentId: string | null = null;
  let subscriptionId: string | null = null;
  let invoiceUrl: string | null = null;
  if (recurring) {
    const sub = await createSubscription({ customer, method, value: total, nextDueDate: ymd(due), description: entry.description, externalReference: entry.id });
    subscriptionId = sub.id;
    const first = (await subscriptionPayments(sub.id)).sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""))[0] ?? null;
    paymentId = first?.id ?? null;
    invoiceUrl = first?.invoiceUrl ?? null;
  } else {
    const payment = await createPayment({ customer, method, value: total, installments, dueDate: ymd(due), description: entry.description, externalReference: entry.id });
    paymentId = payment.id;
    installmentId = payment.installment ?? null;
    invoiceUrl = payment.invoiceUrl;
  }

  const amountCents = Math.round(total * 100);
  const status = canTransitionFinanceEntry(entry.status, "PENDENTE") ? "PENDENTE" : entry.status;
  await prisma.financeEntry.update({
    where: { id: entry.id },
    data: {
      billingKind: input.billingKind,
      paymentMethod: input.method,
      installments,
      interestMode: method === "cartao" && installments > 1 ? input.interestMode : null,
      asaasPaymentId: paymentId,
      asaasInstallmentId: installmentId,
      asaasSubscriptionId: subscriptionId,
      invoiceUrl,
      amountCents,
      status,
      ...(status !== entry.status ? { statusHistory: { create: { fromStatus: entry.status, toStatus: status, reason: "Cobrança gerada no Asaas" } } } : {}),
    },
  });
  touch(entry.agencyId);
  const pixPayload = method === "pix" && paymentId ? await pixCopyPaste(paymentId).catch(() => null) : null;
  return { invoiceUrl, pixPayload, amountCents };
}

type WebhookPayment = { id: string; installment?: string | null; subscription?: string | null; value?: number; netValue?: number; dueDate?: string; invoiceUrl?: string; paymentDate?: string | null; clientPaymentDate?: string | null };

/** Lançamento da cobrança; mês novo de assinatura vira um lançamento novo (cópia do original, com a mesma divisão). */
async function entryForPayment(payment: WebhookPayment): Promise<FinanceEntry | null> {
  const direct = await prisma.financeEntry.findFirst({ where: { OR: [{ asaasPaymentId: payment.id }, ...(payment.installment ? [{ asaasInstallmentId: payment.installment }] : [])] } });
  if (direct || !payment.subscription) return direct;
  const template = await prisma.financeEntry.findFirst({ where: { asaasSubscriptionId: payment.subscription }, orderBy: { createdAt: "asc" }, include: { partnerShares: true } });
  if (!template) return null;
  if (!template.asaasPaymentId) return prisma.financeEntry.update({ where: { id: template.id }, data: { asaasPaymentId: payment.id, invoiceUrl: payment.invoiceUrl ?? template.invoiceUrl } });
  const due = payment.dueDate ? new Date(`${payment.dueDate}T12:00:00-03:00`) : new Date();
  return prisma.financeEntry.create({
    data: {
      agencyId: template.agencyId,
      type: "RECEITA",
      status: "PENDENTE",
      description: template.description,
      amountCents: Math.round((payment.value ?? template.amountCents / 100) * 100),
      categoryId: template.categoryId,
      clientId: template.clientId,
      projectId: template.projectId,
      competencyDate: due,
      dueDate: due,
      billingKind: template.billingKind,
      paymentMethod: template.paymentMethod,
      installments: 1,
      asaasPaymentId: payment.id,
      asaasSubscriptionId: payment.subscription,
      invoiceUrl: payment.invoiceUrl ?? null,
      partnerShares: { create: template.partnerShares.map((s) => ({ partnerId: s.partnerId, amountCents: s.amountCents })) },
      statusHistory: { create: { toStatus: "PENDENTE", reason: "Mensalidade gerada pela assinatura no Asaas" } },
    },
  });
}

async function moveTo(entry: FinanceEntry, to: "LIQUIDADO" | "VENCIDO", reason: string, settledDate?: Date) {
  if (!canTransitionFinanceEntry(entry.status, to)) return false;
  await prisma.financeEntry.update({
    where: { id: entry.id },
    data: { status: to, ...(to === "LIQUIDADO" ? { settledDate: settledDate ?? new Date() } : {}), statusHistory: { create: { fromStatus: entry.status, toStatus: to, reason } } },
  });
  touch(entry.agencyId);
  return true;
}

/** Evento do Asaas para cobranças geradas pelo Financeiro. Devolve false se a cobrança não é de um lançamento. */
export async function handleFinanceAsaasEvent(event: string, payment: WebhookPayment): Promise<boolean> {
  const entry = await entryForPayment(payment);
  if (!entry) return false;
  if (event === "PAYMENT_CONFIRMED" || event === "PAYMENT_RECEIVED") {
    const dateStr = payment.clientPaymentDate ?? payment.paymentDate;
    const settled = dateStr ? new Date(`${dateStr}T12:00:00-03:00`) : new Date();
    if (!(await moveTo(entry, "LIQUIDADO", `Pagamento confirmado no Asaas (${event})`, settled))) return true;
    const installments = entry.installments ?? 1;
    let fee: number | null = null;
    if (installments <= 1 && typeof payment.value === "number" && typeof payment.netValue === "number") fee = payment.value - payment.netValue;
    else if (entry.asaasInstallmentId) {
      const net = await installmentNetValue(entry.asaasInstallmentId);
      fee = net !== null ? entry.amountCents / 100 - net : null;
    }
    if (fee === null && entry.paymentMethod === "credito") fee = await estimateCardFee(entry.amountCents / 100, installments);
    if (fee !== null) await recordAsaasFee(entry.agencyId, entry.paymentMethod === "pix" ? "pix" : "cartao", entry.description, fee, settled).catch((e) => console.error("asaas_entry_fee_failed", entry.id, e));
  } else if (event === "PAYMENT_OVERDUE") {
    await moveTo(entry, "VENCIDO", "Cobrança do Asaas venceu sem pagamento");
  }
  return true;
}
