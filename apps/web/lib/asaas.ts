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
