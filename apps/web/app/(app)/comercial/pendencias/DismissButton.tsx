"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** "Limpar": tira a pendência da lista (volta sozinha se a situação mudar). */
export function DismissButton({ itemKey }: { itemKey: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function dismiss() {
    setBusy(true);
    const res = await fetch("/api/commercial-pendencies/dismiss", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: itemKey }) });
    setBusy(false);
    if (res.ok) router.refresh();
  }
  return (
    <button type="button" disabled={busy} onClick={() => void dismiss()} title="Tirar da lista. Volta se o lead ou a proposta mudar." className="shrink-0 rounded-md border border-[#D0D5DD] px-2.5 py-1 text-xs font-medium text-[#475467] disabled:opacity-50">
      {busy ? "Limpando..." : "Limpar"}
    </button>
  );
}
