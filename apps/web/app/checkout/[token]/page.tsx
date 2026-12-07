import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@zenite-mkt/db";
import { loadAssistant } from "@/lib/assistant/agent";
import { startChargeView, startOrderState, type StartCheckoutForm, type StartPrefill } from "@/lib/start-checkout";
import { CheckoutForm } from "./CheckoutForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Finalizar pedido · Zenite", robots: { index: false, follow: false } };

export default async function CheckoutPage({ params }: { params: { token: string } }) {
  // Visualização: /checkout/exemplo mostra a página com o preço atual, sem criar pedido nem cobrança.
  const preview = params.token === "exemplo";
  const state = preview ? null : await startOrderState(params.token);
  if (!preview && !state) notFound();
  const agencyId = state?.order.agencyId ?? (await prisma.assistantSettings.findFirst({ select: { agencyId: true } }))?.agencyId;
  if (!agencyId) notFound();
  const { config } = await loadAssistant(agencyId);
  const p = config.entryProduct;
  const order = state?.order ?? { token: "exemplo", status: "open", priceCardCents: Math.round(p.priceCard * 100), pricePixCents: Math.round(p.priceCard * 100), maxInstallments: p.maxInstallments, prefill: { name: "Maria Exemplo", phone: "19999999999", email: "maria@exemplo.com.br", company: "Empresa Exemplo" }, form: null };
  const charge = state?.charge;
  const pendingCharge = charge && charge.status === "pending" && charge.dueDate > new Date() ? await startChargeView(charge) : null;

  return (
    <main className="min-h-screen bg-[#F7F5F2] px-4 py-8 text-[#101828]" style={{ fontFamily: "Manrope, system-ui, sans-serif" }}>
      <div className="mx-auto flex max-w-2xl flex-col gap-5">
        <header className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-z.svg" alt="Zenite" className="h-9 w-9" />
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#F84C12]">Zenite Marketing Hub</p>
            <h1 className="text-xl font-bold" style={{ fontFamily: "Poppins, system-ui, sans-serif" }}>
              Finalizar pedido · Plano {p.name}
            </h1>
          </div>
        </header>
        <CheckoutForm
          token={order.token}
          status={order.status}
          productName={p.name}
          priceCardCents={order.priceCardCents}
          pricePixCents={order.pricePixCents}
          maxInstallments={order.maxInstallments}
          deliveryDays={p.deliveryBusinessDays}
          prefill={(order.prefill ?? {}) as StartPrefill}
          saved={(order.form ?? null) as StartCheckoutForm | null}
          initialCharge={pendingCharge}
          preview={preview}
        />
        <p className="text-center text-xs text-[#667085]">Pagamento processado com segurança pelo Asaas. Dúvidas? Responda no WhatsApp.</p>
      </div>
    </main>
  );
}
