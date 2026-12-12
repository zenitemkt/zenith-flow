"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";

/** Apaga um agendamento (o post vira "cancelado" e não sai mais). */
export function CancelSocialPostButton({ postId, label }: { postId: string; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function cancel() {
    if (!window.confirm(`Apagar este agendamento?\n\n${label}\n\nEle não será mais publicado.`)) return;
    setBusy(true);
    const res = await fetch(`/api/social-posts/${postId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel" }) });
    setBusy(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      window.alert(body.error ?? "Não foi possível apagar o agendamento.");
      return;
    }
    router.refresh();
  }

  return (
    <button type="button" disabled={busy} onClick={() => void cancel()} className="inline-flex items-center gap-1 text-xs font-semibold text-[#B42318] hover:underline disabled:opacity-60">
      <Trash2 size={12} aria-hidden />
      {busy ? "Apagando..." : "Apagar"}
    </button>
  );
}
