"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { alertDialog } from "@/lib/dialogs";
import { DEFAULT_TEXTS, TEXT_LIMITS, type TextKey } from "@/lib/prospecting-v2/cadence";
import { BTN, BTN_PRIMARY, FIELD, LABEL } from "../prospeccao/shared";

const FIELDS: { key: TextKey; label: string; rows: number }[] = [
  { key: "whatsappBody", label: "Dia 0 · WhatsApp", rows: 4 },
  { key: "directBody", label: "Dia 1 · Direct do Instagram", rows: 3 },
  { key: "emailSubject", label: "Dia 3 · Assunto do e-mail", rows: 1 },
  { key: "emailBody", label: "Dia 3 · E-mail", rows: 8 },
  { key: "lastTouchBody", label: "Dia 7 · Último toque no WhatsApp", rows: 3 },
];

/** Textos de cada etapa da cadência da campanha. Vazio volta ao texto padrão. */
export function CampaignTexts({ campaignId, initial }: { campaignId: string; initial: Partial<Record<TextKey, string | null>> }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<TextKey, string>>(() => Object.fromEntries(FIELDS.map((f) => [f.key, initial[f.key] ?? DEFAULT_TEXTS[f.key]])) as Record<TextKey, string>);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    // Igual ao padrão é gravado como nulo: melhorias futuras do texto padrão chegam sozinhas.
    const body = Object.fromEntries(FIELDS.map((f) => [f.key, values[f.key].trim() === DEFAULT_TEXTS[f.key] ? null : values[f.key]]));
    const res = await fetch(`/api/prospecting-v2/campaigns/${campaignId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    setBusy(false);
    if (!res.ok) return void alertDialog(data?.error ?? "Não foi possível salvar.", { title: "Não salvou" });
    setOpen(false);
    router.refresh();
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={BTN}>
        Mensagens
      </button>
    );
  }
  return (
    <div className="mt-2 flex w-full flex-col gap-3 rounded-lg border border-[#E4E7EC] bg-[#F9FAFB] p-3">
      <p className="text-[11px] text-[#667085]">
        Variáveis: <code>{"{nome}"}</code> (some quando não sabemos o nome), <code>{"{empresa}"}</code>, <code>{"{cidade}"}</code>, <code>{"{nicho}"}</code>, <code>{"{oferta}"}</code>, <code>{"{agencia}"}</code>, <code>{"{gancho}"}</code> (frase da IA; sem ela a linha some), <code>{"{diagnostico}"}</code> (pontos a melhorar; sem eles o parágrafo some).
      </p>
      {FIELDS.map((f) => (
        <label key={f.key} className={LABEL}>
          <span className="flex items-center justify-between">
            {f.label}
            <button type="button" className="text-[11px] font-normal text-[#175CD3] hover:underline" onClick={() => setValues({ ...values, [f.key]: DEFAULT_TEXTS[f.key] })}>
              Usar padrão
            </button>
          </span>
          {f.rows === 1 ? (
            <input className={FIELD} value={values[f.key]} maxLength={TEXT_LIMITS[f.key]} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
          ) : (
            <textarea className={FIELD} rows={f.rows} value={values[f.key]} maxLength={TEXT_LIMITS[f.key]} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
          )}
        </label>
      ))}
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => void save()} className={BTN_PRIMARY}>
          {busy ? "Salvando..." : "Salvar mensagens"}
        </button>
        <button type="button" disabled={busy} onClick={() => setOpen(false)} className={BTN}>
          Cancelar
        </button>
      </div>
    </div>
  );
}
