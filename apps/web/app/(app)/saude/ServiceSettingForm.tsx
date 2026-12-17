"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export interface ServiceSettingValues {
  planName: string;
  monthlyCostBrl: string;
  creditBalanceUsd: string;
  monthlyBudgetUsd: string;
  spentInformedUsd: string;
  notes: string;
}

const INPUT = "h-9 w-full rounded-lg border border-[#D0D5DD] bg-white px-2.5 text-sm text-[#101828]";

export function ServiceSettingForm({ service, prepaid, initial }: { service: string; prepaid: boolean; initial: ServiceSettingValues }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof ServiceSettingValues) => (e: React.ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [k]: e.target.value }));

  async function save() {
    setBusy(true);
    setError(null);
    const response = await fetch("/api/admin/service-settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ service, ...values }) });
    setBusy(false);
    if (!response.ok) return setError(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "Não foi possível salvar.");
    setOpen(false);
    router.refresh();
  }

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs font-semibold text-[#FF2B00]">
        Editar plano e valores
      </button>
    );
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-[#EAECF0] bg-[#F9FAFB] p-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs text-[#475467]">
          Plano
          <input className={INPUT} value={values.planName} onChange={set("planName")} placeholder="Ex.: Pro" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-[#475467]">
          Custo fixo mensal (R$)
          <input className={INPUT} inputMode="decimal" value={values.monthlyCostBrl} onChange={set("monthlyCostBrl")} placeholder="0" />
        </label>
        {prepaid && (
          <label className="flex flex-col gap-1 text-xs text-[#475467]">
            Saldo atual no painel do fornecedor (US$)
            <input className={INPUT} inputMode="decimal" value={values.creditBalanceUsd} onChange={set("creditBalanceUsd")} placeholder="Ex.: 25.40" />
          </label>
        )}
        {prepaid && (
          <label className="flex flex-col gap-1 text-xs text-[#475467]">
            Gasto do mês no painel do fornecedor (US$)
            <input className={INPUT} inputMode="decimal" value={values.spentInformedUsd} onChange={set("spentInformedUsd")} placeholder="Ex.: 1.87" />
          </label>
        )}
        <label className="flex flex-col gap-1 text-xs text-[#475467]">
          Orçamento mensal (US$)
          <input className={INPUT} inputMode="decimal" value={values.monthlyBudgetUsd} onChange={set("monthlyBudgetUsd")} placeholder="Opcional" />
        </label>
      </div>
      <label className="flex flex-col gap-1 text-xs text-[#475467]">
        Observação
        <input className={INPUT} value={values.notes} onChange={set("notes")} placeholder="Opcional" />
      </label>
      {prepaid && <p className="text-xs text-[#667085]">Saldo e gasto informados hoje ganham automaticamente o consumo medido a partir de agora. Atualize quando recarregar. Abaixo de US$ 1 o sistema abre um alerta.</p>}
      {error && <p className="text-xs text-[#B42318]">{error}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => void save()} className="h-8 rounded-lg bg-[#FF2B00] px-3 text-xs font-semibold text-white disabled:opacity-50">
          {busy ? "Salvando..." : "Salvar"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="h-8 rounded-lg border border-[#D0D5DD] px-3 text-xs font-semibold text-[#344054]">
          Cancelar
        </button>
      </div>
    </div>
  );
}
