/**
 * Checkout do plano START (2026-12-08). A Milena manda um link /checkout/{token}; a pessoa preenche responsável, empresa e
 * presença digital e paga no Asaas (Pix em 2 dias ou cartão na fatura do Asaas). A cobrança reaproveita AssistantCharge
 * (mesmo webhook e Financeiro da Milena). No pagamento confirmado: cliente na carteira (Onboarding), lead convertido,
 * oportunidade ganha, receita ligada ao cliente e convite do portal por e-mail. O prazo de entrega só corre depois que o
 * cliente responder o formulário de perguntas que a equipe manda.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { prisma, type AssistantConversation } from "@zenite-mkt/db";
import type { AssistantConfig } from "@/lib/assistant/config";
import { sendText } from "@/lib/assistant/whatsapp";
import { cardTotalWithFees, createPayment, deletePayment, findOrCreateCustomer, pixQrCode } from "@/lib/asaas";
import { createChargeEntry, setChargeEntryStatus } from "@/lib/assistant/charge-finance";
import { notifyPartners } from "@/lib/assistant/notify";
import { readSocialLinks } from "@/lib/clients-server";
import { sendEmail, isEmailConfigured } from "@/lib/email";
import { validPayerDocument } from "@/lib/finance-asaas";

export const CHECKOUT_BASE_URL = process.env.PORTAL_PUBLIC_URL ?? "https://portal.hubzenite.com.br";
const PIX_DAYS = 2;
const INVITE_TTL_MS = 7 * 24 * 3600_000;

export const checkoutUrl = (token: string) => `${CHECKOUT_BASE_URL}/checkout/${token}`;

export interface StartCheckoutForm {
  name: string;
  email: string;
  phone: string;
  cpf: string;
  company: string;
  cnpj: string | null;
  segment: string;
  city: string;
  instagram: string | null;
  site: string | null;
  channel: "meta" | "google" | "indicar";
  method: "pix" | "cartao";
  installments: number;
}

export interface StartPrefill {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  company?: string | null;
}

const GENERIC_NAME = /^(contato do whatsapp|contato da prospecção|contato)$/i;

/** Link de checkout da conversa (reaproveita o que ainda está aberto com o mesmo preço). */
export async function createStartOrder(conv: AssistantConversation, config: AssistantConfig, discount: boolean): Promise<string> {
  const p = config.entryProduct;
  const priceCardCents = Math.round(p.priceCard * 100);
  const pricePixCents = Math.round((discount ? p.pricePix : p.priceCard) * 100);
  const open = await prisma.startOrder.findFirst({ where: { conversationId: conv.id, status: { in: ["open", "awaiting_payment"] }, pricePixCents, priceCardCents }, orderBy: { createdAt: "desc" } });
  if (open) return checkoutUrl(open.token);
  const lead = conv.leadId ? await prisma.lead.findUnique({ where: { id: conv.leadId }, select: { name: true, email: true, company: true } }) : null;
  const name = lead?.name && !GENERIC_NAME.test(lead.name) ? lead.name : conv.profileName;
  const prefill: StartPrefill = { name: name ?? null, phone: conv.phone.replace(/^55/, ""), email: lead?.email ?? null, company: lead?.company ?? null };
  const order = await prisma.startOrder.create({
    data: { token: randomBytes(9).toString("base64url"), agencyId: conv.agencyId, conversationId: conv.id, leadId: conv.leadId, priceCardCents, pricePixCents, maxInstallments: p.maxInstallments, prefill: prefill as never },
  });
  return checkoutUrl(order.token);
}

const str = (v: unknown, max = 160) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export function parseCheckoutForm(raw: unknown, maxInstallments: number): { form: StartCheckoutForm } | { error: string } {
  const b = (raw ?? {}) as Record<string, unknown>;
  const name = str(b.name);
  const email = str(b.email).toLowerCase();
  const phone = str(b.phone).replace(/\D/g, "");
  const cpf = validPayerDocument(str(b.cpf));
  const cnpjRaw = str(b.cnpj);
  const cnpj = cnpjRaw ? validPayerDocument(cnpjRaw) : null;
  const company = str(b.company);
  const segment = str(b.segment);
  const city = str(b.city);
  const channel = b.channel === "meta" || b.channel === "google" ? b.channel : "indicar";
  const method = b.method === "cartao" ? "cartao" : "pix";
  const installments = method === "cartao" ? Math.min(maxInstallments, Math.max(1, Math.round(Number(b.installments) || 1))) : 1;
  if (name.split(" ").filter(Boolean).length < 2) return { error: "Informe seu nome completo." };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Informe um e-mail válido." };
  if (phone.length < 10) return { error: "Informe um WhatsApp com DDD." };
  if (!cpf || cpf.length !== 11) return { error: "Informe um CPF válido." };
  if (cnpjRaw && (!cnpj || cnpj.length !== 14)) return { error: "CNPJ inválido (ou deixe em branco)." };
  if (!company) return { error: "Informe o nome da empresa." };
  if (!segment) return { error: "Conte o segmento do negócio." };
  if (!city) return { error: "Informe a cidade." };
  if (b.acceptedTerms !== true) return { error: "Para continuar, aceite os termos do START." };
  return { form: { name, email, phone, cpf, company, cnpj, segment, city, instagram: str(b.instagram) || null, site: str(b.site) || null, channel, method, installments } };
}

