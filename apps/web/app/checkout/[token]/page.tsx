import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadAssistant } from "@/lib/assistant/agent";
import { startChargeView, startOrderState, type StartCheckoutForm, type StartPrefill } from "@/lib/start-checkout";
import { CheckoutForm } from "./CheckoutForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Finalizar pedido · Zenite", robots: { index: false, follow: false } };

export default async function CheckoutPage({ params }: { params: { token: string } }) {
  const state = await startOrderState(params.token);
  if (!state) notFound();
  const { order, charge } = state;
  const { config } = await loadAssistant(order.agencyId);
  const p = config.entryProduct;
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
        />
        <p className="text-center text-xs text-[#667085]">Pagamento processado com segurança pelo Asaas. Dúvidas? Responda no WhatsApp.</p>
      </div>
    </main>
  );
}
