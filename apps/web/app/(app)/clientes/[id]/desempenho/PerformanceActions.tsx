"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, Target } from "lucide-react";

interface Channel { platform: string; label: string; metrics: { key: string; label: string; kind: string }[]; goals: Record<string, number> }

/** "Atualizar agora" e edição das metas mensais por canal. */
export function PerformanceActions({ clientId, channels }: { clientId: string; channels: Channel[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(channels.flatMap((c) => c.metrics.map((m) => [`${c.platform}:${m.key}`, c.goals[m.key] ? String(c.goals[m.key]) : ""]))),
  );

  async function refresh() {
    setBusy(true); setMessage(null);
    const response = await fetch(`/api/clients/${clientId}/channel-performance`, { method: "POST" });
    const body = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) return setMessage(body.error ?? "Não foi possível atualizar.");
    const failed = (body.results ?? []).filter((r: { ok: boolean }) => !r.ok);
    setMessage(failed.length ? `Atualizado, com avisos: ${failed.map((r: { platform: string; detail: string }) => `${r.platform} (${r.detail})`).join("; ")}` : "Números atualizados.");
    router.refresh();
  }

  async function saveGoals() {
    setBusy(true); setMessage(null);
    const goals = Object.entries(values).map(([k, v]) => { const [platform, metric] = k.split(":"); return { platform, metric, target: v ? Number(v.replace(/\D/g, "")) : null }; });
    const response = await fetch(`/api/clients/${clientId}/channel-performance`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ goals }) });
    setBusy(false);
    if (!response.ok) return setMessage("Não foi possível salvar as metas.");
    setOpen(false); setMessage("Metas salvas.");
    router.refresh();
  }

  if (channels.length === 0) return null;
  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen((o) => !o)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm font-semibold text-[#344054]"><Target size={14} />Metas</button>
        <button type="button" disabled={busy} onClick={() => void refresh()} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#FF2B00] px-3 text-sm font-semibold text-white disabled:opacity-60"><RefreshCw size={14} className={busy ? "animate-spin" : ""} />{busy ? "Atualizando..." : "Atualizar agora"}</button>
      </div>
      {message && <p className="max-w-md text-right text-xs text-[#475467]">{message}</p>}
      {open && (
        <div className="w-full max-w-xl rounded-xl border border-[#E4E7EC] bg-white p-4 shadow-sm">
          <p className="mb-3 text-xs text-[#667085]">Meta mensal de cada número. Para seguidores, é o total que se quer atingir. Deixe vazio para não ter meta.</p>
          {channels.map((c) => (
            <div key={c.platform} className="mb-3">
              <p className="mb-1 text-sm font-semibold text-[#101828]">{c.label}</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {c.metrics.map((m) => {
                  const k = `${c.platform}:${m.key}`;
                  return (
                    <label key={k} className="text-xs text-[#344054]">{m.label}
                      <input inputMode="numeric" value={values[k] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))} className="mt-1 h-8 w-full rounded-lg border border-[#D0D5DD] px-2 text-sm" />
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
          <button type="button" disabled={busy} onClick={() => void saveGoals()} className="h-9 rounded-lg bg-[#101828] px-3 text-sm font-semibold text-white disabled:opacity-60">Salvar metas</button>
        </div>
      )}
    </div>
  );
}
