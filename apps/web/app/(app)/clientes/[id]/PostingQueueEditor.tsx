"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import type { SocialPlatform } from "@zenite-mkt/db";
import { platformColor } from "@/components/ChannelSection";
import { formatSlot } from "@/lib/posting-queue-format";

type Queue = { platform: SocialPlatform; weekdays: number[]; times: string[] };

const LABEL: Record<SocialPlatform, string> = { INSTAGRAM: "Instagram", FACEBOOK: "Facebook", LINKEDIN: "LinkedIn", YOUTUBE: "YouTube", GOOGLE_BUSINESS: "Google", TIKTOK: "TikTok" };
const DAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

/** Bloco "Horários da fila" do cliente: dias e horas de cada rede conectada + próximos horários livres. */
export function PostingQueueEditor({ clientId, platforms, initialQueues, initialNext }: { clientId: string; platforms: SocialPlatform[]; initialQueues: Queue[]; initialNext: Record<string, string[]> }) {
  const [draft, setDraft] = useState<Record<string, { weekdays: number[]; times: string }>>(() =>
    Object.fromEntries(platforms.map((p) => {
      const q = initialQueues.find((x) => x.platform === p);
      return [p, { weekdays: q?.weekdays ?? [], times: q?.times.join(", ") ?? "" }];
    })),
  );
  const [next, setNext] = useState(initialNext);
  const [saved, setSaved] = useState<Queue[]>(initialQueues);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const toggleDay = (p: SocialPlatform, d: number) =>
    setDraft((prev) => ({ ...prev, [p]: { ...prev[p]!, weekdays: prev[p]!.weekdays.includes(d) ? prev[p]!.weekdays.filter((x) => x !== d) : [...prev[p]!.weekdays, d] } }));

  async function save() {
    setBusy(true);
    setMessage(null);
    const queues = platforms.map((p) => ({
      platform: p,
      weekdays: draft[p]!.weekdays,
      times: draft[p]!.times.split(/[,;\s]+/).filter(Boolean).map((t) => (/^\d{1,2}$/.test(t) ? `${t.padStart(2, "0")}:00` : /^\d:\d\d$/.test(t) ? `0${t}` : t.replace(/h$/i, ":00"))),
    }));
    const res = await fetch(`/api/clients/${clientId}/posting-queue`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ queues }) });
    const data = await res.json().catch(() => null);
    setBusy(false);
    if (!res.ok || !data) return setMessage(data?.error ?? "Não consegui salvar a fila.");
    setSaved(data.queues);
    setNext(data.next);
    setDraft(Object.fromEntries(platforms.map((p) => {
      const q = (data.queues as Queue[]).find((x) => x.platform === p);
      return [p, { weekdays: q?.weekdays ?? [], times: q?.times.join(", ") ?? "" }];
    })));
    setMessage("Fila salva.");
  }

  return (
    // Fechado por padrão: a fila só é ligada depois de validar os melhores horários do cliente.
    <details className="group mt-4 border-t border-[#EEF0F3] pt-4">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-[#101828]">
        <ChevronRight size={16} className="text-[#667085] transition-transform group-open:rotate-90" aria-hidden />
        Horários da fila
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${saved.length ? "bg-[#DCFCE7] text-[#166534]" : "bg-[#F2F4F7] text-[#667085]"}`}>
          {saved.length ? `Ativa em ${saved.length} ${saved.length === 1 ? "rede" : "redes"}` : "Desligada"}
        </span>
      </summary>
      <p className="mb-3 mt-2 text-xs text-[#667085]">
        Dias e horas fixos de cada rede (horário de Brasília). Com a fila cadastrada, o formulário de publicação ganha o botão &quot;Adicionar à fila&quot;, que agenda no próximo horário sem post daquela rede.
      </p>
      <div className="flex flex-col gap-3">
        {platforms.map((p) => {
          const d = draft[p]!;
          const active = saved.some((q) => q.platform === p);
          const slots = next[p] ?? [];
          return (
            <div key={p} className="rounded-lg border border-[#EEF0F3] p-3" style={{ borderLeft: `4px solid ${platformColor(p)}` }}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-20 text-sm font-semibold text-[#101828]">{LABEL[p]}</span>
                <div className="flex flex-wrap gap-1">
                  {DAYS.map((label, i) => {
                    const on = d.weekdays.includes(i);
                    return (
                      <button key={i} type="button" aria-pressed={on} onClick={() => toggleDay(p, i)} className={`h-8 rounded-md border px-2 text-xs font-medium ${on ? "text-white" : "border-[#D0D5DD] bg-white text-[#344054]"}`} style={on ? { backgroundColor: platformColor(p), borderColor: platformColor(p) } : undefined}>
                        {label}
                      </button>
                    );
                  })}
                </div>
                <input
                  value={d.times}
                  onChange={(e) => setDraft((prev) => ({ ...prev, [p]: { ...prev[p]!, times: e.target.value } }))}
                  placeholder="11:00, 18:00"
                  aria-label={`Horas da fila do ${LABEL[p]}`}
                  className="h-8 min-w-[140px] flex-1 rounded-md border border-[#D0D5DD] bg-white px-2 text-sm text-[#101828] outline-none focus:border-[#FF2B00]"
                />
              </div>
              {active && (
                <p className="mt-2 text-xs text-[#667085]">
                  {slots.length ? <>Próximos horários livres: {slots.map(formatSlot).join(" · ")}</> : <span className="text-[#B42318]">Nenhum horário livre nos próximos 30 dias.</span>}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button type="button" disabled={busy} onClick={() => void save()} className="h-9 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-60" style={{ backgroundColor: "#FF2B00" }}>
          {busy ? "Salvando..." : "Salvar fila"}
        </button>
        {message && <span className="text-xs text-[#667085]">{message}</span>}
      </div>
    </details>
  );
}
