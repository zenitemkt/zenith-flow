import type { OverallScoreResult } from "@/lib/competitor-overall-score";

const fmt = (v: number) => Math.round(v).toLocaleString("pt-BR");

/** Memorial de cálculo da nota geral: botão "?" que abre o detalhamento (sem JS, via <details>). */
export function ScoreExplainer({ result }: { result: OverallScoreResult }) {
  if (result.score === null) return null;
  return (
    <details className="ml-2 mt-1.5 inline-block align-middle">
      <summary aria-label="Como a nota foi calculada" title="Como a nota foi calculada" className="flex h-5 w-5 cursor-pointer list-none items-center justify-center rounded-full border border-[#D0D5DD] text-[11px] font-semibold text-[#667085] hover:border-[#FF2B00] hover:text-[#FF2B00] [&::-webkit-details-marker]:hidden">?</summary>
      <div className="mt-2 w-72 rounded-lg border border-[#E4E7EC] bg-white p-3 text-left text-xs font-normal text-[#475467] shadow-sm">
        <p className="mb-2 font-semibold text-[#101828]">Memorial de cálculo</p>
        <ul className="space-y-2">
          {result.parts.map((part) => (
            <li key={part.label}>
              <div className="flex justify-between gap-2 font-medium text-[#101828]"><span>{part.label}</span><span>{fmt(part.value)}</span></div>
              <p className="mt-0.5 text-[11px] leading-snug text-[#667085]">{part.detail}</p>
            </li>
          ))}
        </ul>
        <p className="mt-3 border-t border-[#EEF0F3] pt-2 text-[11px] leading-snug">
          Nota geral = média de {result.parts.length} canal{result.parts.length === 1 ? "" : "is"}: ({result.parts.map((p) => fmt(p.value)).join(" + ")}) ÷ {result.parts.length} = <b className="text-[#101828]">{result.score}</b>
        </p>
        {result.missing.length > 0 && <p className="mt-1 text-[11px] text-[#98A2B3]">Fora do cálculo (sem dado): {result.missing.join(", ")}.</p>}
      </div>
    </details>
  );
}
