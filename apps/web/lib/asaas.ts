/** Cliente mínimo da API do Asaas (cobranças da Milena). Chave em ASAAS_API_KEY. */
const BASE = process.env.ASAAS_API_URL ?? "https://api.asaas.com/v3";

export function isAsaasConfigured() {
  return Boolean(process.env.ASAAS_API_KEY);
}

async function asaas<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    method: init?.method ?? "GET",
    headers: { access_token: process.env.ASAAS_API_KEY ?? "", "content-type": "application/json", "user-agent": "ZeniteFlow" },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await response.json().catch(() => ({}))) as T & { errors?: { description?: string }[] };
  if (!response.ok) throw new Error(`Asaas ${response.status}: ${data?.errors?.[0]?.description ?? "erro desconhecido"}`);
  return data;
}

export async function findOrCreateCustomer(input: { name: string; cpfCnpj: string; email?: string | null; mobilePhone?: string | null }): Promise<string> {
  const found = await asaas<{ data: { id: string }[] }>(`/customers?cpfCnpj=${input.cpfCnpj}`);
  if (found.data[0]) return found.data[0].id;
  const created = await asaas<{ id: string }>("/customers", {
    method: "POST",
    body: { name: input.name, cpfCnpj: input.cpfCnpj, email: input.email || undefined, mobilePhone: input.mobilePhone || undefined, notificationDisabled: true },
  });
  return created.id;
}

export interface AsaasPayment {
  id: string;
  status: string;
  invoiceUrl: string;
  dueDate?: string;
  installment?: string | null;
  externalReference?: string | null;
}

export async function createPayment(input: { customer: string; method: "pix" | "cartao"; value: number; installments: number; dueDate: string; description: string; externalReference: string }): Promise<AsaasPayment> {
  const base = { customer: input.customer, dueDate: input.dueDate, description: input.description, externalReference: input.externalReference };
  if (input.method === "pix") return asaas<AsaasPayment>("/payments", { method: "POST", body: { ...base, billingType: "PIX", value: input.value } });
  if (input.installments > 1) {
    return asaas<AsaasPayment>("/payments", { method: "POST", body: { ...base, billingType: "CREDIT_CARD", installmentCount: input.installments, totalValue: input.value } });
  }
  return asaas<AsaasPayment>("/payments", { method: "POST", body: { ...base, billingType: "CREDIT_CARD", value: input.value } });
}

/** Código Pix copia e cola da cobrança. */
export async function pixCopyPaste(paymentId: string): Promise<string> {
  const qr = await asaas<{ payload: string }>(`/payments/${paymentId}/pixQrCode`);
  return qr.payload;
}

export function onlyDigits(value: unknown): string {
  return typeof value === "string" ? value.replace(/\D/g, "") : "";
}

/** Venda a partir deste valor: parcelamento sem juros (a Zenite absorve a taxa). Abaixo dele, a taxa do parcelamento vai para o cliente. */
export const NO_INTEREST_MIN_VALUE = 1500;

/**
 * Valor total do cartão parcelado. Abaixo de NO_INTEREST_MIN_VALUE e em mais de 1x, soma a taxa do Asaas da faixa de parcelas
 * (lida da própria conta) para a Zenite receber o valor cheio. Não usa nenhum serviço pago extra do Asaas.
 */
export async function cardTotalWithFees(value: number, installments: number, mode: "auto" | "assumir" | "repassar" = "auto"): Promise<number> {
  if (installments <= 1 || mode === "assumir" || (mode === "auto" && value >= NO_INTEREST_MIN_VALUE)) return value;
  const fees = await asaas<{ payment?: { creditCard?: { operationValue?: number; upToSixInstallmentsPercentage?: number; upToTwelveInstallmentsPercentage?: number } } }>("/myAccount/fees");
  const card = fees.payment?.creditCard ?? {};
  const pct = (installments <= 6 ? card.upToSixInstallmentsPercentage : card.upToTwelveInstallmentsPercentage) ?? (installments <= 6 ? 3.49 : 3.99);
  const fixed = card.operationValue ?? 0.49;
  return Math.ceil(((value + fixed) / (1 - pct / 100)) * 100) / 100;
}

/** Exclui uma cobrança ainda não paga (sem custo no Asaas). */
export async function deletePayment(paymentId: string): Promise<void> {
  await asaas(`/payments/${paymentId}`, { method: "DELETE" });
}

