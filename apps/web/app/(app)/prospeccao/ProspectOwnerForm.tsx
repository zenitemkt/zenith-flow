"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Pencil, Search, UserRound } from "lucide-react";
import { alertDialog } from "@/lib/dialogs";
import { BTN, FIELD, formatPhone, postJson } from "./shared";

interface Owner {
  cnpj: string | null;
  ownerName: string | null;
  ownerPhone: string | null;
  ownerEmail: string | null;
}

const phoneInput = (digits: string | null) => (digits ? formatPhone(digits) : "");

/**
 * Dados do proprietário (nome, WhatsApp, e-mail e CNPJ), digitados à mão a partir da consulta do CNPJ.
 * Começa aberto quando ainda não tem nada preenchido (`startOpen`), pra agilizar a rotina do dia.
 */
export function ProspectOwnerForm({ id, companyName, city, owner, startOpen = false }: { id: string; companyName: string; city: string; owner: Owner; startOpen?: boolean }) {
  const router = useRouter();
  const filled = Boolean(owner.ownerName || owner.ownerPhone || owner.ownerEmail || owner.cnpj);
  const [open, setOpen] = useState(startOpen && !filled);
  const [form, setForm] = useState({ cnpj: owner.cnpj ?? "", ownerName: owner.ownerName ?? "", ownerPhone: phoneInput(owner.ownerPhone), ownerEmail: owner.ownerEmail ?? "" });
  const [busy, setBusy] = useState(false);
  const set = (field: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const googleCnpj = `https://www.google.com/search?q=${encodeURIComponent(`CNPJ ${companyName} ${city.split(",")[0]}`)}`;

  async function save() {
    setBusy(true);
    const { ok, data } = await postJson(`/api/prospecting/${id}`, { action: "owner", owner: form }, "PATCH");
    setBusy(false);
    if (!ok) return void alertDialog(String(data?.error ?? "Não foi possível salvar."), { title: "Não salvou" });
    setOpen(false);
    router.refresh();
  }

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {filled ? (
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[#344054]">
            <UserRound size={13} className="text-[#667085]" aria-hidden />
            <span className="font-medium">{owner.ownerName || "Proprietário"}</span>
            {owner.ownerPhone && <span>{formatPhone(owner.ownerPhone)}</span>}
            {owner.ownerEmail && <span className="text-[#667085]">{owner.ownerEmail}</span>}
            {owner.cnpj && <span className="text-[#98A2B3]">CNPJ {owner.cnpj}</span>}
          </span>
        ) : (
          <span className="text-[#98A2B3]">Sem dados do proprietário</span>
        )}
        <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1 font-semibold text-[#FF2B00] hover:underline">
          <Pencil size={12} aria-hidden /> {filled ? "Editar" : "Preencher proprietário"}
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-[#EAECF0] bg-[#F9FAFB] p-3">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <input value={form.cnpj} onChange={set("cnpj")} placeholder="CNPJ" inputMode="numeric" className={FIELD} aria-label="CNPJ" />
        <input value={form.ownerName} onChange={set("ownerName")} placeholder="Nome do proprietário" className={FIELD} aria-label="Nome do proprietário" />
        <input value={form.ownerPhone} onChange={set("ownerPhone")} placeholder="WhatsApp (19) 99999-8888" inputMode="tel" className={FIELD} aria-label="WhatsApp do proprietário" />
        <input value={form.ownerEmail} onChange={set("ownerEmail")} placeholder="E-mail do proprietário" inputMode="email" className={FIELD} aria-label="E-mail do proprietário" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a href={googleCnpj} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] font-medium text-[#475467] hover:underline">
          <Search size={12} aria-hidden /> Achar o CNPJ no Google
        </a>
        <div className="flex gap-1.5">
          <button type="button" onClick={() => setOpen(false)} className={BTN}>
            Cancelar
          </button>
          <button type="button" disabled={busy} onClick={() => void save()} className={`${BTN} border-[#FF2B00] bg-[#FF2B00] text-white hover:bg-[#E62700]`}>
            <Check size={13} aria-hidden /> {busy ? "Salvando..." : "Salvar"}
          </button>
        </div>
      </div>
    </div>
  );
}
