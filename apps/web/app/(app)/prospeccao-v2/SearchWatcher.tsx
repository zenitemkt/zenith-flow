"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

/** Enquanto houver busca no Apify, importa o que terminar e atualiza a tela (em qualquer aba). */
export function SearchWatcher() {
  const router = useRouter();
  const [summary, setSummary] = useState<string | null>(null);
  useEffect(() => {
    let created = 0;
    let skipped = 0;
    const timer = setInterval(async () => {
      const res = await fetch("/api/prospecting-v2/search/check", { method: "POST" });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body) return;
      created += body.created ?? 0;
      skipped += body.skipped ?? 0;
      if (body.created > 0 || body.pending === 0) router.refresh();
      if (body.pending === 0) {
        clearInterval(timer);
        setSummary(`Busca concluída: ${created} empresa(s) nova(s), ${skipped} repetida(s), já abordada(s) ou sem contato.`);
      }
    }, 15_000);
    return () => clearInterval(timer);
  }, [router]);
  return summary ? <p className="rounded-lg bg-[#ECFDF3] px-3 py-2 text-xs font-medium text-[#027A48]">{summary}</p> : (
    <p className="rounded-lg bg-[#FFF4ED] px-3 py-2 text-xs text-[#C4320A]">Buscando no Google Maps... Pode sair da página: as empresas entram na lista quando você voltar.</p>
  );
}
