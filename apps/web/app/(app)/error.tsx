"use client";

import { useEffect } from "react";

/** Erro inesperado numa tela do sistema: mostra opção de recarregar em vez da tela branca. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <div className="max-w-md rounded-xl border border-[#E4E7EC] bg-white p-6 text-center">
        <p className="text-base font-semibold text-[#101828]">Esta tela travou</p>
        <p className="mt-1 text-sm text-[#667085]">Recarregue para continuar. Nada do que já foi salvo se perde.</p>
        <div className="mt-4 flex justify-center gap-2">
          <button type="button" onClick={() => window.location.reload()} className="h-9 rounded-lg bg-[#FF2B00] px-4 text-sm font-semibold text-white">
            Recarregar
          </button>
          <button type="button" onClick={() => reset()} className="h-9 rounded-lg border border-[#D0D5DD] px-4 text-sm font-semibold text-[#344054]">
            Tentar de novo
          </button>
        </div>
        <p className="mt-4 break-words text-[11px] text-[#98A2B3]">{error.message}{error.digest ? ` (${error.digest})` : ""}</p>
      </div>
    </div>
  );
}
