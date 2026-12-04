"use client";

/** Rótulo "Informações de IA" da Meta (Instagram e Facebook). Desmarcado por padrão. */
export function AiLabelToggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-3">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} className="mt-1" />
      <span>
        <span className="block text-sm font-medium text-[#101828]">Adicionar rótulo de IA</span>
        <span className="block text-xs text-[#667085]">Obrigatório para fotos e vídeos realistas criados ou alterados com IA. Aparece no post do Instagram e do Facebook.</span>
      </span>
    </label>
  );
}
