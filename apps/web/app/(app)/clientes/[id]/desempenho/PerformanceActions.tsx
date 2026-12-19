"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { History, RefreshCw, Target, X } from "lucide-react";

const NAMES: Record<string, string> = { INSTAGRAM: "Instagram", FACEBOOK: "Facebook", GOOGLE_BUSINESS: "Google Meu Negócio", YOUTUBE: "YouTube", LINKEDIN: "LinkedIn" };
const METRIC_NAMES: Record<string, string> = { reach: "alcance", views: "visualizações", interactions: "interações", profileViews: "visitas ao perfil", linkClicks: "cliques no link", posts: "publicações", followers: "seguidores", gbp: "números (ative a Business Profile Performance API no Google Cloud)" };

/** Resume os avisos técnicos da Meta em português. */
function friendly(results: { platform: string; ok: boolean; detail: string }[]): string {
  const issues = results.filter((r) => !r.ok).map((r) => {
    const missing = Array.from(r.detail.matchAll(/(?:^|[·|]\s*)(\w+):/g)).map((m) => METRIC_NAMES[m[1]!]).filter(Boolean);
    return `${NAMES[r.platform] ?? r.platform}: a Meta não liberou ${missing.length ? missing.join(", ") : "alguns números"}`;
  });
  return issues.length ? `Atualizado. ${issues.join(". ")}. O restante foi lido normalmente.` : "Números atualizados.";
}

interface Channel { platform: string; label: string; metrics: { key: string; label: string; kind: string }[]; goals: Record<string, number>; since: string | null }

/** "Atualizar agora" e edição das metas mensais por canal. */
export function PerformanceActions({ clientId, channels }: { clientId: string; channels: Channel[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(channels.flatMap((c) => c.metrics.map((m) => [`${c.platform}:${m.key}`, c.goals[m.key] ? String(c.goals[m.key]) : ""]).concat([[`${c.platform}:__since`, c.since ?? ""]]))),
  );

  async function refresh(history = false) {
    setBusy(true); setMessage(history ? "Buscando os meses anteriores, pode levar até 1 minuto..." : null);
    const response = await fetch(`/api/clients/${clientId}/channel-performance`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ history }) });
    const body = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) return setMessage(body.error ?? "Não foi possível atualizar.");
    if (history) setMessage(`${(body.history ?? []).map((r: { detail: string }) => r.detail).join(" · ") || "Nada a recuperar."}. O total de seguidores conta a partir da primeira leitura; novos seguidores voltam até 30 dias.`);
    else setMessage(friendly(body.results ?? []));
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

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [open]);

  if (channels.length === 0) return null;
  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen(true)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm font-semibold text-[#344054]"><Target size={14} />Metas</button>
        <button type="button" disabled={busy} onClick={() => void refresh(true)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm font-semibold text-[#344054] disabled:opacity-60"><History size={14} />Buscar meses anteriores</button>
        <button type="button" disabled={busy} onClick={() => void refresh()} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#FF2B00] px-3 text-sm font-semibold text-white disabled:opacity-60"><RefreshCw size={14} className={busy ? "animate-spin" : ""} />{busy ? "Atualizando..." : "Atualizar agora"}</button>
      </div>
      {message && <p className="max-w-md text-right text-xs text-[#475467]">{message}</p>}
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
        <div role="dialog" aria-modal="true" aria-label="Metas mensais" className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-[#E4E7EC] bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-[#E4E7EC] px-5 py-3">
            <p className="text-base font-semibold text-[#101828]">Metas mensais</p>
            <button type="button" onClick={() => setOpen(false)} aria-label="Fechar" className="rounded-md p-1 text-[#667085] hover:bg-[#F2F4F7]"><X size={18} /></button>
          </div>
          <div className="overflow-y-auto px-5 py-4">
          <p className="mb-3 text-xs text-[#667085]">Meta mensal de cada número. Para seguidores, é o total que se quer atingir. Deixe vazio para não ter meta. A opção Contar a partir de ignora os números antes da data escolhida.</p>
          {channels.map((c) => (
            <div key={c.platform} className="mb-3">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-[#101828]">{c.label}</p>
                <label className="flex items-center gap-1.5 text-xs text-[#344054]">Contar a partir de
                  <input type="date" value={values[`${c.platform}:__since`] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [`${c.platform}:__since`]: e.target.value }))} className="h-8 rounded-lg border border-[#D0D5DD] px-2 text-xs" />
                </label>
              </div>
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
          </div>
          <div className="flex justify-end gap-2 border-t border-[#E4E7EC] px-5 py-3">
            <button type="button" onClick={() => setOpen(false)} className="h-9 rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm font-semibold text-[#344054]">Cancelar</button>
            <button type="button" disabled={busy} onClick={() => void saveGoals()} className="h-9 rounded-lg bg-[#FF2B00] px-3 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Salvando..." : "Salvar metas"}</button>
          </div>
        </div>
        </div>
      )}
    </div>
  );
}
