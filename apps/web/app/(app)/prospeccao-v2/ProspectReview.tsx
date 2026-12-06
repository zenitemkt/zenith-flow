"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import { alertDialog } from "@/lib/dialogs";
import { BTN, BTN_PRIMARY, FIELD } from "../prospeccao/shared";

export interface ReviewData {
  id: string;
  decisionMaker: string | null;
  decisionMakerRole: string | null;
  decisionMakerSource: string | null;
  decisionMakerEvidence: string | null;
  diagnosis: { key: string; status: "good" | "warn" | "bad"; text: string }[];
  hook: string | null;
  enrichedAt: string | null;
  enrichError: string | null;
  preview: string;
}

const SOURCE_LABEL: Record<string, string> = { site: "site", instagram: "Instagram", receita: "Receita (sócio)", manual: "você" };
const STATUS_CLASS = { good: "bg-[#ECFDF3] text-[#027A48]", warn: "bg-[#FFFAEB] text-[#B54708]", bad: "bg-[#FEF3F2] text-[#B42318]" } as const;

/** Revisão de uma empresa "Na lista": decisor (editável), mini-diagnóstico, gancho e prévia do WhatsApp. */
export function ProspectReview({ data }: { data: ReviewData }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(data.decisionMaker ?? "");
  const [role, setRole] = useState(data.decisionMakerRole ?? "");
  const [showPreview, setShowPreview] = useState(false);

  async function enrich() {
    setBusy(true);
    const res = await fetch("/api/prospecting-v2/enrich", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [data.id] }) });
    setBusy(false);
    if (!res.ok) return void alertDialog("Não foi possível enriquecer agora.", { title: "Não enriqueceu" });
    router.refresh();
  }

  async function saveDecisionMaker() {
    setBusy(true);
    const res = await fetch(`/api/prospecting-v2/prospects/${data.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "decision_maker", name, role }) });
    const body = await res.json().catch(() => null);
    setBusy(false);
    if (!res.ok) return void alertDialog(body?.error ?? "Não foi possível salvar.", { title: "Não salvou" });
    setEditing(false);
    router.refresh();
  }

  return (
    <div className="flex min-w-[260px] max-w-[380px] flex-col gap-1.5">
      {editing ? (
        <div className="flex flex-col gap-1">
          <input className={FIELD} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Nome de quem decide" />
          <input className={FIELD} value={role} maxLength={80} onChange={(e) => setRole(e.target.value)} placeholder="Cargo (opcional)" />
          <div className="flex gap-1">
            <button type="button" disabled={busy} onClick={() => void saveDecisionMaker()} className={BTN_PRIMARY}>
              Salvar
            </button>
            <button type="button" disabled={busy} onClick={() => setEditing(false)} className={BTN}>
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <div>
          {data.decisionMaker ? (
            <p className="text-[#101828]">
              <span className="font-semibold">{data.decisionMaker}</span>
              {data.decisionMakerRole && <span className="text-[#667085]"> · {data.decisionMakerRole}</span>}
              {data.decisionMakerSource && <span className="ml-1 rounded-full bg-[#F2F4F7] px-1.5 py-0.5 text-[10px] text-[#475467]">fonte: {SOURCE_LABEL[data.decisionMakerSource] ?? data.decisionMakerSource}</span>}
            </p>
          ) : (
            <p className="text-[#98A2B3]">{data.enrichedAt ? "Decisor não encontrado" : "Ainda não enriquecida"}</p>
          )}
          {data.decisionMakerEvidence && <p className="mt-0.5 text-[11px] italic text-[#667085]">“{data.decisionMakerEvidence}”</p>}
          <button type="button" onClick={() => setEditing(true)} className="mt-0.5 text-[11px] font-semibold text-[#175CD3] hover:underline">
            {data.decisionMaker ? "Editar decisor" : "Informar decisor"}
          </button>
        </div>
      )}

      {data.diagnosis.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {data.diagnosis.map((d) => (
            <span key={d.key} className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${STATUS_CLASS[d.status]}`}>
              {d.text}
            </span>
          ))}
        </div>
      )}
      {data.hook && <p className="rounded bg-[#F9FAFB] px-2 py-1 text-[11px] text-[#344054]">Gancho: {data.hook}</p>}
      {data.enrichError && <p className="text-[11px] text-[#B42318]">{data.enrichError}</p>}

      <div className="flex flex-wrap gap-1">
        <button type="button" disabled={busy} onClick={() => void enrich()} className={BTN}>
          <Sparkles size={13} aria-hidden /> {busy ? "Enriquecendo..." : data.enrichedAt ? "Enriquecer de novo" : "Enriquecer"}
        </button>
        <button type="button" onClick={() => setShowPreview((v) => !v)} className={BTN}>
          {showPreview ? "Esconder mensagem" : "Ver mensagem"}
        </button>
      </div>
      {showPreview && <p className="whitespace-pre-wrap rounded-lg border border-[#E4E7EC] bg-white p-2 text-[11px] text-[#344054]">{data.preview}</p>}
    </div>
  );
}

/** Enriquecer as próximas empresas da lista, em lotes, até acabar (ou até a pessoa parar). */
export function EnrichAllButton({ campaignId, pending }: { campaignId: string | null; pending: number }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; found: number } | null>(null);
  const [stop, setStop] = useState(false);
  const stopRef = useRef(false);

  async function run() {
    setRunning(true);
    setStop(false);
    stopRef.current = false;
    let done = 0;
    let found = 0;
    for (let i = 0; i < 100; i++) {
      const res = await fetch("/api/prospecting-v2/enrich", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(campaignId ? { campaignId } : {}) });
      const body = (await res.json().catch(() => null)) as { done: number; found: number; remaining: number } | null;
      if (!res.ok || !body) {
        await alertDialog("O enriquecimento parou com erro. O que já foi feito ficou salvo.", { title: "Parou" });
        break;
      }
      done += body.done;
      found += body.found;
      setProgress({ done, found });
      if (body.remaining === 0 || body.done === 0 || stopRef.current || document.visibilityState === "hidden") break;
    }
    setRunning(false);
    router.refresh();
  }

  if (pending === 0 && !progress) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#E4E7EC] bg-white px-3 py-2 text-xs">
      <span className="text-[#475467]">
        {pending} empresa(s) ainda sem enriquecer. A IA olha o site, a Receita e o Instagram, acha quem decide e monta o mini-diagnóstico.
      </span>
      {running ? (
        <button
          type="button"
          disabled={stop}
          onClick={() => {
            stopRef.current = true;
            setStop(true);
          }}
          className={BTN}
        >
          {stop ? "Parando..." : "Parar"}
        </button>
      ) : (
        <button type="button" disabled={pending === 0} onClick={() => void run()} className={BTN_PRIMARY}>
          <Sparkles size={13} aria-hidden /> Enriquecer as próximas
        </button>
      )}
      {progress && (
        <span className="font-semibold text-[#027A48]">
          {progress.done} enriquecida(s), decisor achado em {progress.found}
        </span>
      )}
    </div>
  );
}
