"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, MessageCircle, Pencil, Plus, Trash2 } from "lucide-react";

export interface FreelancerRow { id: string; name: string; specialty: string; phone: string; email: string; pixKey: string; rate: string; portfolioUrl: string; notes: string; active: boolean }

const EMPTY: Omit<FreelancerRow, "id"> = { name: "", specialty: "", phone: "", email: "", pixKey: "", rate: "", portfolioUrl: "", notes: "", active: true };
const FIELDS: { key: keyof Omit<FreelancerRow, "id" | "active" | "notes">; label: string; placeholder: string }[] = [
  { key: "name", label: "Nome", placeholder: "Nome completo" },
  { key: "specialty", label: "Especialidade", placeholder: "Ex.: editor de vídeo, designer, fotógrafo" },
  { key: "phone", label: "WhatsApp", placeholder: "(19) 99999-9999" },
  { key: "email", label: "E-mail", placeholder: "nome@email.com" },
  { key: "rate", label: "Valor", placeholder: "Ex.: R$ 80 por vídeo, R$ 50/hora" },
  { key: "pixKey", label: "Chave Pix", placeholder: "CPF, e-mail, telefone ou aleatória" },
  { key: "portfolioUrl", label: "Portfólio", placeholder: "Link do portfólio ou Instagram" },
];

export function FreelancersBoard({ freelancers, canDelete }: { freelancers: FreelancerRow[]; canDelete: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState<(Omit<FreelancerRow, "id"> & { id?: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  const shown = freelancers.filter((f) => `${f.name} ${f.specialty}`.toLowerCase().includes(filter.toLowerCase()));

  async function save() {
    if (!editing) return;
    setBusy(true); setError(null);
    const res = await fetch(editing.id ? `/api/freelancers/${editing.id}` : "/api/freelancers", { method: editing.id ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(editing) });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Não foi possível salvar.");
    setEditing(null);
    router.refresh();
  }

  async function remove(f: FreelancerRow) {
    if (!window.confirm(`Excluir o cadastro de ${f.name}?`)) return;
    await fetch(`/api/freelancers/${f.id}`, { method: "DELETE" });
    router.refresh();
  }

  const wa = (phone: string) => {
    const d = phone.replace(/\D/g, "");
    return d ? `https://wa.me/${d.length <= 11 ? `55${d}` : d}` : null;
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#101828]">Freelancers</h1>
          <p className="text-sm text-[#667085]">{freelancers.filter((f) => f.active).length} ativo(s). Quem presta serviço avulso pra agência, com contato, valor e Pix.</p>
        </div>
        <div className="flex items-center gap-2">
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Buscar nome ou especialidade" className="h-9 rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm" />
          <button type="button" onClick={() => { setEditing({ ...EMPTY }); setError(null); }} className="flex h-9 items-center gap-1.5 rounded-lg bg-[#FF2B00] px-3 text-sm font-semibold text-white">
            <Plus size={15} aria-hidden /> Novo freelancer
          </button>
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#E4E7EC] bg-white p-10 text-center">
          <p className="text-sm text-[#667085]">{freelancers.length ? "Nenhum freelancer encontrado." : "Nenhum freelancer cadastrado ainda."}</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((f) => (
            <div key={f.id} className={`flex flex-col gap-2 rounded-xl border border-[#EEF0F3] bg-white p-4 ${f.active ? "" : "opacity-60"}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#101828]">{f.name}</p>
                  <p className="text-xs text-[#667085]">{f.specialty || "Sem especialidade"}{f.active ? "" : " · Inativo"}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button type="button" onClick={() => { setEditing({ ...f }); setError(null); }} title="Editar" aria-label="Editar" className="rounded-md p-1.5 text-[#667085] hover:bg-[#F2F4F7]"><Pencil size={14} /></button>
                  {canDelete && <button type="button" onClick={() => void remove(f)} title="Excluir" aria-label="Excluir" className="rounded-md p-1.5 text-[#667085] hover:text-[#B42318]"><Trash2 size={14} /></button>}
                </div>
              </div>
              {f.rate && <p className="text-xs text-[#344054]"><span className="font-semibold">Valor:</span> {f.rate}</p>}
              {f.pixKey && <p className="text-xs text-[#344054] [overflow-wrap:anywhere]"><span className="font-semibold">Pix:</span> {f.pixKey}</p>}
              {f.email && <p className="text-xs text-[#344054] [overflow-wrap:anywhere]">{f.email}</p>}
              {f.notes && <p className="line-clamp-3 text-xs text-[#667085]">{f.notes}</p>}
              <div className="mt-auto flex flex-wrap gap-3 pt-1">
                {wa(f.phone) && <a href={wa(f.phone)!} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-[#067647] hover:underline"><MessageCircle size={12} /> {f.phone}</a>}
                {f.portfolioUrl && <a href={/^https?:\/\//.test(f.portfolioUrl) ? f.portfolioUrl : `https://${f.portfolioUrl}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-[#101828] hover:underline"><ExternalLink size={12} /> Portfólio</a>}
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setEditing(null)}>
          <div className="flex max-h-[90vh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-xl bg-white p-5" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-base font-semibold text-[#101828]">{editing.id ? "Editar freelancer" : "Novo freelancer"}</h2>
            {FIELDS.map((field) => (
              <label key={field.key} className="text-xs font-semibold text-[#344054]">{field.label}
                <input value={editing[field.key]} onChange={(e) => setEditing({ ...editing, [field.key]: e.target.value })} placeholder={field.placeholder} className="mt-1 h-9 w-full rounded-lg border border-[#D0D5DD] px-3 text-sm font-normal" />
              </label>
            ))}
            <label className="text-xs font-semibold text-[#344054]">Observações
              <textarea value={editing.notes} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} rows={3} className="mt-1 w-full rounded-lg border border-[#D0D5DD] p-3 text-sm font-normal" />
            </label>
            <label className="flex items-center gap-2 text-sm text-[#344054]">
              <input type="checkbox" checked={editing.active} onChange={(e) => setEditing({ ...editing, active: e.target.checked })} className="accent-[#FF2B00]" /> Ativo
            </label>
            {error && <p className="rounded-lg bg-[#FEE4E2] px-3 py-2 text-sm text-[#B42318]">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditing(null)} className="h-9 rounded-lg border border-[#D0D5DD] px-3 text-sm font-semibold text-[#344054]">Cancelar</button>
              <button type="button" disabled={busy} onClick={() => void save()} className="h-9 rounded-lg bg-[#FF2B00] px-3 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Salvando..." : "Salvar"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
