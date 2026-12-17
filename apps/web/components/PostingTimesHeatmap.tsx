"use client";

import { useState } from "react";
import type { CompetitorAnalytics } from "@/lib/competitor-analytics";

export type PostingTimesStats = Pick<CompetitorAnalytics, "heatmap" | "engagementHeatmap" | "days" | "mostUsedSlots" | "bestSlots">;

const int = (v: number) => Math.round(v).toLocaleString("pt-BR");
type Mode = "score" | "posts" | "online";

/**
 * Mapa de dias e horários (Brasília). Componente único: aparece na Análise de Concorrentes e no
 * formulário de publicação. Três visões:
 *  - Nota: média de interações do horário, 0 a 100 em relação ao melhor horário do perfil;
 *  - Posts: quantos posts saíram em cada horário;
 *  - Público online: média de seguidores online (Meta), só para o perfil do próprio cliente.
 */
export function PostingTimesHeatmap({ stats, online }: { stats: PostingTimesStats; online?: number[][] | null }) {
  const [mode, setMode] = useState<Mode>("score");
  const maxPosts = Math.max(1, ...stats.heatmap.flat());
  const maxEng = Math.max(0, ...stats.engagementHeatmap.flat());
  const maxOnline = online ? Math.max(0, ...online.flat()) : 0;

  const cell = (d: number, h: number): { value: number | null; label: string; title: string } => {
    const posts = stats.heatmap[d]![h]!;
    const day = stats.days[d]!.day;
    if (mode === "posts") return { value: posts ? posts / maxPosts : null, label: posts ? String(posts) : "", title: `${day}, ${h}h: ${posts} post(s)` };
    if (mode === "online") {
      const v = online?.[d]?.[h] ?? 0;
      const pct = maxOnline ? Math.round((v / maxOnline) * 100) : 0;
      return { value: v ? v / maxOnline : null, label: v ? String(pct) : "", title: `${day}, ${h}h: ${int(v)} seguidores online em média (${pct}% do pico)` };
    }
    const avg = stats.engagementHeatmap[d]![h]!;
    const score = maxEng && posts ? Math.round((avg / maxEng) * 100) : null;
    return {
      value: score !== null ? Math.max(score, 1) / 100 : null,
      label: score !== null ? String(score) : "",
      title: posts ? `${day}, ${h}h: nota ${score} · média de ${int(avg)} interações em ${posts} post(s)${posts < 2 ? " (1 post só: pouca base)" : ""}` : `${day}, ${h}h: sem post`,
    };
  };

  const tabs: { id: Mode; label: string }[] = [
    { id: "score", label: "Nota do horário" },
    { id: "posts", label: "Posts publicados" },
    ...(online ? [{ id: "online" as const, label: "Público online" }] : []),
  ];
  const legend =
    mode === "score"
      ? "Nota = média de interações (curtidas + comentários) do horário, de 0 a 100 em relação ao melhor horário do perfil. Quadrado cinza: nenhum post nesse horário, então não há nota."
      : mode === "posts"
        ? "Número = quantidade de posts publicados naquele horário."
        : "Número = seguidores online naquele horário, em % do pico da semana (Meta, últimos 30 dias).";

  return (
    <>
      <div className="mb-2 flex flex-wrap gap-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setMode(t.id)}
            aria-pressed={mode === t.id}
            className={`h-7 rounded-md px-2.5 text-xs font-medium ${mode === t.id ? "bg-[#FF2B00] text-white" : "border border-[#E4E7EC] text-[#475467]"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="min-w-[640px]">
        <div className="ml-16 grid gap-px text-[10px] text-[#98A2B3]" style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
          {Array.from({ length: 24 }, (_, h) => <span key={h} className="text-center">{h}</span>)}
        </div>
        {stats.heatmap.map((row, d) => (
          <div key={d} className="mt-px flex items-center">
            <span className="w-16 shrink-0 text-xs text-[#667085]">{stats.days[d]!.day}</span>
            <div className="grid flex-1 gap-px" style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
              {row.map((_, h) => {
                const c = cell(d, h);
                return (
                  <div key={h} title={c.title} className="flex h-6 items-center justify-center rounded-sm text-[10px] font-medium text-white" style={{ backgroundColor: c.value !== null ? `rgba(255, 43, 0, ${0.25 + 0.75 * c.value})` : "rgba(152, 162, 179, 0.12)" }}>
                    {c.label}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px] leading-4 text-[#98A2B3]">{legend}</p>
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
