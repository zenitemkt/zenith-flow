"use client";

import { CopyPlus, Save, Trash2 } from "lucide-react";
import type { ProspectTemplateData } from "@/lib/prospecting/templates";
import type { useTemplateEditor } from "./useTemplateEditor";
import { BTN, FIELD, LABEL } from "./shared";

/** Escolha do modelo + nome/nicho + disquete (salvar), salvar como novo e excluir. */
export function TemplateHeader({ editor, templates, niches }: { editor: ReturnType<typeof useTemplateEditor>; templates: ProspectTemplateData[]; niches: string[] }) {
  const { draft, update, select, save, remove, busy, dirty, isDefault } = editor;
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={LABEL}>
          Modelo
          <select value={draft.id} onChange={(e) => void select(e.target.value)} className={FIELD}>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.segment ? ` · ${t.segment}` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL}>
          Nome do modelo
          <input value={isDefault ? "" : draft.name} onChange={(e) => update({ name: e.target.value })} placeholder={isDefault ? "Dê um nome pra salvar (ex.: Escolinhas)" : "Nome"} className={FIELD} />
        </label>
        <label className={LABEL}>
          Nicho (vem selecionado nele)
          <input list="prospect-niches" value={draft.segment ?? ""} onChange={(e) => update({ segment: e.target.value || null })} placeholder="Qualquer nicho" className={FIELD} />
          <datalist id="prospect-niches">
            {niches.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {!isDefault && (
          <button type="button" disabled={busy || !dirty} onClick={() => void save(false)} className={`${BTN} ${dirty ? "border-[#FF2B00] text-[#C4320A]" : ""}`} title="Salvar este modelo">
            <Save size={14} aria-hidden /> {busy ? "Salvando..." : "Salvar"}
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => void save(true)} className={`${BTN} ${isDefault && dirty ? "border-[#FF2B00] text-[#C4320A]" : ""}`} title="Salvar como um modelo novo">
          {isDefault ? <Save size={14} aria-hidden /> : <CopyPlus size={14} aria-hidden />} Salvar como novo
        </button>
        {!isDefault && (
          <button type="button" disabled={busy} onClick={() => void remove()} className={`${BTN} text-[#B42318]`} title="Excluir modelo">
            <Trash2 size={14} aria-hidden /> Excluir
          </button>
        )}
        {dirty && <span className="text-[11px] text-[#B54708]">Alterações não salvas{isDefault ? ": o Padrão vale só nesta tela até você salvar como novo." : "."}</span>}
      </div>
    </div>
  );
}
