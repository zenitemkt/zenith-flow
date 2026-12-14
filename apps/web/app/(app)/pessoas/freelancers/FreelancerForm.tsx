"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import type { PortfolioLink } from "@/lib/freelancers";

export interface FreelancerFields { name: string; specialty: string; phone: string; email: string; pixKey: string; rate: string; portfolioLinks: PortfolioLink[]; notes: string; city: string; document: string; source: string; active: boolean; favorite: boolean }

export const EMPTY_FREELANCER: FreelancerFields = { name: "", specialty: "", phone: "", email: "", pixKey: "", rate: "", portfolioLinks: [], notes: "", city: "", document: "", source: "", active: true, favorite: false };

const FIELDS: { key: keyof Omit<FreelancerFields, "active" | "favorite" | "notes" | "portfolioLinks">; label: string; placeholder: string }[] = [
  { key: "name", label: "Nome", placeholder: "Nome completo" },
  { key: "phone", label: "WhatsApp", placeholder: "(19) 99999-9999" },
  { key: "email", label: "E-mail", placeholder: "nome@email.com" },
  { key: "rate", label: "Valor de referência", placeholder: "Ex.: R$ 80 por vídeo, R$ 50/hora" },
  { key: "pixKey", label: "Chave Pix", placeholder: "CPF, e-mail, telefone ou aleatória" },
  { key: "document", label: "CPF ou CNPJ", placeholder: "Para recibo ou nota" },
  { key: "source", label: "Origem", placeholder: "Ex.: indicação, Instagram, WhatsApp (Milena)" },
];

/** Modal de cadastro/edição do freelancer. */
export interface FreelancerOptions { specialties: string[]; cities: string[] }

const OTHER = "__outro__";

/** Lista com "Outro": escolher "Outro" abre um campo; o que for salvo entra na lista nas próximas vezes. */
function SelectWithOther({ label, value, options, placeholder, onChange }: { label: string; value: string; options: string[]; placeholder: string; onChange: (v: string) => void }) {
  const [other, setOther] = useState(Boolean(value) && !options.includes(value));
  return (
    <label className="text-xs font-semibold text-[#344054]">{label}
      <select
        value={other ? OTHER : value}
        onChange={(e) => {
          if (e.target.value === OTHER) { setOther(true); onChange(""); } else { setOther(false); onChange(e.target.value); }
        }}
        className="mt-1 h-9 w-full rounded-lg border border-[#D0D5DD] bg-white px-2 text-sm font-normal"
      >
        <option value="">Selecione</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
        <option value={OTHER}>Outro...</option>
      </select>
      {other && <input autoFocus value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="mt-1.5 h-9 w-full rounded-lg border border-[#D0D5DD] px-3 text-sm font-normal" />}
    </label>
  );
}

export function FreelancerForm({ initial, id, options, onClose, onSaved }: { initial: FreelancerFields; id?: string; options: FreelancerOptions; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true); setError(null);
    const res = await fetch(id ? `/api/freelancers/${id}` : "/api/freelancers", { method: id ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(v) });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Não foi possível salvar.");
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col gap-3 overflow-y-auto rounded-xl bg-white p-5" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-base font-semibold text-[#101828]">{id ? "Editar freelancer" : "Novo freelancer"}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectWithOther label="Especialidade" value={v.specialty} options={options.specialties} placeholder="Digite a especialidade" onChange={(specialty) => setV({ ...v, specialty })} />
          <SelectWithOther label="Cidade (obrigatória)" value={v.city} options={options.cities} placeholder="Ex.: Mogi Mirim/SP" onChange={(city) => setV({ ...v, city })} />
          {FIELDS.map((field) => (
            <label key={field.key} className="text-xs font-semibold text-[#344054]">{field.label}
              <input value={v[field.key]} onChange={(e) => setV({ ...v, [field.key]: e.target.value })} placeholder={field.placeholder} className="mt-1 h-9 w-full rounded-lg border border-[#D0D5DD] px-3 text-sm font-normal" />
            </label>
          ))}
        </div>
        <PortfolioEditor links={v.portfolioLinks} onChange={(portfolioLinks) => setV({ ...v, portfolioLinks })} />
        <label className="text-xs font-semibold text-[#344054]">Observações
          <textarea value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} rows={3} className="mt-1 w-full rounded-lg border border-[#D0D5DD] p-3 text-sm font-normal" />
        </label>
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-sm text-[#344054]"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} className="accent-[#FF2B00]" /> Ativo (trabalhando com a gente)</label>
          <label className="flex items-center gap-2 text-sm text-[#344054]"><input type="checkbox" checked={v.favorite} onChange={(e) => setV({ ...v, favorite: e.target.checked })} className="accent-[#FF2B00]" /> Destaque (dos melhores)</label>
        </div>
        {error && <p className="rounded-lg bg-[#FEE4E2] px-3 py-2 text-sm text-[#B42318]">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-9 rounded-lg border border-[#D0D5DD] px-3 text-sm font-semibold text-[#344054]">Cancelar</button>
          <button type="button" disabled={busy} onClick={() => void save()} className="h-9 rounded-lg bg-[#FF2B00] px-3 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Salvando..." : "Salvar"}</button>
        </div>
      </div>
    </div>
  );
}

/** Lista de links de portfólio, cada um com um nome opcional (ex.: "Design gráfico", "Vlogs"). */
function PortfolioEditor({ links, onChange }: { links: PortfolioLink[]; onChange: (links: PortfolioLink[]) => void }) {
  const rows = links.length ? links : [{ label: "", url: "" }];
  const set = (i: number, patch: Partial<PortfolioLink>) => onChange(rows.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="text-xs font-semibold text-[#344054]">
      Portfólios
      <div className="mt-1 flex flex-col gap-2">
        {rows.map((link, i) => (
          <div key={i} className="flex gap-2">
            <input value={link.label} onChange={(e) => set(i, { label: e.target.value })} placeholder="Nome (ex.: Design gráfico)" className="h-9 w-40 shrink-0 rounded-lg border border-[#D0D5DD] px-3 text-sm font-normal sm:w-52" />
            <input value={link.url} onChange={(e) => set(i, { url: e.target.value })} placeholder="Link (Behance, YouTube, Instagram, Drive...)" className="h-9 min-w-0 flex-1 rounded-lg border border-[#D0D5DD] px-3 text-sm font-normal" />
            <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label="Remover link" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#D0D5DD] text-[#667085] hover:text-[#B42318]"><X size={14} /></button>
          </div>
        ))}
      </div>
      {rows.length < 10 && (
        <button type="button" onClick={() => onChange([...rows, { label: "", url: "" }])} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-[#FF2B00] hover:underline"><Plus size={12} /> Adicionar outro link</button>
      )}
    </div>
  );
}

export function Stars({ value, size = 14, onChange }: { value: number | null; size?: number; onChange?: (n: number) => void }) {
  return (
    <span className="inline-flex items-center">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" disabled={!onChange} onClick={() => onChange?.(n)} aria-label={`${n} estrela${n > 1 ? "s" : ""}`} className={`${onChange ? "cursor-pointer" : "cursor-default"} leading-none`} style={{ fontSize: size, color: value !== null && n <= Math.round(value) ? "#F79009" : "#D0D5DD" }}>
          ★
        </button>
      ))}
    </span>
  );
}
