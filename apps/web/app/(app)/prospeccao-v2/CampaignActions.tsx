"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { alertDialog, confirmDialog } from "@/lib/dialogs";
import { BTN, BTN_PRIMARY } from "../prospeccao/shared";
import { CampaignForm, type CampaignFormValues } from "./CampaignForm";

/** Buscar empresas, editar e mudar a situação de uma campanha. */
export function CampaignActions({ campaign, status, searching, hasToken }: { campaign: CampaignFormValues & { id: string }; status: string; searching: boolean; hasToken: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);

  async function call(url: string, init: RequestInit, failTitle: string) {
    setBusy(true);
    const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
    const body = await res.json().catch(() => null);
    setBusy(false);
    if (!res.ok) return void alertDialog(body?.error ?? "Não foi possível concluir.", { title: failTitle });
    router.refresh();
  }

  async function search() {
    const ok = await confirmDialog(`Vai buscar "${campaign.segment}" em ${campaign.cities.length} cidade(s), até ${campaign.maxPerSearch} empresas por cidade. Cada cidade é uma execução paga no Apify e leva alguns minutos.`, { title: "Buscar empresas?" });
    if (ok) await call(`/api/prospecting-v2/campaigns/${campaign.id}/search`, { method: "POST" }, "Não buscou");
  }

  const setStatus = (next: string) => call(`/api/prospecting-v2/campaigns/${campaign.id}`, { method: "PATCH", body: JSON.stringify({ status: next }) }, "Não atualizou");

  if (editing) return <CampaignForm initial={campaign} onDone={() => setEditing(false)} />;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {status === "active" && (
        <button type="button" disabled={busy || searching || !hasToken} onClick={() => void search()} className={BTN_PRIMARY} title={hasToken ? undefined : "Cadastre a chave do Apify em Prospecção automática → Busca"}>
          <Search size={14} aria-hidden /> {searching ? "Buscando no Google Maps..." : "Buscar empresas"}
        </button>
      )}
      <button type="button" disabled={busy} onClick={() => setEditing(true)} className={BTN}>
        Editar
      </button>
      {status === "active" && (
        <button type="button" disabled={busy} onClick={() => void setStatus("paused")} className={BTN}>
          Pausar
        </button>
      )}
      {status !== "active" && (
        <button type="button" disabled={busy} onClick={() => void setStatus("active")} className={BTN}>
          Reativar
        </button>
      )}
      {status !== "archived" && (
        <button type="button" disabled={busy} onClick={() => void setStatus("archived")} className={BTN}>
          Arquivar
        </button>
      )}
    </div>
  );
}