export interface CheckoutCharge {
  method: "pix" | "cartao";
  amountCents: number;
  installments: number;
  invoiceUrl: string | null;
  pixImage: string | null;
  pixPayload: string | null;
  dueDate: string;
}

async function chargeView(charge: { method: string; value: number; installments: number; invoiceUrl: string | null; asaasPaymentId: string; dueDate: Date }): Promise<CheckoutCharge> {
  const qr = charge.method === "pix" ? await pixQrCode(charge.asaasPaymentId).catch(() => null) : null;
  return {
    method: charge.method === "pix" ? "pix" : "cartao",
    amountCents: Math.round(charge.value * 100),
    installments: charge.installments,
    invoiceUrl: charge.invoiceUrl,
    pixImage: qr?.encodedImage ?? null,
    pixPayload: qr?.payload ?? null,
    dueDate: charge.dueDate.toISOString(),
  };
}

/** Pedido enviado: gera (ou reaproveita) a cobrança no Asaas. */
export async function submitStartOrder(token: string, form: StartCheckoutForm, productName: string): Promise<CheckoutCharge> {
  const order = await prisma.startOrder.findUnique({ where: { token } });
  if (!order || order.status === "cancelled") throw new Error("Link de pagamento inválido.");
  if (order.status === "paid") throw new Error("Este pedido já foi pago.");

  const previous = order.assistantChargeId ? await prisma.assistantCharge.findUnique({ where: { id: order.assistantChargeId } }) : null;
  if (previous && previous.status === "pending" && previous.method === form.method && previous.installments === form.installments && previous.dueDate > new Date()) {
    await prisma.startOrder.update({ where: { id: order.id }, data: { form: form as never } });
    return chargeView(previous);
  }
  if (previous && (previous.status === "pending" || previous.status === "overdue")) {
    await deletePayment(previous.asaasPaymentId).catch((e) => console.error("start_delete_previous_failed", previous.id, e));
    await prisma.assistantCharge.update({ where: { id: previous.id }, data: { status: "cancelled" } });
    await setChargeEntryStatus(previous, "CANCELADO", "Pedido do START refeito no checkout").catch(() => null);
  }

  const base = (form.method === "pix" ? order.pricePixCents : order.priceCardCents) / 100;
  const value = form.method === "cartao" ? await cardTotalWithFees(base, form.installments) : base;
  const customer = await findOrCreateCustomer({ name: form.cnpj ? form.company : form.name, cpfCnpj: form.cnpj ?? form.cpf, email: form.email, mobilePhone: form.phone });
  const due = new Date(Date.now() + PIX_DAYS * 24 * 3600_000);
  const payment = await createPayment({ customer, method: form.method, value, installments: form.installments, dueDate: due.toISOString().slice(0, 10), description: `${productName} - Zenite`, externalReference: order.conversationId });
  const charge = await prisma.assistantCharge.create({
    data: { agencyId: order.agencyId, conversationId: order.conversationId, asaasPaymentId: payment.id, asaasInstallmentId: payment.installment ?? null, method: form.method, value, installments: form.installments, invoiceUrl: payment.invoiceUrl, dueDate: due },
  });
  await createChargeEntry(charge, { leadId: order.leadId, productName, payerName: form.company }).catch((e) => console.error("start_finance_entry_failed", charge.id, e));
  await prisma.startOrder.update({ where: { id: order.id }, data: { form: form as never, status: "awaiting_payment", method: form.method, installments: form.installments, assistantChargeId: charge.id, submittedAt: new Date() } });
  return chargeView(charge);
}

