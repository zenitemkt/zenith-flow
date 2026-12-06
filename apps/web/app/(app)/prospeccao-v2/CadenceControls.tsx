"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Mail, Play } from "lucide-react";
import { alertDialog, confirmDialog } from "@/lib/dialogs";
import { BTN, BTN_PRIMARY, FIELD } from "../prospeccao/shared";

async function post(url: string, body?: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, data };
}

/** Passou do planejado do dia? Pergunta antes; o servidor só aceita além do planejado com essa confirmação. */
async function confirmBeyondPlanned(started: number, planned: number, adding: number): Promise<boolean> {
  const message =
    started >= planned
      ? `Hoje já entraram ${started} de ${planned} empresas planejadas. Adicionar mais ${adding} além do planejado?`
      : `Com essas ${adding}, hoje passa das ${planned} empresas planejadas (ficam ${started + adding}). Adicionar mesmo assim?`;
  return confirmDialog(`${message} Mande aos poucos ao longo do dia pra proteger o número.`, { title: "Além do planejado" });
}

/**
 * "Adicionar as N melhores" da lista à cadência de hoje (vão pra fila do WhatsApp). Os 25 do dia são o
 * planejado, não trava: passando, pede confirmação. "Priorizar quem tem decisor" põe essas primeiro.
 */
