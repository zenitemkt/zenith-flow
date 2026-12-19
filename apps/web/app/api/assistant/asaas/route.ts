import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { loadAssistant } from "@/lib/assistant/agent";
import { notifyPartners } from "@/lib/assistant/notify";
import { sendText } from "@/lib/assistant/whatsapp";
import { advanceLeadLifecycle } from "@/lib/commercial-flow";
import { recordChargeFee, setChargeEntryStatus } from "@/lib/assistant/charge-finance";
import { estimateCardFee, installmentNetValue } from "@/lib/asaas";
import { handleFinanceAsaasEvent, handleSubscriptionDeleted } from "@/lib/finance-asaas";
import { fulfillStartOrder } from "@/lib/start-checkout";

export const dynamic = "force-dynamic";

const brl = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });

/** Compara em tempo constante (hash dos dois lados, então tamanhos diferentes não vazam nada). */
function sameSecret(given: string | null, expected: string) {
  if (!given) return false;
  return timingSafeEqual(createHash("sha256").update(given).digest(), createHash("sha256").update(expected).digest());
}

/** Webhook do Asaas: pagamento confirmado/recebido ou vencido das cobranças geradas pela Milena. */
export async function POST(request: Request) {
  const token = process.env.ASAAS_WEBHOOK_TOKEN;
  if (!token || !sameSecret(request.headers.get("asaas-access-token"), token)) return new Response("forbidden", { status: 403 });
  const body = (await request.json().catch(() => null)) as { event?: string; subscription?: { id?: string }; payment?: { id?: string; installment?: string | null; subscription?: string | null; dueDate?: string; invoiceUrl?: string; value?: number; netValue?: number; paymentDate?: string | null; clientPaymentDate?: string | null } } | null;
  const event = body?.event ?? "";
  const payment = body?.payment;
  if (event === "SUBSCRIPTION_DELETED" && body?.subscription?.id) {
    await handleSubscriptionDeleted(body.subscription.id).catch((e) => console.error("asaas_subscription_deleted_failed", e));
    return NextResponse.json({ ok: true });
  }
  if (!payment?.id) return NextResponse.json({ ok: true });

  const charge = await prisma.assistantCharge.findFirst({
    where: { OR: [{ asaasPaymentId: payment.id }, ...(payment.installment ? [{ asaasInstallmentId: payment.installment }] : [])] },
  });
  if (!charge) {
    // Cobrança gerada pelo Financeiro (Nova receita) ou mês novo de assinatura.
    await handleFinanceAsaasEvent(event, { ...payment, id: payment.id }).catch((e) => console.error("asaas_finance_event_failed", payment.id, e));
    return NextResponse.json({ ok: true });
  }

  const paid = event === "PAYMENT_CONFIRMED" || event === "PAYMENT_RECEIVED";
  const overdue = event === "PAYMENT_OVERDUE";
  // Cobrança da Milena excluída/estornada/alterada no Asaas: o lançamento do Financeiro acompanha.
  if (!paid && !overdue) {
    if (event === "PAYMENT_DELETED" && charge.status !== "paid") await prisma.assistantCharge.update({ where: { id: charge.id }, data: { status: "cancelled" } });
    await handleFinanceAsaasEvent(event, { ...payment, id: payment.id }).catch((e) => console.error("asaas_finance_event_failed", payment.id, e));
    return NextResponse.json({ ok: true });
  }
  if ((!paid && !overdue) || charge.status === "paid" || (overdue && charge.status === "overdue")) return NextResponse.json({ ok: true });

  const conv = await prisma.assistantConversation.findUnique({ where: { id: charge.conversationId } });
  const { config } = await loadAssistant(charge.agencyId);
  const who = `${conv?.profileName ?? "Contato"} (+${conv?.phone ?? "?"})`;
  const label = `${brl(charge.value)} ${charge.method === "pix" ? "no Pix" : `no cartão${charge.installments > 1 ? ` em ${charge.installments}x` : ""}`}`;
  const windowOpen = Boolean(conv?.lastInboundAt && Date.now() - conv.lastInboundAt.getTime() < 24 * 3600_000);

  const say = async (text: string) => {
    if (!conv || !windowOpen) return false;
    const waMessageId = await sendText(conv.phone, text).catch(() => null);
    if (!waMessageId) return false;
    await prisma.assistantMessage.create({ data: { conversationId: conv.id, role: "assistant", content: text, waMessageId } });
    return true;
  };

  if (paid) {
    await prisma.assistantCharge.update({ where: { id: charge.id }, data: { status: "paid", paidAt: new Date() } });
    // Financeiro: receita liquidada (lançamento único, mesmo parcelado) + taxa do Asaas como despesa.
    const dateStr = payment.clientPaymentDate ?? payment.paymentDate;
    const settled = dateStr ? new Date(`${dateStr}T12:00:00-03:00`) : new Date();
    const payer = conv?.profileName ?? `+${conv?.phone ?? "?"}`;
    await setChargeEntryStatus(charge, "LIQUIDADO", `Pagamento confirmado no Asaas (${event})`, settled).catch((e) => console.error("asaas_finance_settle_failed", charge.id, e));
    try {
      let fee: number | null = null;
      if (charge.installments <= 1 && typeof payment.value === "number" && typeof payment.netValue === "number") fee = payment.value - payment.netValue;
      else if (charge.asaasInstallmentId) {
        const net = await installmentNetValue(charge.asaasInstallmentId);
        fee = net !== null ? charge.value - net : null;
      }
      if (fee === null && charge.method === "cartao") fee = await estimateCardFee(charge.value, charge.installments);
      if (fee !== null) await recordChargeFee(charge, fee, settled, payer);
    } catch (e) {
      console.error("asaas_finance_fee_failed", charge.id, e);
    }
    // Checkout do START: cria cliente, converte o lead e manda o convite do portal.
    const fulfilled = await fulfillStartOrder(charge.id, config).catch((e) => {
      console.error("start_order_fulfill_failed", charge.id, e);
      return null;
    });
    if (fulfilled) {
      const told = await say(`Pagamento confirmado! ✅ Boas-vindas à Zenite. Mandei o acesso ao portal do cliente para ${fulfilled.email}. Agora a equipe vai te mandar um formulário com algumas perguntas sobre o seu negócio, e o prazo de ${config.entryProduct.deliveryBusinessDays} dias úteis começa quando você responder.`);
      if (!told) await notifyPartners(config, `${config.name}: a janela de 24 h do WhatsApp de ${fulfilled.clientName} fechou, avisem do pagamento pelo celular.`).catch(() => false);
      return NextResponse.json({ ok: true });
    }
    if (conv?.leadId) {
      await prisma.$transaction(async (tx) => {
        const lead = await tx.lead.findUnique({ where: { id: conv.leadId! } });
        if (lead) await advanceLeadLifecycle(tx, lead, "QUALIFICADO", null, `Pagamento do ${config.entryProduct.name} confirmado no Asaas`);
      }).catch((e) => console.error("asaas_lead_advance_failed", charge.id, e));
    }
    const told = await say(`Pagamento confirmado! ✅ Obrigada pela confiança. A partir de agora começa o prazo de ${config.entryProduct.deliveryBusinessDays} dias úteis, e a equipe já entra em contato por aqui com os próximos passos.`);
    await notifyPartners(config, `💰 ${config.name}: pagamento do ${config.entryProduct.name} confirmado no Asaas. ${who}, ${label}.${told ? "" : " A janela de 24 h do WhatsApp fechou: avisem a pessoa pelo celular."} Convertam o lead em cliente e iniciem a entrega.`).catch(() => false);
  } else {
    await prisma.assistantCharge.update({ where: { id: charge.id }, data: { status: "overdue" } });
    await setChargeEntryStatus(charge, "VENCIDO", "Cobrança do Asaas venceu sem pagamento").catch((e) => console.error("asaas_finance_overdue_failed", charge.id, e));
    const told = await say(`Oi! Vi que a cobrança do ${config.entryProduct.name} venceu sem pagamento. Se ainda fizer sentido pra você, me avisa que eu gero uma nova. 😊`);
    await notifyPartners(config, `${config.name}: a cobrança do ${config.entryProduct.name} de ${who} (${label}) venceu sem pagamento.${told ? " Mandei um lembrete." : " Janela de 24 h fechada, sem lembrete automático."}`).catch(() => false);
  }
  return NextResponse.json({ ok: true });
}
