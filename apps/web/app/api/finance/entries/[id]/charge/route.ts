import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { canSeeClient } from "@/lib/client-access";
import { canActOnEntry } from "@/lib/finance-scope";
import { isAsaasConfigured, pixCopyPaste } from "@/lib/asaas";
import { generateEntryCharge, validPayerDocument } from "@/lib/finance-asaas";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: { id: string };
}

function waNumber(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits ? (digits.length <= 11 ? `55${digits}` : digits) : null;
}

async function loadEntry(id: string) {
  const session = await getServerSession();
  if (!session) return { error: NextResponse.json({ error: "Não autenticado." }, { status: 401 }) };
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || isClientRole(membership.role)) return { error: NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 }) };
  const entry = await prisma.financeEntry.findUnique({ where: { id }, include: { client: { select: { name: true, document: true, email: true, phone: true } } } });
  if (
    !entry ||
    entry.agencyId !== membership.agencyId ||
    !(await canSeeClient(membership.agencyId, session.user.id, entry.clientId)) ||
    !(await canActOnEntry(membership.agencyId, session.user.id, entry.id))
  ) {
    return { error: NextResponse.json({ error: "Lançamento não encontrado." }, { status: 404 }) };
  }
  return { entry };
}

/** Dados para reenviar a cobrança já gerada (link, Pix copia e cola, WhatsApp do cliente). */
export async function GET(_request: Request, { params }: RouteParams) {
  const { entry, error } = await loadEntry(params.id);
  if (error) return error;
  if (!entry.invoiceUrl) return NextResponse.json({ error: "Este lançamento não tem cobrança no Asaas." }, { status: 404 });
  const pixPayload = entry.paymentMethod === "pix" && entry.asaasPaymentId ? await pixCopyPaste(entry.asaasPaymentId).catch(() => null) : null;
  return NextResponse.json({
    charge: { invoiceUrl: entry.invoiceUrl, pixPayload, amountCents: entry.amountCents, payerName: entry.client?.name ?? "", whatsapp: waNumber(entry.client?.phone) },
    method: entry.paymentMethod ?? "pix",
    installments: entry.installments ?? 1,
    recurring: entry.billingKind === "recorrente",
    description: entry.description,
  });
}

/** Gera cobrança única (Pix ou cartão) para uma receita que ainda não tem (ex.: o Asaas falhou na criação, receita antiga). */
export async function POST(request: Request, { params }: RouteParams) {
  const { entry, error } = await loadEntry(params.id);
  if (error) return error;
  if (!isAsaasConfigured()) return NextResponse.json({ error: "Asaas não configurado." }, { status: 400 });
  if (entry.type !== "RECEITA") return NextResponse.json({ error: "Só receitas geram cobrança." }, { status: 400 });
  if (entry.asaasPaymentId || entry.asaasSubscriptionId) return NextResponse.json({ error: "Este lançamento já tem cobrança no Asaas." }, { status: 409 });
  if (!["PREVISTO", "PENDENTE", "VENCIDO"].includes(entry.status)) return NextResponse.json({ error: "Só lançamentos em aberto geram cobrança." }, { status: 400 });

  const body = await request.json().catch(() => null);
  const method = body?.paymentMethod === "credito" ? "credito" : body?.paymentMethod === "pix" ? "pix" : null;
  if (!method) return NextResponse.json({ error: "Escolha Pix ou cartão." }, { status: 400 });
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const cpfCnpj = validPayerDocument(str(body?.payerDocument) ?? entry.client?.document);
  const payerName = str(body?.payerName) ?? entry.client?.name ?? null;
  if (!cpfCnpj || !payerName) return NextResponse.json({ error: "Informe nome e CPF/CNPJ de quem paga (ou cadastre o CNPJ no cliente)." }, { status: 400 });

  try {
    const result = await generateEntryCharge(entry, {
      method,
      billingKind: "escopo_fechado",
      installments: Math.round(Number(body?.installments) || 1),
      interestMode: body?.interestMode === "repassar" ? "repassar" : "assumir",
      payer: { name: payerName, cpfCnpj, email: str(body?.payerEmail) ?? entry.client?.email ?? null },
    });
    return NextResponse.json({ charge: { ...result, payerName, whatsapp: waNumber(str(body?.payerPhone) ?? entry.client?.phone) } }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: `O Asaas não gerou a cobrança: ${e instanceof Error ? e.message : String(e)}` }, { status: 502 });
  }
}
