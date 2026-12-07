/**
 * Cobranças da Milena (Asaas) × Financeiro: receita em Contas a receber desde a geração, liquidada na confirmação,
 * vencida/cancelada conforme o Asaas, e a taxa do Asaas como despesa separada. Cartão parcelado = lançamento único.
 */
import { revalidateTag } from "next/cache";
import { prisma, type AssistantCharge, type FinanceEntryStatus, type FinanceEntryType, type FinanceCategoryNature } from "@zenite-mkt/db";
import { canTransitionFinanceEntry } from "@/lib/finance";
import { financeEntriesCacheTag } from "@/lib/finance-cache";

const REVENUE_CATEGORY = "Vendas pela Milena";
const FEE_CATEGORY = "Taxas Asaas";

async function categoryId(agencyId: string, name: string, type: FinanceEntryType, nature: FinanceCategoryNature) {
  const c = await prisma.financeCategory.upsert({ where: { agencyId_name_type: { agencyId, name, type } }, create: { agencyId, name, type, nature }, update: {} });
  return c.id;
}

const cents = (reais: number) => Math.round(reais * 100);
const touch = (agencyId: string) => {
  try {
    revalidateTag(financeEntriesCacheTag(agencyId));
  } catch {
    // fora de request do Next (testes)
  }
};

/** Receita Pendente para a cobrança recém-criada. */
export async function createChargeEntry(charge: AssistantCharge, input: { leadId: string | null; productName: string; payerName: string }) {
  const opportunity = input.leadId ? await prisma.opportunity.findFirst({ where: { agencyId: charge.agencyId, leadId: input.leadId, status: "OPEN" }, orderBy: { createdAt: "desc" }, select: { id: true } }) : null;
  const how = charge.method === "pix" ? "Pix" : `cartão${charge.installments > 1 ? ` ${charge.installments}x` : ""}`;
  const entry = await prisma.financeEntry.create({
    data: {
      agencyId: charge.agencyId,
      type: "RECEITA",
      status: "PENDENTE",
      description: `${input.productName} - ${input.payerName} (Asaas, ${how})`,
      amountCents: cents(charge.value),
      categoryId: await categoryId(charge.agencyId, REVENUE_CATEGORY, "RECEITA", "RECEITA"),
      opportunityId: opportunity?.id ?? null,
      competencyDate: charge.createdAt,
      dueDate: charge.dueDate,
      // Mesmo id da cobrança: cancelar/liquidar/editar no Financeiro chega ao Asaas, e mudanças no Asaas voltam pra cá.
      asaasPaymentId: charge.asaasPaymentId,
      asaasInstallmentId: charge.asaasInstallmentId,
      paymentMethod: charge.method === "pix" ? "pix" : "credito",
      installments: charge.installments,
      invoiceUrl: charge.invoiceUrl,
      statusHistory: { create: { toStatus: "PENDENTE", reason: "Cobrança gerada pela Milena no Asaas" } },
    },
  });
  await prisma.assistantCharge.update({ where: { id: charge.id }, data: { financeEntryId: entry.id } });
  touch(charge.agencyId);
}

/** Muda o status da receita da cobrança respeitando as transições do Financeiro. */
export async function setChargeEntryStatus(charge: Pick<AssistantCharge, "agencyId" | "financeEntryId">, to: FinanceEntryStatus, reason: string, settledDate?: Date) {
  if (!charge.financeEntryId) return;
  const entry = await prisma.financeEntry.findUnique({ where: { id: charge.financeEntryId }, select: { id: true, status: true } });
  if (!entry || !canTransitionFinanceEntry(entry.status, to)) return;
  await prisma.financeEntry.update({
    where: { id: entry.id },
    data: { status: to, ...(to === "LIQUIDADO" ? { settledDate: settledDate ?? new Date() } : {}), statusHistory: { create: { fromStatus: entry.status, toStatus: to, reason } } },
  });
  touch(charge.agencyId);
}

/** Taxa do Asaas como despesa já paga (descontada no repasse). */
export async function recordAsaasFee(agencyId: string, method: string, label: string, feeReais: number, settledDate: Date) {
  const feeCents = cents(feeReais);
  if (feeCents <= 0) return;
  await prisma.financeEntry.create({
    data: {
      agencyId,
      type: "DESPESA",
      status: "LIQUIDADO",
      description: `Taxa Asaas - ${label} (${method === "pix" ? "Pix" : "cartão"})`,
      amountCents: feeCents,
      categoryId: await categoryId(agencyId, FEE_CATEGORY, "DESPESA", "DESPESA_FINANCEIRA"),
      competencyDate: settledDate,
      dueDate: settledDate,
      settledDate,
      statusHistory: { create: { toStatus: "LIQUIDADO", reason: "Taxa descontada pelo Asaas no recebimento" } },
    },
  });
  touch(agencyId);
}

export async function recordChargeFee(charge: AssistantCharge, feeReais: number, settledDate: Date, payerName: string) {
  await recordAsaasFee(charge.agencyId, charge.method, payerName, feeReais, settledDate);
}