export function StartBestForm({
  campaigns,
  started,
  planned,
  hardCap,
  decisorAvailable,
}: {
  campaigns: { id: string; name: string }[];
  started: number;
  planned: number;
  hardCap: number;
  /** Empresas na lista com decisor, por campanha ("" = todas as ativas). */
  decisorAvailable: Record<string, number>;
}) {
  const router = useRouter();
  const max = Math.max(0, hardCap - started);
  const [campaignId, setCampaignId] = useState("");
  const [count, setCount] = useState(Math.max(1, Math.min(10, max)));
  const [preferDecisor, setPreferDecisor] = useState(true);
  const [busy, setBusy] = useState(false);
  const decisors = decisorAvailable[campaignId] ?? 0;

  async function start() {
    const beyondPlanned = started + count > planned;
    if (beyondPlanned && !(await confirmBeyondPlanned(started, planned, count))) return;
    setBusy(true);
    const { ok, data } = await post("/api/prospecting-v2/cadence", { best: count, campaignId: campaignId || undefined, beyondPlanned, preferDecisionMaker: preferDecisor });
    setBusy(false);
    if (!ok) return void alertDialog(data?.error ?? "Não foi possível adicionar.", { title: "Não adicionou" });
    const without = data.started - data.withDecisionMaker;
    if (preferDecisor && without > 0) {
      await alertDialog(`Entraram ${data.started}: ${data.withDecisionMaker} com decisor e ${without} sem (não havia mais com decisor${campaignId ? " nessa campanha" : ""}).`, { title: "Adicionadas" });
    }
    router.refresh();
  }

  if (max <= 0) return <p className="text-xs text-[#667085]">Hoje já entraram {started} empresas, o máximo do dia. Amanhã entram mais.</p>;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs font-medium text-[#344054]">
          Campanha
          <select className={`${FIELD} h-9 py-1`} value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
            <option value="">Todas as ativas</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-[#344054]">
          Quantas
          <input type="number" min={1} max={max} className={`${FIELD} h-9 w-20 py-1`} value={count} onChange={(e) => setCount(Math.max(1, Math.min(max, Number(e.target.value) || 1)))} />
        </label>
        <button type="button" disabled={busy} onClick={() => void start()} className={BTN_PRIMARY}>
          <Play size={14} aria-hidden /> {busy ? "Adicionando..." : "Adicionar as melhores"}
        </button>
      </div>
      <label className="flex items-center gap-2 text-xs text-[#344054]">
        <input type="checkbox" checked={preferDecisor} onChange={(e) => setPreferDecisor(e.target.checked)} />
        Priorizar quem tem decisor <span className="text-[#98A2B3]">({decisors} na lista)</span>
      </label>
    </div>
  );
}

/** Manda agora os e-mails do D+3 que já venceram. */
export function SendEmailsButton({ due }: { due: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function send() {
    if (!(await confirmDialog(`Enviar agora ${due} e-mail(s) do Dia 3?`, { title: "Enviar e-mails?" }))) return;
    setBusy(true);
    const { ok, data } = await post("/api/prospecting-v2/emails/send");
    setBusy(false);
    if (!ok) return void alertDialog(data?.error ?? "Não foi possível enviar.", { title: "Não enviou" });
    await alertDialog(`${data.sent} enviado(s)${data.failed ? `, ${data.failed} com falha` : ""}${data.limitReached ? ". Limite do dia atingido." : "."}`, { title: "E-mails do Dia 3" });
    router.refresh();
  }
  return (
    <button type="button" disabled={busy || due === 0} onClick={() => void send()} className={BTN}>
      <Mail size={13} aria-hidden /> {busy ? "Enviando..." : "Enviar agora"}
    </button>
  );
}

/** Ações de uma empresa na lista, conforme a etapa. */
export function ProspectStageActions({ id, stage, conversationId }: { id: string; stage: string; conversationId?: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<{ ok: boolean; data: { error?: string } | null }>) {
    setBusy(true);
    const { ok, data } = await fn();
    setBusy(false);
    if (!ok) return void alertDialog(data?.error ?? "Não foi possível atualizar.", { title: "Não atualizou" });
    router.refresh();
  }
  const patch = (action: string, extra: Record<string, unknown> = {}) => () =>
    fetch(`/api/prospecting-v2/prospects/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...extra }) }).then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => null) }));
  const notNow = (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        if (await confirmDialog("A empresa sai da sequência e volta pra lista daqui a 75 dias, com uma mensagem de retorno. Até lá, nenhuma mensagem automática.", { title: "Agora não?" })) await run(patch("not_now"));
      }}
      className={BTN}
    >
      Agora não
    </button>
  );
  const conversation = conversationId ? (
    <a href={`/conversas?c=wa:${conversationId}`} className={BTN}>
      Ver conversa
    </a>
  ) : null;

  if (stage === "novo") {
    return (
      <div className="flex flex-wrap justify-end gap-1">
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const first = await post("/api/prospecting-v2/cadence", { ids: [id] });
              // Passou do planejado do dia: confirma e manda de novo.
              if (first.ok || !first.data?.beyondPlanned) return first;
              if (!(await confirmDialog(`${first.data.error} Adicionar esta além do planejado?`, { title: "Além do planejado" }))) return { ok: true, data: null };
              return post("/api/prospecting-v2/cadence", { ids: [id], beyondPlanned: true });
            })
          }
          className={BTN}
        >
          Colocar na cadência
        </button>
        <button type="button" disabled={busy} onClick={() => void run(patch("discard"))} className={BTN}>
          Descartar
        </button>
      </div>
    );
  }
  if (stage === "descartado") {
    return (
      <button type="button" disabled={busy} onClick={() => void run(patch("restore"))} className={BTN}>
        Voltar pra lista
      </button>
    );
  }
  if (stage === "em_cadencia" || stage === "sem_resposta") {
    return (
      <div className="flex flex-wrap justify-end gap-1">
        {conversation}
        <button type="button" disabled={busy} onClick={() => void run(patch("replied"))} className={BTN}>
          Respondeu
        </button>
        {notNow}
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            if (await confirmDialog("A empresa sai da cadência e não recebe mais mensagens da V2.", { title: "Pediu pra sair?" })) await run(patch("opt_out"));
          }}
          className={BTN}
        >
          Pediu pra sair
        </button>
      </div>
    );
  }
  if (stage === "respondeu") {
    return (
      <div className="flex flex-wrap justify-end gap-1">
        {conversation}
        {notNow}
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            if (await confirmDialog("A empresa sai da V2 e não recebe mais mensagens.", { title: "Pediu pra sair?" })) await run(patch("opt_out"));
          }}
          className={BTN}
        >
          Pediu pra sair
        </button>
      </div>
    );
  }
  if (stage === "agora_nao") return conversation;
  return null;
}