/** Valor líquido total de um parcelamento (para lançar a taxa do Asaas). */
export async function installmentNetValue(installmentId: string): Promise<number | null> {
  const data = await asaas<{ netValue?: number; value?: number }>(`/installments/${installmentId}`).catch(() => null);
  return typeof data?.netValue === "number" ? data.netValue : null;
}

/** Estimativa da taxa do cartão pela tabela da conta (quando o Asaas não devolve o líquido). */
export async function estimateCardFee(value: number, installments: number): Promise<number> {
  const fees = await asaas<{ payment?: { creditCard?: { operationValue?: number; oneInstallmentPercentage?: number; upToSixInstallmentsPercentage?: number; upToTwelveInstallmentsPercentage?: number } } }>("/myAccount/fees").catch(() => null);
  const card = fees?.payment?.creditCard ?? {};
  const pct = (installments <= 1 ? card.oneInstallmentPercentage : installments <= 6 ? card.upToSixInstallmentsPercentage : card.upToTwelveInstallmentsPercentage) ?? 3.99;
  return Math.round((value * (pct / 100) + (card.operationValue ?? 0.49)) * 100) / 100;
}

/** Assinatura mensal (serviço recorrente). Sem custo extra: o Asaas só gera uma cobrança por mês. */
export async function createSubscription(input: { customer: string; method: "pix" | "cartao"; value: number; nextDueDate: string; description: string; externalReference: string; maxPayments?: number | null }): Promise<{ id: string }> {
  return asaas<{ id: string }>("/subscriptions", {
    method: "POST",
    body: { customer: input.customer, billingType: input.method === "pix" ? "PIX" : "CREDIT_CARD", value: input.value, nextDueDate: input.nextDueDate, cycle: "MONTHLY", description: input.description, externalReference: input.externalReference, ...(input.maxPayments ? { maxPayments: input.maxPayments } : {}) },
  });
}

/** Muda o valor de uma cobrança ainda não paga (ex.: 1º mês da assinatura com taxa de implementação). */
export async function updatePaymentValue(paymentId: string, value: number): Promise<AsaasPayment> {
  return asaas<AsaasPayment>(`/payments/${paymentId}`, { method: "PUT", body: { value } });
}

export async function subscriptionPayments(subscriptionId: string): Promise<AsaasPayment[]> {
  const data = await asaas<{ data: AsaasPayment[] }>(`/subscriptions/${subscriptionId}/payments`);
  return data.data ?? [];
}

export async function deleteInstallment(installmentId: string): Promise<void> {
  await asaas(`/installments/${installmentId}`, { method: "DELETE" });
}

/** Encerra a assinatura: o Asaas para de gerar mensalidades (as já pagas ficam). */
export async function deleteSubscription(subscriptionId: string): Promise<void> {
  await asaas(`/subscriptions/${subscriptionId}`, { method: "DELETE" });
}

/** Registra que a cobrança foi paga por fora (transferência, dinheiro). Sem custo; não gera taxa. */
export async function receiveInCash(paymentId: string, paymentDate: string, value: number): Promise<void> {
  await asaas(`/payments/${paymentId}/receiveInCash`, { method: "POST", body: { paymentDate, value, notifyCustomer: false } });
}

export async function updatePayment(paymentId: string, data: { value?: number; dueDate?: string }): Promise<AsaasPayment> {
  return asaas<AsaasPayment>(`/payments/${paymentId}`, { method: "PUT", body: data });
}

export interface AsaasWebhook {
  id: string;
  url: string;
  enabled: boolean;
  interrupted: boolean;
}

export async function listWebhooks(): Promise<AsaasWebhook[]> {
  const data = await asaas<{ data: AsaasWebhook[] }>("/webhooks");
  return data.data ?? [];
}

/** Retoma um webhook pausado pelo Asaas: ele reenvia os avisos que ficaram na fila. */
export async function resumeWebhook(id: string): Promise<void> {
  await asaas(`/webhooks/${id}`, { method: "PUT", body: { interrupted: false, enabled: true } });
}

/** QR Code (imagem PNG em base64) e código copia e cola de uma cobrança Pix. */
export async function pixQrCode(paymentId: string): Promise<{ encodedImage: string; payload: string }> {
  return asaas<{ encodedImage: string; payload: string }>(`/payments/${paymentId}/pixQrCode`);
}
