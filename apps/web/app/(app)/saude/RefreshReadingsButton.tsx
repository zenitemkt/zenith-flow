"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";

/** Força nova leitura dos fornecedores e mostra que está carregando (pode levar até ~15 s). */
export function RefreshReadingsButton({ readAt }: { readAt: string | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const time = readAt ? new Date(readAt).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }) : null;
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={pending}
        onClick={() => startTransition(() => router.replace(`/saude?atualizar=1&t=${Date.now()}`, { scroll: false }))}
        className="flex h-9 items-center gap-2 rounded-lg border border-[#D0D5DD] px-3 text-sm font-semibold text-[#344054] disabled:opacity-60"
      >
        <RefreshCw size={14} className={pending ? "animate-spin" : ""} aria-hidden />
        {pending ? "Atualizando leituras..." : "Atualizar leituras"}
      </button>
      <span className="text-xs text-[#667085]">{pending ? "Consultando os fornecedores, pode levar alguns segundos." : time ? `Última leitura às ${time}` : ""}</span>
    </div>
  );
}
