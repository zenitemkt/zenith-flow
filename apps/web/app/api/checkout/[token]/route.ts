import { NextResponse } from "next/server";
import { loadAssistant } from "@/lib/assistant/agent";
import { parseCheckoutForm, startOrderState, submitStartOrder } from "@/lib/start-checkout";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: { token: string };
}

/** Estado do pedido (a página consulta enquanto espera o Pix cair). Público: o token é o segredo do link. */
export async function GET(_request: Request, { params }: RouteParams) {
  const state = await startOrderState(params.token);
  if (!state) return NextResponse.json({ error: "Link inválido." }, { status: 404 });
  return NextResponse.json({ status: state.order.status });
}

/** Envio do formulário: valida e gera a cobrança no Asaas. */
export async function POST(request: Request, { params }: RouteParams) {
  const state = await startOrderState(params.token);
  if (!state) return NextResponse.json({ error: "Link inválido." }, { status: 404 });
  if (state.order.status === "paid") return NextResponse.json({ error: "Este pedido já foi pago." }, { status: 409 });
  if (state.order.status === "cancelled") return NextResponse.json({ error: "Este link foi cancelado. Peça um novo no WhatsApp." }, { status: 410 });
  const parsed = parseCheckoutForm(await request.json().catch(() => null), state.order.maxInstallments);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    const { config } = await loadAssistant(state.order.agencyId);
    const charge = await submitStartOrder(params.token, parsed.form, config.entryProduct.name);
    return NextResponse.json({ charge });
  } catch (error) {
    console.error("start_checkout_failed", params.token, error);
    const message = error instanceof Error ? error.message : String(error);
    const friendly = /cpf|cnpj/i.test(message) ? "O CPF ou CNPJ não foi aceito. Confira os números." : "Não foi possível gerar o pagamento agora. Tente de novo em instantes ou fale com a gente no WhatsApp.";
    return NextResponse.json({ error: friendly }, { status: 502 });
  }
}

