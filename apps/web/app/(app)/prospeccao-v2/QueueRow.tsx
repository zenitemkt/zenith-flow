"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, ExternalLink, Instagram, MessageCircle, SkipForward } from "lucide-react";
import { alertDialog } from "@/lib/dialogs";
import { buildWhatsappLink } from "@/lib/whatsapp";
import { BTN, BTN_PRIMARY, FIELD, formatPhone, isMobile } from "../prospeccao/shared";

export interface QueueRowData {
  id: string;
  step: "whatsapp" | "direct" | "last_touch";
  late: boolean;
  dueDay: string;
  name: string;
  city: string;
  campaign: string;
  phone: string | null;
  instagram: string | null;
  mapsUrl: string | null;
  text: string;
}

async function patch(id: string, body: Record<string, unknown>) {
  const res = await fetch(`/api/prospecting-v2/prospects/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  return res.ok ? null : (data?.error ?? "Não foi possível atualizar.");
}

/** Uma linha da fila: abrir (copia o texto), "✓ Enviado" ou "Pular". */
export function QueueRow({ item }: { item: QueueRowData }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false);
  const [handle, setHandle] = useState("");

  async function copy() {
    await navigator.clipboard.writeText(item.text).catch(() => null);
  }

  async function open() {
    await copy();
    const url = item.step === "direct" ? `https://ig.me/m/${item.instagram}` : buildWhatsappLink(item.phone!, item.text);
    window.open(url, "_blank", "noopener,noreferrer");
    setOpened(true);
  }

  async function act(body: Record<string, unknown>, failTitle = "Não atualizou") {
    setBusy(true);
    const error = await patch(item.id, body);
    setBusy(false);
    if (error) return void alertDialog(error, { title: failTitle });
    router.refresh();
  }

  const needsInstagram = item.step === "direct" && !item.instagram;
  const canOpen = item.step === "direct" ? Boolean(item.instagram) : Boolean(item.phone);
  const search = `https://www.google.com/search?q=${encodeURIComponent(`instagram ${item.name} ${item.city.split(",")[0]}`)}`;

  return (
    <li className={`flex flex-col gap-2 rounded-xl border bg-white p-3 ${item.late ? "border-[#FEC84B]" : "border-[#E4E7EC]"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-[#101828]">
            {item.mapsUrl ? (
              <a href={item.mapsUrl} target="_blank" rel="noreferrer" className="hover:underline">
                {item.name}
              </a>
            ) : (
              item.name
            )}
          </p>
          <p className="text-[11px] text-[#667085]">
            {item.campaign} · {item.city.split(",")[0]}
            {item.step !== "direct" && item.phone && ` · ${formatPhone(item.phone)}`}
            {item.step === "direct" && item.instagram && ` · @${item.instagram}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          {item.late && <span className="rounded-full bg-[#FFFAEB] px-2 py-0.5 text-[10px] font-semibold text-[#B54708]">Atrasado</span>}
          {item.step !== "direct" && item.phone && !isMobile(item.phone) && (
            <span className="rounded-full bg-[#F2F4F7] px-2 py-0.5 text-[10px] font-semibold text-[#475467]" title="Telefone fixo pode ter WhatsApp Business. Se não tiver, use Pular.">
              Fixo
            </span>
          )}
        </div>
      </div>

      <p className="whitespace-pre-wrap rounded-lg bg-[#F9FAFB] px-3 py-2 text-xs text-[#344054]">{item.text}</p>

      {needsInstagram && (
        <div className="flex flex-wrap items-center gap-1.5">
          <a href={search} target="_blank" rel="noreferrer" className={BTN}>
            <ExternalLink size={13} aria-hidden /> Procurar o Instagram
          </a>
          <input className={`${FIELD} h-8 max-w-[220px] py-1 text-xs`} placeholder="@perfil ou link" value={handle} onChange={(e) => setHandle(e.target.value)} />
          <button type="button" disabled={busy || !handle.trim()} onClick={() => void act({ action: "instagram", value: handle }, "Não salvou")} className={BTN}>
            Salvar
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {canOpen && (
          <button type="button" disabled={busy} onClick={() => void open()} className={BTN_PRIMARY}>
            {item.step === "direct" ? <Instagram size={14} aria-hidden /> : <MessageCircle size={14} aria-hidden />}
            {item.step === "direct" ? "Abrir Direct" : "Abrir WhatsApp"}
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => void copy()} className={BTN} title="Copiar o texto">
          <Copy size={13} aria-hidden /> Copiar
        </button>
        <button type="button" disabled={busy} onClick={() => void act({ action: "step", step: item.step, result: "sent" })} className={`${BTN} ${opened ? "border-[#12B76A] text-[#027A48]" : ""}`}>
          <Check size={13} aria-hidden /> Enviado
        </button>
        <button type="button" disabled={busy} onClick={() => void act({ action: "step", step: item.step, result: "skip" })} className={BTN} title={item.step === "direct" ? "Sem Instagram ou perfil fechado: segue para o e-mail" : "Sem WhatsApp: segue para a próxima etapa"}>
          <SkipForward size={13} aria-hidden /> Pular
        </button>
        <button type="button" disabled={busy} onClick={() => void act({ action: "replied" })} className={BTN} title="Já respondeu por algum canal: sai da fila">
          Respondeu
        </button>
      </div>
      {item.step === "direct" && <p className="text-[11px] text-[#667085]">O Direct abre com o texto copiado: cole (Ctrl+V), envie e volte aqui pra marcar.</p>}
    </li>
  );
}
