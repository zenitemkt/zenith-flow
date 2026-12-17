import type { CompetitorAnalytics } from "@/lib/competitor-analytics";

export type PostingTimesStats = Pick<CompetitorAnalytics, "heatmap" | "days" | "mostUsedSlots" | "bestSlots">;

const int = (v: number) => Math.round(v).toLocaleString("pt-BR");

/**
 * Mapa de dias e horários (Brasília) da Análise de Concorrentes. Componente único: a mesma tela
 * aparece lá e no formulário de publicação (botão "Ver mapa de horários").
 */
export function PostingTimesHeatmap({ stats }: { stats: PostingTimesStats }) {
  const maxHeat = Math.max(1, ...stats.heatmap.flat());
  return (
    <>
      <div className="min-w-[640px]">
        <div className="ml-16 grid gap-px text-[10px] text-[#98A2B3]" style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
          {Array.from({ length: 24 }, (_, h) => <span key={h} className="text-center">{h}</span>)}
        </div>
        {stats.heatmap.map((row, d) => (
          <div key={d} className="mt-px flex items-center">
            <span className="w-16 shrink-0 text-xs text-[#667085]">{stats.days[d]!.day}</span>
            <div className="grid flex-1 gap-px" style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
              {row.map((count, h) => (
                <div key={h} title={`${stats.days[d]!.day}, ${h}h: ${count} post(s)`} className="flex h-6 items-center justify-center rounded-sm text-[10px] font-medium text-white" style={{ backgroundColor: count ? `rgba(255, 43, 0, ${0.25 + 0.75 * (count / maxHeat)})` : "rgba(152, 162, 179, 0.12)" }}>
                  {count || ""}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <div>
          <p className="mb-1 text-xs font-semibold text-[#344054]">Por dia da semana</p>
          {stats.days.map((d) => <p key={d.day} className="flex justify-between text-xs text-[#475467]"><span>{d.day}</span><span>{d.count} posts{d.count ? ` · média ${int(d.avgEngagement)}` : ""}</span></p>)}
        </div>
        <div>
          <p className="mb-1 text-xs font-semibold text-[#344054]">Horários mais usados</p>
          {stats.mostUsedSlots.map((s) => <p key={s.day + s.hour} className="flex justify-between text-xs text-[#475467]"><span>{s.day}, {s.hour}h</span><span>{s.count} posts</span></p>)}
        </div>
        <div>
          <p className="mb-1 text-xs font-semibold text-[#344054]">Horários com mais interações</p>
          {stats.bestSlots.length === 0 && <p className="text-xs text-[#98A2B3]">Precisa de ao menos 2 posts no mesmo horário.</p>}
          {stats.bestSlots.map((s) => <p key={s.day + s.hour} className="flex justify-between text-xs text-[#475467]"><span>{s.day}, {s.hour}h</span><span>média {int(s.avgEngagement)}</span></p>)}
        </div>
      </div>
    </>
  );
}
