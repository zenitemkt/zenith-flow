/**
 * Nova receita no Financeiro com cobrança automática no Asaas (2026-12-07): Pix ou cartão, escopo fechado (cobrança única,
 * parcelada no cartão) ou serviço recorrente (assinatura mensal). O webhook do Asaas liquida/vence cada lançamento e lança
 * a taxa como despesa. Nenhum serviço pago extra do Asaas (notificações, nota fiscal, antecipação) é ativado.
 */
import { revalidateTag } from "next/cache";
import { prisma, type FinanceEntry } from "@zenite-mkt/db";
import { canTransitionFinanceEntry } from "@/lib/finance";
import { financeEntriesCacheTag } from "@/lib/finance-cache";
import { splitProportionally } from "@/lib/finance-shares";
import { deleteInstallment, deletePayment, deleteSubscription, receiveInCash, updatePayment } from "@/lib/asaas";
import { cardTotalWithFees, updatePaymentValue, createPayment, createSubscription, estimateCardFee, findOrCreateCustomer, installmentNetValue, onlyDigits, pixCopyPaste, subscriptionPayments } from "@/lib/asaas";
import { recordAsaasFee } from "@/lib/assistant/charge-finance";
import { loadAssistant } from "@/lib/assistant/agent";
import { notifyPartners } from "@/lib/assistant/notify";
import { sendUrlTemplate } from "@/lib/assistant/whatsapp";
import { phoneVariants } from "@/lib/assistant/form-outreach";
import { raiseSystemAlert } from "@/lib/system-alerts";

/** Modelo do WhatsApp (categoria Utilidade) que a Milena usa para cobrar mensalidade em aberto. */
export const FINANCE_DUNNING_TEMPLATE = "cobranca_mensal";

export type EntryPaymentMethod = "pix" | "credito";
export interface EntryChargeInput {
  method: EntryPaymentMethod;
  billingKind: "escopo_fechado" | "recorrente";
  installments: number;
  interestMode: "assumir" | "repassar";
  payer: { name: string; cpfCnpj: string; email: string | null };
  /** Recorrente no Pix: meses de contrato e prazo (dia do mês + HH:MM) para a Milena cobrar. */
  contractMonths?: number | null;
  /** Recorrente: taxa de implementação (centavos) somada só à 1ª mensalidade. O lançamento já vem com ela somada. */
  setupFeeCents?: number;
  dunningDay?: number | null;
  dunningTime?: string | null;
}