/** Estado do pedido para a página (pagamento confirmado aparece sozinho). */
export async function startOrderState(token: string) {
  const order = await prisma.startOrder.findUnique({ where: { token } });
  if (!order) return null;
  const charge = order.assistantChargeId ? await prisma.assistantCharge.findUnique({ where: { id: order.assistantChargeId } }) : null;
  return { order, charge };
}

export { chargeView as startChargeView };

async function sendPortalInviteEmail(to: string, name: string, inviteUrl: string) {
  if (!isEmailConfigured()) return;
  const html = `<div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; color: #101828;">
    <p>Olá, ${name.split(" ")[0]}!</p>
    <p>Pagamento confirmado e boas-vindas à Zenite. Este é o seu acesso ao portal do cliente, onde você acompanha entregas, aprovações e o financeiro.</p>
    <p><a href="${inviteUrl}" style="display:inline-block; padding: 10px 20px; background:#F84C12; color:#fff; text-decoration:none; border-radius:8px; font-weight:600;">Criar meu acesso</a></p>
    <p style="color:#667085; font-size: 13px;">O convite vale por 7 dias. Se não quiser usar o portal, é só ignorar este e-mail.</p>
  </div>`;
  await sendEmail({ to, subject: "Seu acesso ao portal da Zenite", html });
}

/**
 * Pagamento confirmado de um pedido do START: cria o cliente e tudo em volta. Idempotente (só roda uma vez por pedido).
 * Devolve o nome do cliente criado, ou null se a cobrança não é de um pedido do checkout.
 */
export async function fulfillStartOrder(chargeId: string, config: AssistantConfig): Promise<{ clientName: string; email: string } | null> {
  const order = await prisma.startOrder.findUnique({ where: { assistantChargeId: chargeId } });
  if (!order || !order.form) return null;
  const claimed = await prisma.startOrder.updateMany({ where: { id: order.id, status: { not: "paid" } }, data: { status: "paid", paidAt: new Date() } });
  if (claimed.count === 0) return null;
  const form = order.form as unknown as StartCheckoutForm;
  const charge = await prisma.assistantCharge.findUnique({ where: { id: chargeId } });
  const channelLabel = form.channel === "meta" ? "Meta Ads" : form.channel === "google" ? "Google Ads" : "a equipe indica o canal";

  const client = await prisma.$transaction(async (tx) => {
    const created = await tx.client.create({
      data: {
        agencyId: order.agencyId,
        name: form.company,
        document: form.cnpj ?? form.cpf,
        email: form.email,
        phone: `+55${form.phone}`,
        whatsapp: `+55${form.phone}`,
        status: "ONBOARDING",
        socialLinks: readSocialLinks({ instagram: form.instagram ?? undefined, site: form.site ?? undefined }) as never,
      },
    });
    await tx.clientStatusHistory.create({ data: { clientId: created.id, toStatus: "ONBOARDING", reason: `Compra do ${config.entryProduct.name} pelo checkout` } });
    await tx.clientContact.create({ data: { clientId: created.id, name: form.name, email: form.email, phone: `+55${form.phone}`, role: "Responsável", isPrimary: true } });
    const workspace = await tx.workspace.create({ data: { agencyId: order.agencyId, name: created.name, kind: "CLIENT" } });
    await tx.client.update({ where: { id: created.id }, data: { workspaceId: workspace.id } });
    const template = await tx.onboardingTemplate.findFirst({ where: { agencyId: order.agencyId }, include: { items: { orderBy: { order: "asc" } } } });
    await tx.onboardingRun.create({
      data: {
        clientId: created.id,
        templateId: template?.id,
        items: { create: (template?.items ?? []).map((item) => ({ title: item.title, description: item.description, order: item.order, status: item.order === 0 ? "PENDENTE" : "BLOQUEADO" })) },
      },
    });

    if (order.leadId) {
      const lead = await tx.lead.findUnique({ where: { id: order.leadId } });
      if (lead && lead.status !== "CONVERTIDO") {
        await tx.lead.update({
          where: { id: lead.id },
          data: { status: "CONVERTIDO", convertedClientId: created.id, email: lead.email ?? undefined, company: lead.company || form.company },
        });
        await tx.leadStatusHistory.create({ data: { leadId: lead.id, fromStatus: lead.status, toStatus: "CONVERTIDO", reason: `Pagou o ${config.entryProduct.name} pelo checkout` } });
      }
      const opportunity = await tx.opportunity.findFirst({ where: { agencyId: order.agencyId, leadId: order.leadId, status: "OPEN" }, orderBy: { createdAt: "desc" } });
      if (opportunity) {
        await tx.opportunity.update({ where: { id: opportunity.id }, data: { status: "WON", clientId: created.id, valueCents: Math.round((charge?.value ?? 0) * 100) || opportunity.valueCents, lostReason: null } });
        await tx.opportunityStatusHistory.create({ data: { opportunityId: opportunity.id, toStatus: "WON", reason: "Pagamento do checkout confirmado" } });
      }
    }
    if (charge?.financeEntryId) await tx.financeEntry.update({ where: { id: charge.financeEntryId }, data: { clientId: created.id } });
    await tx.startOrder.update({ where: { id: order.id }, data: { clientId: created.id } });
    await tx.auditLog.create({ data: { agencyId: order.agencyId, actorUserId: null, actorType: "system", action: "client.created_from_checkout", resourceType: "client", resourceId: created.id, metadata: { startOrderId: order.id } } });
    return { ...created, workspaceId: workspace.id };
  });

  // Convite do portal (CLIENT_ADMIN): o cliente cria a senha pelo link do e-mail; se não quiser, a equipe apaga o acesso.
  try {
    const inviteToken = randomUUID();
    await prisma.membership.create({
      data: { email: form.email, agencyId: order.agencyId, workspaceId: client.workspaceId, role: "CLIENT_ADMIN", status: "INVITED", inviteToken, inviteExpiresAt: new Date(Date.now() + INVITE_TTL_MS) },
    });
    await sendPortalInviteEmail(form.email, form.name, `${CHECKOUT_BASE_URL}/convite/${inviteToken}`);
  } catch (e) {
    console.error("start_portal_invite_failed", order.id, e);
  }

  await notifyPartners(
    config,
    `🎉 ${config.name}: venda do ${config.entryProduct.name}! ${form.company} (${form.name}, +55${form.phone}) pagou ${charge ? (charge.method === "pix" ? "no Pix" : `no cartão em ${charge.installments}x`) : ""}. Cliente criado na carteira (Onboarding) e convite do portal enviado para ${form.email}. Segmento: ${form.segment}, ${form.city}. Canal: ${channelLabel}. Próximo passo: enviar o formulário de perguntas personalizado (o prazo de entrega só começa quando ele responder).`,
  ).catch(() => false);
  return { clientName: form.company, email: form.email };
}

