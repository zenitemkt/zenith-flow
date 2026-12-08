"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { WelcomeModal } from "@/app/checkout/WelcomeModal";

const INPUT = "h-11 w-full rounded-lg border border-[#D9D4CC] bg-white px-3 text-sm outline-none focus:border-[#F84C12]";
const SOCIALS = [
  ["instagram", "Instagram", "@suaempresa"],
  ["facebook", "Facebook", "página ou link"],
  ["site", "Site", "www.suaempresa.com.br"],
  ["tiktok", "TikTok", "@suaempresa"],
  ["youtube", "YouTube", "@canal ou link"],
  ["linkedin", "LinkedIn", "empresa ou link"],
] as const;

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

export function SignupForm({ token, status }: { token: string; status: string }) {
  const [f, setF] = useState({ company: "", document: "", segment: "", city: "", email: "", phone: "", whatsapp: "", responsavelNome: "", responsavelEmail: "", responsavelTelefone: "", notes: "", paymentDay: "" });
  const [socials, setSocials] = useState<Record<string, string>>({});
  const [done, setDone] = useState(status === "submitted" || status === "approved");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [welcome, setWelcome] = useState(true);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));

  if (status === "rejected") return <p className="rounded-2xl border border-[#E8E2D9] bg-white p-6 text-center text-sm">Este link não está mais ativo. Fale com a equipe da Zenite.</p>;
  if (done) {
    return (
      <section className="rounded-2xl border border-[#E8E2D9] bg-white p-6 text-center">
        <p className="text-3xl">✅</p>
        <h2 className="mt-2 text-lg font-bold">Cadastro recebido!</h2>
        <p className="mt-2 text-sm text-[#475467]">Obrigado. A equipe da Zenite vai conferir as informações e entrar em contato com os próximos passos.</p>
      </section>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const r = await fetch(`/api/cadastro/${token}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...f, socials }) });
    const body = await r.json().catch(() => null);
    setLoading(false);
    if (!r.ok) return setError(body?.error ?? "Não foi possível enviar.");
    setDone(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {welcome && <WelcomeModal variant="cadastro" onStart={() => setWelcome(false)} />}
      <Section n={1} title="Responsável">
        <Field label="Nome completo"><input className={INPUT} required value={f.responsavelNome} onChange={set("responsavelNome")} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="E-mail"><input className={INPUT} type="email" required value={f.responsavelEmail} onChange={set("responsavelEmail")} /></Field>
          <Field label="Telefone / WhatsApp"><input className={INPUT} inputMode="tel" required value={f.responsavelTelefone} onChange={set("responsavelTelefone")} placeholder="(19) 99999-9999" /></Field>
        </div>
      </Section>

      <Section n={2} title="Empresa">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nome da empresa"><input className={INPUT} required value={f.company} onChange={set("company")} /></Field>
          <Field label="CNPJ ou CPF"><input className={INPUT} inputMode="numeric" value={f.document} onChange={set("document")} placeholder="00.000.000/0000-00" /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Segmento"><input className={INPUT} required value={f.segment} onChange={set("segment")} placeholder="Ex.: escola infantil, clínica, loja" /></Field>
          <Field label="Cidade"><input className={INPUT} value={f.city} onChange={set("city")} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="E-mail da empresa"><input className={INPUT} type="email" value={f.email} onChange={set("email")} /></Field>
          <Field label="Telefone"><input className={INPUT} inputMode="tel" value={f.phone} onChange={set("phone")} /></Field>
          <Field label="WhatsApp de atendimento"><input className={INPUT} inputMode="tel" value={f.whatsapp} onChange={set("whatsapp")} /></Field>
        </div>
      </Section>

      <Section n={3} title="Presença digital">
        <div className="grid gap-3 sm:grid-cols-2">
          {SOCIALS.map(([id, label, ph]) => (
            <Field key={id} label={`${label} (se tiver)`}>
              <input className={INPUT} value={socials[id] ?? ""} onChange={(e) => setSocials((s) => ({ ...s, [id]: e.target.value }))} placeholder={ph} />
            </Field>
          ))}
        </div>
      </Section>

      <Section n={4} title="Pagamento">
        <Field label="Qual é o melhor dia para pagamento para você?" hint="Usamos esse dia como vencimento das mensalidades.">
          <select className={INPUT} required value={f.paymentDay} onChange={set("paymentDay")}>
            <option value="">Escolha o dia...</option>
            {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>Dia {d}</option>
            ))}
          </select>
        </Field>
      </Section>

      <Section n={5} title="Algo mais?">
        <Field label="Observações (opcional)" hint="Algo que a equipe precisa saber sobre a empresa.">
          <textarea className="min-h-24 w-full rounded-lg border border-[#D9D4CC] bg-white p-3 text-sm outline-none focus:border-[#F84C12]" value={f.notes} onChange={set("notes")} />
        </Field>
      </Section>

      {error && <p className="rounded-lg bg-[#FEF3F2] p-3 text-sm font-medium text-[#B42318]">{error}</p>}
      <button type="submit" disabled={loading} className="h-12 rounded-xl bg-[#F84C12] text-base font-bold text-white disabled:opacity-60">
        {loading ? "Enviando..." : "Enviar cadastro"}
      </button>
    </form>
  );
}
