"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ListPlus, X } from "lucide-react";
import { alertDialog } from "@/lib/dialogs";
import type { ProspectingConfig } from "@/lib/prospecting/config";
import { BTN, BTN_PRIMARY, FIELD, LABEL, postJson } from "./shared";

/** "Montar rotina do dia" (até o tamanho configurado) ou "Adicionar mais 10" quando já está cheia. */
export function RoutineFillButton({ count, size, segment }: { count: number; size: number; segment: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const full = count >= size;

  async function fill() {
    setBusy(true);
    const { ok, data } = await postJson("/api/prospecting/routine", { segment, extra: full ? 10 : 0 });
    setBusy(false);
    if (!ok) return void alertDialog(String(data?.error ?? "Não foi possível montar a rotina."), { title: "Não montou" });
    if (data?.added === 0) return void alertDialog(`Nenhuma empresa nova${segment ? ` em ${segment}` : ""} pra entrar na rotina. Faça uma nova busca.`, { title: "Sem empresas" });
    router.refresh();
  }

  return (
    <button type="button" disabled={busy} onClick={() => void fill()} className={full ? BTN : BTN_PRIMARY}>
      <ListPlus size={14} aria-hidden /> {busy ? "Montando..." : full ? "Adicionar mais 10" : count ? `Completar rotina (${size - count})` : `Montar rotina do dia (${size})`}
    </button>
  );
}

export function RemoveFromRoutineButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function remove() {
    setBusy(true);
    const { ok, data } = await postJson(`/api/prospecting/${id}`, { action: "unroutine" }, "PATCH");
    setBusy(false);
    if (!ok) return void alertDialog(String(data?.error ?? "Não foi possível tirar da rotina."), { title: "Não tirou" });
    router.refresh();
  }
  return (
    <button type="button" disabled={busy} onClick={() => void remove()} title="Tirar da rotina de hoje" aria-label="Tirar da rotina de hoje" className="rounded-md p-1 text-[#98A2B3] hover:bg-[#F2F4F7] hover:text-[#475467] disabled:opacity-60">
      <X size={14} aria-hidden />
    </button>
  );
}

/** Tamanho da rotina e limites diários de envio. */
export function RoutineLimitsForm({ config }: { config: ProspectingConfig }) {
  const router = useRouter();
  const [routineSize, setRoutineSize] = useState(config.routineSize);
  const [limits, setLimits] = useState(config.dailyLimits);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const { ok, data } = await postJson("/api/prospecting/settings", { config: { ...config, routineSize, dailyLimits: limits } }, "PUT");
    setBusy(false);
    if (!ok) return void alertDialog(String(data?.error ?? "Não foi possível salvar."), { title: "Não salvou" });
    router.refresh();
  }

  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
      <label className={LABEL}>
        Empresas por dia na rotina
        <input type="number" min={1} max={100} value={routineSize} onChange={(e) => setRoutineSize(Number(e.target.value))} className={FIELD} />
      </label>
      <label className={LABEL}>
        Mensagens de WhatsApp por dia
        <input type="number" min={0} max={200} value={limits.whatsapp} onChange={(e) => setLimits({ ...limits, whatsapp: Number(e.target.value) })} className={FIELD} />
      </label>
      <label className={LABEL}>
        E-mails por dia
        <input type="number" min={0} max={500} value={limits.email} onChange={(e) => setLimits({ ...limits, email: Number(e.target.value) })} className={FIELD} />
      </label>
      <button type="button" disabled={busy} onClick={() => void save()} className={BTN_PRIMARY}>
        {busy ? "Salvando..." : "Salvar"}
      </button>
      <p className="text-[11px] text-[#98A2B3] sm:col-span-4">
        No WhatsApp contam recepção e proprietário (30 empresas com os dois = 60 mensagens). O plano grátis do Resend permite 100 e-mails por dia.
      </p>
    </div>
  );
}