const CHECKOUT_REMINDER_MS = 3 * 3_600_000;

/** Próximo lembrete de checkout aberto (pro cron-wake). */
export async function nextCheckoutReminderAt(now = new Date()): Promise<Date | null> {
  const o = await prisma.startOrder.findFirst({
    where: { status: { in: ["open", "awaiting_payment"] }, reminderSentAt: null, createdAt: { gt: new Date(now.getTime() - 20 * 3_600_000) } },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  return o ? new Date(o.createdAt.getTime() + CHECKOUT_REMINDER_MS) : null;
}

/** Um lembrete por pedido, 3 h depois do link, só com a janela de 24 h do WhatsApp aberta. */
export async function processCheckoutReminders(now = new Date()): Promise<number> {
  const orders = await prisma.startOrder.findMany({
    where: { status: { in: ["open", "awaiting_payment"] }, reminderSentAt: null, createdAt: { lte: new Date(now.getTime() - CHECKOUT_REMINDER_MS), gt: new Date(now.getTime() - 20 * 3_600_000) } },
    take: 10,
  });
  let sent = 0;
  for (const o of orders) {
    const claimed = await prisma.startOrder.updateMany({ where: { id: o.id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (!claimed.count || !o.conversationId) continue;
    const conv = await prisma.assistantConversation.findUnique({ where: { id: o.conversationId } });
    if (!conv?.lastInboundAt || now.getTime() - conv.lastInboundAt.getTime() > 23 * 3_600_000) continue;
    const text = o.status === "awaiting_payment"
      ? "Oi! Vi que o pagamento ainda não caiu. Se precisar de ajuda com o Pix ou o cartão, me avisa por aqui. 😊"
      : `Oi! Ficou alguma dúvida pra finalizar? O link continua valendo: ${checkoutUrl(o.token)}`;
    const waMessageId = await sendText(conv.phone, text).catch(() => null);
    if (!waMessageId) continue;
    await prisma.assistantMessage.create({ data: { conversationId: conv.id, role: "assistant", content: text, waMessageId } });
    sent++;
  }
  return sent;
}