/** Momento da cobrança da Milena no mês do vencimento: dia `day` (limitado ao fim do mês) às `time`, horário de Brasília. */
export function computeDunningAt(dueDate: Date, day: number | null | undefined, time: string | null | undefined): Date | null {
  if (!day || !time || !/^\d{2}:\d{2}$/.test(time)) return null;
  const brt = new Date(dueDate.getTime() - 3 * 3600_000);
  const y = brt.getUTCFullYear();
  const m = brt.getUTCMonth();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const d = Math.min(Math.max(1, day), last);
  const at = new Date(`${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}T${time}:00-03:00`);
  return at;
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
  const setupFee = recurring ? (input.setupFeeCents ?? 0) / 100 : 0;
  const base = entry.amountCents / 100 - setupFee;
  const total = method === "cartao" && installments > 1 ? await cardTotalWithFees(base, installments, input.interestMode) : base;
  const customer = await findOrCreateCustomer({ name: input.payer.name, cpfCnpj: input.payer.cpfCnpj, email: input.payer.email });
  const due = entry.dueDate.getTime() < Date.now() - 12 * 3600_000 ? new Date() : entry.dueDate;

  let paymentId: string | null = null;
  let installmentId: string | null = null;
  let subscriptionId: string | null = null;
  let invoiceUrl: string | null = null;
  if (recurring) {
    const sub = await createSubscription({ customer, method, value: total, nextDueDate: ymd(due), description: entry.description, externalReference: entry.id, maxPayments: input.contractMonths ?? null });
    subscriptionId = sub.id;
    const first = (await subscriptionPayments(sub.id)).sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""))[0] ?? null;
    paymentId = first?.id ?? null;
    invoiceUrl = first?.invoiceUrl ?? null;
    // Taxa de implementação: só a 1ª cobrança da assinatura fica maior; as próximas seguem a mensalidade.
    if (paymentId && setupFee > 0) await updatePaymentValue(paymentId, Math.round((total + setupFee) * 100) / 100);
  } else {
    const payment = await createPayment({ customer, method, value: total, installments, dueDate: ymd(due), description: entry.description, externalReference: entry.id });
    paymentId = payment.id;
    installmentId = payment.installment ?? null;
    invoiceUrl = payment.invoiceUrl;
  }

  const amountCents = Math.round((total + setupFee) * 100);
  const status = canTransitionFinanceEntry(entry.status, "PENDENTE") ? "PENDENTE" : entry.status;
  await prisma.financeEntry.update({
    where: { id: entry.id },
    data: {
      billingKind: entry.billingKind ?? input.billingKind,
      paymentMethod: input.method,
      installments,
      interestMode: method === "cartao" && installments > 1 ? input.interestMode : null,
      asaasPaymentId: paymentId,
      asaasInstallmentId: installmentId,
      asaasSubscriptionId: subscriptionId,
      invoiceUrl,
      amountCents,
      status,
      ...(recurring && method === "pix"
        ? { contractMonths: input.contractMonths ?? null, dunningDay: input.dunningDay ?? null, dunningTime: input.dunningTime ?? null, dunningAt: computeDunningAt(due, input.dunningDay, input.dunningTime) }
        : {}),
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
      contractMonths: template.contractMonths,
      dunningDay: template.dunningDay,
      dunningTime: template.dunningTime,
      dunningAt: computeDunningAt(due, template.dunningDay, template.dunningTime),
      // Mesma divisão do original, na proporção (o 1º mês pode ter taxa de implementação somada).
      partnerShares: { create: splitProportionally(Math.round((payment.value ?? template.amountCents / 100) * 100), template.partnerShares.map((s) => ({ partnerId: s.partnerId, amountCents: s.amountCents }))) },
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
  } else if (event === "PAYMENT_DELETED") {
    await cancelFromAsaas(entry, "Cobrança excluída no Asaas");
  } else if (event === "PAYMENT_REFUNDED" || event === "PAYMENT_CHARGEBACK_REQUESTED") {
    await reverseFromAsaas(entry, event === "PAYMENT_REFUNDED" ? "Pagamento estornado no Asaas" : "Chargeback (contestação) do cartão no Asaas");
  } else if (event === "PAYMENT_UPDATED") {
    await updateFromAsaas(entry, payment);
  }
  return true;
}

async function cancelFromAsaas(entry: FinanceEntry, reason: string) {
  if (!canTransitionFinanceEntry(entry.status, "CANCELADO")) return;
  await prisma.financeEntry.update({ where: { id: entry.id }, data: { status: "CANCELADO", statusHistory: { create: { fromStatus: entry.status, toStatus: "CANCELADO", reason } } } });
  touch(entry.agencyId);
}

/** Dinheiro devolvido ao cliente no Asaas: contra-lançamento (estorno), igual ao botão Estornar. */
async function reverseFromAsaas(entry: FinanceEntry, reason: string) {
  if (entry.status !== "LIQUIDADO") return;
  if (await prisma.financeEntry.findUnique({ where: { reversalOfId: entry.id }, select: { id: true } })) return;
  const shares = await prisma.financeEntryShare.findMany({ where: { financeEntryId: entry.id }, select: { partnerId: true, amountCents: true } });
  const now = new Date();
  await prisma.financeEntry.create({
    data: {
      agencyId: entry.agencyId,
      type: entry.type,
      status: "LIQUIDADO",
      description: `Estorno: ${entry.description}`,
      amountCents: -entry.amountCents,
      categoryId: entry.categoryId,
      clientId: entry.clientId,
      projectId: entry.projectId,
      competencyDate: now,
      dueDate: now,
      settledDate: now,
      reversalOfId: entry.id,
      partnerShares: { create: shares.map((x) => ({ partnerId: x.partnerId, amountCents: -x.amountCents })) },
      statusHistory: { create: { toStatus: "LIQUIDADO", reason } },
    },
  });
  touch(entry.agencyId);
}

/** Valor ou vencimento mudado no painel do Asaas: o lançamento acompanha (só enquanto não pago). */
async function updateFromAsaas(entry: FinanceEntry, payment: WebhookPayment) {
  if (entry.status !== "PENDENTE" && entry.status !== "VENCIDO") return;
  if ((entry.installments ?? 1) > 1) return; // parcelado: o valor de cada parcela não é o do lançamento
  const amountCents = typeof payment.value === "number" ? Math.round(payment.value * 100) : entry.amountCents;
  const dueDate = payment.dueDate ? new Date(`${payment.dueDate}T12:00:00-03:00`) : entry.dueDate;
  if (amountCents === entry.amountCents && dueDate.getTime() === entry.dueDate.getTime() && (!payment.invoiceUrl || payment.invoiceUrl === entry.invoiceUrl)) return;
  const shares = amountCents !== entry.amountCents ? await prisma.financeEntryShare.findMany({ where: { financeEntryId: entry.id }, select: { partnerId: true, amountCents: true } }) : [];
  await prisma.$transaction(async (tx) => {
    await tx.financeEntry.update({
      where: { id: entry.id },
      data: { amountCents, dueDate, invoiceUrl: payment.invoiceUrl ?? entry.invoiceUrl, dunningAt: entry.dunningSentAt ? entry.dunningAt : computeDunningAt(dueDate, entry.dunningDay, entry.dunningTime) },
    });
    if (shares.length) {
      await tx.financeEntryShare.deleteMany({ where: { financeEntryId: entry.id } });
      await tx.financeEntryShare.createMany({ data: splitProportionally(amountCents, shares).map((x) => ({ financeEntryId: entry.id, ...x })) });
    }
  });
  touch(entry.agencyId);
}

/** Assinatura excluída no Asaas: mensalidades ainda em aberto deixam de valer. */
export async function handleSubscriptionDeleted(subscriptionId: string) {
  const open = await prisma.financeEntry.findMany({ where: { asaasSubscriptionId: subscriptionId, status: { in: ["PENDENTE", "VENCIDO", "PREVISTO"] } } });
  for (const entry of open) await cancelFromAsaas(entry, "Assinatura cancelada no Asaas");
}

/**
 * Antes de mudar o status de um lançamento com cobrança no Asaas, leva a mudança pro Asaas. Se o Asaas recusar, lança
 * erro e o status não muda (Financeiro e Asaas nunca ficam diferentes).
 * - Cancelado: exclui a cobrança (o parcelamento inteiro, se for parcelado); `endSubscription` também encerra a assinatura.
 * - Liquidado à mão: registra no Asaas como recebido por fora (sem taxa), e a Milena não cobra mais.
 */
export async function syncAsaasStatus(entry: FinanceEntry, to: string, opts: { endSubscription?: boolean; settledDate?: Date | null } = {}) {
  if (!entry.asaasPaymentId && !entry.asaasSubscriptionId) return;
  if (to === "CANCELADO") {
    if (entry.asaasInstallmentId) await deleteInstallment(entry.asaasInstallmentId);
    else if (entry.asaasPaymentId) await deletePayment(entry.asaasPaymentId);
    if (opts.endSubscription && entry.asaasSubscriptionId) await deleteSubscription(entry.asaasSubscriptionId);
  } else if (to === "LIQUIDADO" && entry.asaasPaymentId && (entry.installments ?? 1) <= 1) {
    await receiveInCash(entry.asaasPaymentId, ymd(opts.settledDate ?? new Date()), entry.amountCents / 100);
  }
}

/** Antes de editar valor/vencimento de um lançamento com cobrança no Asaas, atualiza a cobrança. */
export async function syncAsaasEdit(entry: FinanceEntry, next: { amountCents: number; dueDate: Date }) {
  if (!entry.asaasPaymentId) return;
  const valueChanged = next.amountCents !== entry.amountCents;
  const dueChanged = ymd(next.dueDate) !== ymd(entry.dueDate);
  if (!valueChanged && !dueChanged) return;
  if ((entry.installments ?? 1) > 1 && valueChanged) throw new Error("Cobrança parcelada no cartão não muda de valor: cancele e crie uma receita nova.");
  await updatePayment(entry.asaasPaymentId, { ...(valueChanged ? { value: next.amountCents / 100 } : {}), ...(dueChanged ? { dueDate: ymd(next.dueDate) } : {}) });
}

const brlCents = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Próxima cobrança da Milena pendente (para o cron-wake acordar na hora certa). */
export async function nextFinanceDunningAt(): Promise<Date | null> {
  const r = await prisma.financeEntry.aggregate({ where: { dunningAt: { not: null }, dunningSentAt: null, status: { in: ["PENDENTE", "VENCIDO"] } }, _min: { dunningAt: true } });
  return r._min.dunningAt ?? null;
}

/**
 * Mensalidade recorrente no Pix sem pagamento até o prazo cadastrado: a Milena manda o modelo `cobranca_mensal`
 * (link da fatura do mês) no WhatsApp do cliente e avisa os sócios. Uma vez por mês por lançamento.
 */
export async function processFinanceDunning(now = new Date()): Promise<number> {
  const due = await prisma.financeEntry.findMany({
    where: { dunningAt: { lte: now }, dunningSentAt: null, status: { in: ["PENDENTE", "VENCIDO"] } },
    include: { client: { select: { name: true, phone: true } } },
    take: 20,
  });
  let sent = 0;
  for (const entry of due) {
    const claimed = await prisma.financeEntry.updateMany({ where: { id: entry.id, dunningSentAt: null }, data: { dunningSentAt: now } });
    if (claimed.count === 0) continue;
    const { config } = await loadAssistant(entry.agencyId);
    const clientName = entry.client?.name ?? "cliente";
    const digits = (entry.client?.phone ?? "").replace(/\D/g, "");
    const phone = digits ? (digits.length <= 11 ? `55${digits}` : digits) : null;
    const suffix = entry.invoiceUrl?.match(/\/i\/([^/?#]+)/)?.[1] ?? null;
    const dueLabel = entry.dueDate.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
    try {
      if (!phone) throw new Error("cliente sem WhatsApp cadastrado");
      if (!suffix) throw new Error("cobrança sem link de fatura do Asaas");
      const firstName = clientName.split(" ")[0] ?? clientName;
      const waMessageId = await sendUrlTemplate(phone, FINANCE_DUNNING_TEMPLATE, [firstName, entry.description, brlCents(entry.amountCents), dueLabel], suffix);
      // Registra na caixa de Conversas (conversa nova de cliente fica com a equipe, não com a Milena vendendo).
      const conv =
        (await prisma.assistantConversation.findFirst({ where: { agencyId: entry.agencyId, phone: { in: phoneVariants(phone) } } })) ??
        (await prisma.assistantConversation.create({ data: { agencyId: entry.agencyId, phone, profileName: clientName, mode: "human" } }));
      await prisma.assistantMessage.create({ data: { conversationId: conv.id, role: "assistant", content: `[cobrança mensal] ${entry.description}: ${brlCents(entry.amountCents)}, vencimento ${dueLabel}. ${entry.invoiceUrl}`, waMessageId } });
      await notifyPartners(config, `${config.name}: mensalidade de ${clientName} (${entry.description}, ${brlCents(entry.amountCents)}, venc. ${dueLabel}) não foi paga até o prazo. Cobrança enviada no WhatsApp.`).catch(() => false);
      sent++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("finance_dunning_failed", entry.id, message);
      await raiseSystemAlert({
        agencyId: entry.agencyId,
        key: `finance:dunning:${entry.id}`,
        category: "AUTOMATION",
        severity: "WARNING",
        title: `Cobrança mensal não enviada: ${clientName}`,
        detail: `${entry.description} (${brlCents(entry.amountCents)}, venc. ${dueLabel}) passou do prazo sem pagamento, mas a Milena não conseguiu cobrar: ${message}. Cobrem manualmente.`,
        href: "/financeiro/receber",
      }).catch(() => null);
    }
  }
  return sent;
}
