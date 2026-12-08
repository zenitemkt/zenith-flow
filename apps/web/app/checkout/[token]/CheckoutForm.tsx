"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { WelcomeModal } from "../WelcomeModal";
import type { CheckoutCharge, StartCheckoutForm, StartPrefill } from "@/lib/start-checkout";

const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const INPUT = "h-11 w-full rounded-lg border border-[#D9D4CC] bg-white px-3 text-sm outline-none focus:border-[#F84C12]";

function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-[#E8E2D9] bg-white p-5">
      <h2 className="mb-4 flex items-center gap-2 text-sm font-bold uppercase tracking-wide">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#101828] text-xs text-white">{n}</span>
        {title}
      </h2>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-semibold text-[#344054]">
      {label}
      {children}
      {hint && <span className="font-normal text-[#667085]">{hint}</span>}
    </label>
  );
}

export function CheckoutForm(props: {
  token: string;
  status: string;
  productName: string;
  priceCardCents: number;
  pricePixCents: number;
  maxInstallments: number;
  deliveryDays: number;
  prefill: StartPrefill;
  saved: StartCheckoutForm | null;
  initialCharge: CheckoutCharge | null;
  preview?: boolean;
}) {
  const s = props.saved;
  const [form, setForm] = useState({
    name: s?.name ?? "",
    email: s?.email ?? "",
    phone: s?.phone ?? "",
    cpf: s?.cpf ?? "",
    company: s?.company ?? "",
    cnpj: s?.cnpj ?? "",
    segment: s?.segment ?? "",
    city: s?.city ?? "",
    instagram: s?.instagram ?? "",
    site: s?.site ?? "",
    channel: s?.channel ?? "indicar",
    method: s?.method ?? "pix",
    installments: s?.installments ?? 1,
    acceptedTerms: false,
  });
  const [charge, setCharge] = useState<CheckoutCharge | null>(props.initialCharge);
  const [paid, setPaid] = useState(props.status === "paid");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [welcome, setWelcome] = useState(!props.saved && !props.initialCharge && props.status !== "paid");
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const discount = props.pricePixCents < props.priceCardCents;

  // Esperando o Pix: confere a cada 8 s se o pagamento caiu.
  useEffect(() => {
    if (!charge || paid || charge.method !== "pix") return;
    const id = setInterval(async () => {
      const r = await fetch(`/api/checkout/${props.token}`).then((x) => x.json()).catch(() => null);
      if (r?.status === "paid") setPaid(true);
    }, 8000);
    return () => clearInterval(id);
  }, [charge, paid, props.token]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (props.preview) return setError("Página de exemplo: no link de verdade, este botão gera o pagamento.");
    setLoading(true);
    const r = await fetch(`/api/checkout/${props.token}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, installments: Number(form.installments) }) });
    const body = await r.json().catch(() => null);
    setLoading(false);
    if (!r.ok) return setError(body?.error ?? "Não foi possível continuar.");
    const c = body.charge as CheckoutCharge;
    if (c.method === "cartao" && c.invoiceUrl) {
      window.location.href = c.invoiceUrl;
      return;
    }
    setCharge(c);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  if (paid) {
    return (
      <section className="rounded-2xl border border-[#E8E2D9] bg-white p-6 text-center">
        <p className="text-3xl">🎉</p>
        <h2 className="mt-2 text-lg font-bold">Pagamento confirmado!</h2>
        <p className="mt-2 text-sm text-[#475467]">Boas-vindas à Zenite. Enviamos no seu e-mail o acesso ao portal do cliente. Agora a equipe vai te mandar no WhatsApp um formulário com algumas perguntas sobre o seu negócio. O prazo de {props.deliveryDays} dias úteis começa quando você responder.</p>
      </section>
    );
  }

  if (charge && charge.method === "pix") {
    return (
      <section className="flex flex-col items-center gap-4 rounded-2xl border border-[#E8E2D9] bg-white p-6 text-center">
        <h2 className="text-lg font-bold">Pague {brl(charge.amountCents)} no Pix</h2>
        <p className="text-sm text-[#475467]">Abra o app do banco e escaneie o QR Code ou use o Pix copia e cola. Vale até {new Date(charge.dueDate).toLocaleDateString("pt-BR")}.</p>
        {charge.pixImage && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`data:image/png;base64,${charge.pixImage}`} alt="QR Code do Pix" className="h-56 w-56" />
        )}
        {charge.pixPayload && (
          <>
            <textarea readOnly value={charge.pixPayload} rows={3} className="w-full rounded-lg border border-[#D9D4CC] p-2 text-xs" />
            <button type="button" onClick={() => void navigator.clipboard.writeText(charge.pixPayload ?? "").then(() => setCopied(true))} className="h-11 w-full rounded-lg bg-[#F84C12] text-sm font-bold text-white">
              {copied ? "Código copiado!" : "Copiar código Pix"}
            </button>
          </>
        )}
        <p className="text-xs text-[#667085]">Assim que o pagamento cair, esta página atualiza sozinha e você recebe a confirmação no WhatsApp.</p>
        <button type="button" onClick={() => setCharge(null)} className="text-xs font-semibold text-[#475467] underline">Trocar a forma de pagamento ou corrigir dados</button>
      </section>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {welcome && <WelcomeModal variant="start" onStart={() => setWelcome(false)} />}
      <Section n={1} title="Seus dados">
        <Field label="Nome completo"><input className={INPUT} required value={form.name} onChange={set("name")} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="E-mail" hint="Seu acesso ao portal do cliente chega aqui."><input className={INPUT} type="email" required value={form.email} onChange={set("email")} /></Field>
          <Field label="WhatsApp"><input className={INPUT} inputMode="tel" required value={form.phone} onChange={set("phone")} placeholder="(19) 99999-9999" /></Field>
        </div>
        <Field label="CPF"><input className={INPUT} inputMode="numeric" required value={form.cpf} onChange={set("cpf")} placeholder="000.000.000-00" /></Field>
      </Section>

      <Section n={2} title="Sua empresa">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nome da empresa"><input className={INPUT} required value={form.company} onChange={set("company")} /></Field>
          <Field label="CNPJ (opcional)" hint="Se preencher, a cobrança sai no CNPJ."><input className={INPUT} inputMode="numeric" value={form.cnpj} onChange={set("cnpj")} placeholder="00.000.000/0000-00" /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Segmento"><input className={INPUT} required value={form.segment} onChange={set("segment")} placeholder="Ex.: escola infantil, clínica, loja" /></Field>
          <Field label="Cidade"><input className={INPUT} required value={form.city} onChange={set("city")} /></Field>
        </div>
      </Section>

      <Section n={3} title="Presença digital">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Instagram (se tiver)"><input className={INPUT} value={form.instagram} onChange={set("instagram")} placeholder="@suaempresa" /></Field>
          <Field label="Site (se tiver)"><input className={INPUT} value={form.site} onChange={set("site")} placeholder="www.suaempresa.com.br" /></Field>
        </div>
        <Field label="Canal dos anúncios">
          <select className={INPUT} value={form.channel} onChange={set("channel")}>
            <option value="indicar">Quero que a Zenite indique o melhor canal</option>
            <option value="meta">Meta Ads (Instagram, Facebook e WhatsApp)</option>
            <option value="google">Google Ads (pesquisa, Display e YouTube)</option>
          </select>
        </Field>
      </Section>

      <Section n={4} title="Pagamento">
        <div className="grid grid-cols-2 gap-3">
          {(["pix", "cartao"] as const).map((m) => (
            <button key={m} type="button" onClick={() => setForm((f) => ({ ...f, method: m }))} className={`rounded-xl border p-3 text-left text-sm ${form.method === m ? "border-[#F84C12] bg-[#FFF4ED]" : "border-[#E8E2D9] bg-white"}`}>
              <span className="block font-bold">{m === "pix" ? "Pix" : "Cartão de crédito"}</span>
              <span className="text-xs text-[#667085]">{m === "pix" ? `${brl(props.pricePixCents)}${discount ? " à vista" : ""}` : `${brl(props.priceCardCents)} em até ${props.maxInstallments}x`}</span>
            </button>
          ))}
        </div>
        {form.method === "cartao" && (
          <Field label="Parcelas" hint="Na próxima tela você preenche os dados do cartão na página segura do Asaas.">
            <select className={INPUT} value={form.installments} onChange={(e) => setForm((f) => ({ ...f, installments: Number(e.target.value) }))}>
              {Array.from({ length: props.maxInstallments }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>{n === 1 ? `À vista: ${brl(props.priceCardCents)}` : props.priceCardCents >= 150000 ? `${n}x de ${brl(Math.round(props.priceCardCents / n))} sem juros` : `${n}x (com juros do parcelamento)`}</option>
              ))}
            </select>
          </Field>
        )}
        {form.method === "pix" && <p className="rounded-lg bg-[#F7F5F2] p-3 text-xs text-[#475467]">Ao continuar, o QR Code e o código Pix copia e cola aparecem na próxima tela. O Pix vale por 2 dias e a aprovação é imediata.</p>}
        <label className="flex items-start gap-2 text-xs text-[#475467]">
          <input type="checkbox" checked={form.acceptedTerms} onChange={(e) => setForm((f) => ({ ...f, acceptedTerms: e.target.checked }))} className="mt-0.5 h-4 w-4 accent-[#F84C12]" />
          Li e concordo: o {props.productName} é um valor único, sem mensalidade; a verba dos anúncios é paga por mim direto às plataformas; o prazo de {props.deliveryDays} dias úteis começa quando eu responder o formulário de perguntas da equipe.
        </label>
      </Section>

      {error && <p className="rounded-lg bg-[#FEF3F2] p-3 text-sm font-medium text-[#B42318]">{error}</p>}
      <button type="submit" disabled={loading} className="h-12 rounded-xl bg-[#F84C12] text-base font-bold text-white disabled:opacity-60">
        {loading ? "Gerando pagamento..." : form.method === "pix" ? `Gerar Pix de ${brl(props.pricePixCents)}` : "Ir para o pagamento com cartão"}
      </button>
    </form>
  );
}
