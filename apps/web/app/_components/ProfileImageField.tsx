"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

/** Foto redonda com "Trocar" / "Remover" (e um atalho opcional de imagem pronta). */
export function ProfileImageField({ endpoint, currentUrl, fallback, presetLabel, preset }: { endpoint: string; currentUrl: string | null; fallback: string; presetLabel?: string; preset?: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(init: RequestInit) {
    setBusy(true); setError(null);
    const res = await fetch(endpoint, init);
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Não foi possível salvar a imagem.");
    router.refresh();
  }

  function upload(file: File) {
    const form = new FormData();
    form.append("file", file);
    void run({ method: "POST", body: form });
  }

  return (
    <div className="flex flex-wrap items-center gap-4">
      {currentUrl ? (
        <img src={currentUrl} alt="" className="h-16 w-16 rounded-full object-cover" />
      ) : (
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[#FFF1EC] text-lg font-semibold text-[#FF2B00]">{fallback}</span>
      )}
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => input.current?.click()} className="h-9 rounded-lg border border-[#D0D5DD] px-3 text-sm font-semibold text-[#344054] disabled:opacity-60 dark:text-white">{busy ? "Enviando..." : currentUrl ? "Trocar imagem" : "Enviar imagem"}</button>
          {preset && <button type="button" disabled={busy} onClick={() => void run({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ preset }) })} className="h-9 rounded-lg border border-[#D0D5DD] px-3 text-sm font-semibold text-[#344054] disabled:opacity-60 dark:text-white">{presetLabel}</button>}
          {currentUrl && <button type="button" disabled={busy} onClick={() => void run({ method: "DELETE" })} className="h-9 rounded-lg px-3 text-sm font-semibold text-[#B42318] disabled:opacity-60">Remover</button>}
        </div>
        <p className="text-xs text-[#667085] dark:text-[#AEB4C5]">PNG, JPG, WEBP ou GIF, até 5MB. Quadrada fica melhor.</p>
        {error && <p className="text-xs text-[#B42318]">{error}</p>}
      </div>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ""; }} />
    </div>
  );
}

/** Campo de nome com botão Salvar. */
export function NameField({ label, endpoint, initial }: { label: string; endpoint: string; initial: string }) {
  const router = useRouter();
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save() {
    setBusy(true); setMsg(null);
    const res = await fetch(endpoint, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    setMsg(res.ok ? { ok: true, text: "Salvo." } : { ok: false, text: body.error ?? "Não foi possível salvar." });
    if (res.ok) router.refresh();
  }

  return (
    <div className="flex flex-col gap-1">
      <label className="text-xs font-semibold text-[#344054] dark:text-white">{label}</label>
      <div className="flex flex-wrap gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className="h-9 min-w-[240px] flex-1 rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm dark:bg-transparent dark:text-white" />
        <button type="button" disabled={busy || name.trim() === initial} onClick={() => void save()} className="h-9 rounded-lg bg-[#FF2B00] px-4 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Salvando..." : "Salvar"}</button>
      </div>
      {msg && <p className={`text-xs ${msg.ok ? "text-[#067647]" : "text-[#B42318]"}`}>{msg.text}</p>}
    </div>
  );
}
