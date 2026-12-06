"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { alertDialog } from "@/lib/dialogs";
import { BTN, BTN_PRIMARY, FIELD, LABEL } from "../prospeccao/shared";

export interface CampaignFormValues {
  id?: string;
  name: string;
  segment: string;
  cities: string[];
  offer: string;
  maxPerSearch: number;
}

/** Sugestões de nicho com oferta da época (o usuário pode trocar tudo). */
const PRESETS: { label: string; values: Omit<CampaignFormValues, "cities" | "maxPerSearch"> }[] = [
  { label: "Escolinhas · Matrículas 2027", values: { name: "Escolinhas · Matrículas 2027", segment: "escola infantil", offer: "uma campanha de matrículas 2027 para encher as turmas antes de fevereiro" } },
  { label: "Academias · Ano novo", values: { name: "Academias · Ano novo", segment: "academia", offer: "uma campanha de Ano Novo para captar quem começa o ano querendo treinar" } },
  { label: "Estética · Verão", values: { name: "Clínicas de estética · Verão", segment: "clínica de estética", offer: "uma campanha de Verão para lotar a agenda de procedimentos na temporada" } },
];

const EMPTY: CampaignFormValues = { name: "", segment: "", cities: [], offer: "", maxPerSearch: 40 };

/** Cria ou edita uma campanha (nicho + cidades + oferta). */
export function CampaignForm({ initial, onDone }: { initial?: CampaignFormValues; onDone?: () => void }) {
  const router = useRouter();
  const [values, setValues] = useState<CampaignFormValues>(initial ?? EMPTY);
  const [citiesText, setCitiesText] = useState((initial?.cities ?? []).join("\n"));
  const [busy, setBusy] = useState(false);
  const editing = Boolean(initial?.id);

  async function save() {
    setBusy(true);
    const payload = { name: values.name, segment: values.segment, cities: citiesText, offer: values.offer, maxPerSearch: values.maxPerSearch };
    const res = await fetch(editing ? `/api/prospecting-v2/campaigns/${initial!.id}` : "/api/prospecting-v2/campaigns", {
      method: editing ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => null);
    setBusy(false);
    if (!res.ok) return void alertDialog(body?.error ?? "Não foi possível salvar a campanha.", { title: "Não salvou" });
    if (!editing) {
      setValues(EMPTY);
      setCitiesText("");
    }
    onDone?.();
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      {!editing && (
        <div className="flex flex-wrap gap-1.5">
          <span className="self-center text-[11px] text-[#667085]">Sugestões:</span>
          {PRESETS.map((p) => (
            <button key={p.label} type="button" className={BTN} onClick={() => setValues((v) => ({ ...v, ...p.values }))}>
              {p.label}
            </button>
          ))}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={LABEL}>
          Nome da campanha
          <input className={FIELD} value={values.name} maxLength={80} onChange={(e) => setValues({ ...values, name: e.target.value })} placeholder="Escolinhas · Matrículas 2027" />
        </label>
        <label className={LABEL}>
          Nicho (o que buscar no Google Maps)
          <input className={FIELD} value={values.segment} maxLength={80} onChange={(e) => setValues({ ...values, segment: e.target.value })} placeholder="escola infantil" />
        </label>
      </div>
      <label className={LABEL}>
        Oferta da campanha
        <textarea className={`${FIELD} min-h-[64px]`} value={values.offer} maxLength={300} onChange={(e) => setValues({ ...values, offer: e.target.value })} placeholder="uma campanha de matrículas 2027 para encher as turmas antes de fevereiro" />
        <span className="font-normal text-[#667085]">Escreva como completa a frase “Pensei numa ideia para a {"{empresa}"}: ___”. Entra nas mensagens como {"{oferta}"}.</span>
      </label>
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <label className={LABEL}>
          Cidades (uma por linha, até 6)
          <textarea className={`${FIELD} min-h-[88px]`} value={citiesText} onChange={(e) => setCitiesText(e.target.value)} placeholder={"Americana, SP\nSanta Bárbara d'Oeste, SP\nNova Odessa, SP"} />
        </label>
        <label className={LABEL}>
          Empresas por cidade
          <input type="number" min={5} max={100} className={FIELD} value={values.maxPerSearch} onChange={(e) => setValues({ ...values, maxPerSearch: Number(e.target.value) })} />
          <span className="font-normal text-[#667085]">Cada cidade é uma busca paga no Apify.</span>
        </label>
      </div>
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => void save()} className={BTN_PRIMARY}>
          {busy ? "Salvando..." : editing ? "Salvar alterações" : "Criar campanha"}
        </button>
        {editing && (
          <button type="button" disabled={busy} onClick={onDone} className={BTN}>
            Cancelar
          </button>
        )}
      </div>
    </div>
  );
}
