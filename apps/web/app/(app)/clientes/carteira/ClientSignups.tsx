"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ClientFormModal } from "../_components/ClientFormModal";
import type { ClientSignupForm } from "@/lib/client-signup";

export interface PendingSignup {
  id: string;
  submittedAt: string;
  form: ClientSignupForm;
}

const MESSAGE = (url: string) => `Olá! Para dar andamento, preencha o cadastro da sua empresa neste link: ${url}`;

/** Botão "Link de autocadastro" (gera, copia, manda no WhatsApp). */
export function SignupLinkButton() {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function generate() {
    setLoading(true);
    setError(null);
    const r = await fetch("/api/clients/signups", { method: "POST" });
    const body = await r.json().catch(() => null);
    setLoading(false);
    if (!r.ok) return setError(body?.error ?? "Não foi possível gerar o link.");
    setUrl(body.url);
    setCopied(false);
  }

  return (
    <>
      <button type="button" onClick={generate} disabled={loading} className="flex h-10 shrink-0 items-center justify-center rounded-lg border border-[#E4E7EC] bg-white px-4 text-sm font-semibold text-[#344054] disabled:opacity-60">
        {loading ? "Gerando..." : "Link de autocadastro"}
      </button>
      {(url || error) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => { setUrl(null); setError(null); }}>
          <div className="w-full max-w-md rounded-2xl bg-white p-5 text-[#101828]" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold">Link de autocadastro</h3>
            {error ? (
              <p className="mt-3 text-sm text-[#B42318]">{error}</p>
            ) : (
              <>
                <p className="mt-1 text-sm text-[#667085]">Cada link serve para um cliente. Quando ele enviar, o cadastro aparece aqui na Carteira para um admin conferir e aprovar.</p>
                <textarea readOnly value={MESSAGE(url!)} rows={3} className="mt-3 w-full rounded-lg border border-[#E4E7EC] p-2 text-sm" />
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={() => void navigator.clipboard.writeText(MESSAGE(url!)).then(() => setCopied(true))} className="h-10 flex-1 rounded-lg border border-[#E4E7EC] text-sm font-semibold">
                    {copied ? "Copiado!" : "Copiar"}
                  </button>
                  <a href={`https://wa.me/?text=${encodeURIComponent(MESSAGE(url!))}`} target="_blank" rel="noreferrer" className="flex h-10 flex-1 items-center justify-center rounded-lg bg-[#25D366] text-sm font-semibold text-white">
                    Enviar no WhatsApp
                  </a>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/** Cadastros enviados esperando um admin conferir. */
export function PendingSignups({ signups, canApprove }: { signups: PendingSignup[]; canApprove: boolean }) {
  const router = useRouter();
  const [reviewing, setReviewing] = useState<PendingSignup | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (!signups.length) return null;

  async function reject(id: string) {
    if (!confirm("Recusar este cadastro? O cliente não será criado.")) return;
    setBusy(id);
    await fetch(`/api/clients/signups/${id}`, { method: "DELETE" });
    setBusy(null);
    router.refresh();
  }

  return (
    <div className="rounded-xl border border-[#FDBA8C] bg-[#FFF4ED] p-4">
      <p className="mb-3 text-sm font-bold text-[#101828]">Autocadastros para aprovar ({signups.length})</p>
      <div className="flex flex-col gap-2">
        {signups.map((s) => (
          <div key={s.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-white p-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-[#101828]">{s.form.company}</p>
              <p className="text-xs text-[#667085]">
                {s.form.responsavelNome} · {s.form.segment}{s.form.city ? ` · ${s.form.city}` : ""}{s.form.paymentDay ? ` · paga dia ${s.form.paymentDay}` : ""} · enviado em {new Date(s.submittedAt).toLocaleDateString("pt-BR")}
              </p>
              {s.form.notes && <p className="mt-1 text-xs text-[#475467]">Obs.: {s.form.notes}</p>}
            </div>
            {canApprove ? (
              <>
                <button type="button" disabled={busy === s.id} onClick={() => void reject(s.id)} className="h-9 rounded-lg border border-[#E4E7EC] px-3 text-xs font-semibold text-[#B42318]">Recusar</button>
                <button type="button" onClick={() => setReviewing(s)} className="h-9 rounded-lg px-3 text-xs font-semibold text-white" style={{ backgroundColor: "#FF2B00" }}>Conferir e aprovar</button>
              </>
            ) : (
              <span className="text-xs text-[#667085]">Aguardando um admin</span>
            )}
          </div>
        ))}
      </div>
      {reviewing && (
        <ClientFormModal
          key={reviewing.id}
          open
          onClose={() => setReviewing(null)}
          mode="create"
          signupId={reviewing.id}
          initialValues={{
            name: reviewing.form.company,
            document: reviewing.form.document,
            email: reviewing.form.email || reviewing.form.responsavelEmail,
            phone: reviewing.form.phone,
            whatsapp: reviewing.form.whatsapp,
            segmentName: reviewing.form.segment,
            paymentDay: reviewing.form.paymentDay ? String(reviewing.form.paymentDay) : "",
            socials: { instagram: "", facebook: "", tiktok: "", youtube: "", linkedin: "", site: "", whatsapp: reviewing.form.whatsapp, ...reviewing.form.socials },
          }}
          initialResponsavel={{ nome: reviewing.form.responsavelNome, email: reviewing.form.responsavelEmail, telefone: reviewing.form.responsavelTelefone }}
        />
      )}
    </div>
  );
}
