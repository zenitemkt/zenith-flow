import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { loadAssistant } from "@/lib/assistant/agent";
import { notifyPartners } from "@/lib/assistant/notify";
import { sendText } from "@/lib/assistant/whatsapp";
import { advanceLeadLifecycle } from "@/lib/commercial-flow";

export const dynamic = "force-dynamic";

const brl = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });

/** Webhook do Asaas: pagamento confirmado/recebido ou vencido das cobranças geradas pela Milena. */
export async function POST(request: Request) {
  const token = process.env.ASAAS_WEBHOOK_TOKEN;
  if (!token || request.headers.get("asaas-access-token") !== token) return new Response("forbidden", { status: 403 });
  const body = (await request.json().catch(() => null)) as { event?: string; payment?: { id?: string; installment?: string | null } } | null;
  const event = body?.event ?? "";
  const payment = body?.payment;
  if (!payment?.id) return NextResponse.json({ ok: true });

  const charge = await prisma.assistantCharge.findFirst({
    where: { OR: [{ asaasPaymentId: payment.id }, ...(payment.installment ? [{ asaasInstallmentId: payment.installment }] : [])] },
  });
  if (!charge) return NextResponse.json({ ok: true }); // cobrança feita fora da Milena

  const paid = event === "PAYMENT_CONFIRMED" || event === "PAYMENT_RECEIVED";
  const overdue = event === "PAYMENT_OVERDUE";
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
    const told = await say(`Oi! Vi que a cobrança do ${config.entryProduct.name} venceu sem pagamento. Se ainda fizer sentido pra você, me avisa que eu gero uma nova. 😊`);
    await notifyPartners(config, `${config.name}: a cobrança do ${config.entryProduct.name} de ${who} (${label}) venceu sem pagamento.${told ? " Mandei um lembrete." : " Janela de 24 h fechada, sem lembrete automático."}`).catch(() => false);
  }
  return NextResponse.json({ ok: true });
}
