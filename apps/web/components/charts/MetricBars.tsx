"use client";

import { useState } from "react";
import { ChartFrame } from "./ChartFrame";
import { AXIS_TEXT, GRID, niceTicks } from "./chart-utils";

/**
 * Barras por mês da aba Desempenho: compacta no cartão (valor ao passar o mouse) e,
 * no "Ampliar", com eixo, valores sobre as barras, caneta, marcadores e PNG.
 */
type Point = { label: string; value: number | null };

const fmt = (n: number, unit?: "%" | "s") => {
  if (unit === "%") return `${n.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
  if (unit === "s") { const r = Math.round(n); return r >= 60 ? `${Math.floor(r / 60)}min${String(r % 60).padStart(2, "0")}s` : `${r}s`; }
  return Math.round(n).toLocaleString("pt-BR");
};

function Bars({ points, unit, width, height, expanded, partialLast }: { points: Point[]; unit?: "%" | "s"; width: number; height: number; expanded: boolean; partialLast: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const left = expanded ? 64 : 0;
  const right = expanded ? 16 : 0;
  const top = expanded ? 24 : 4;
  const bottom = expanded ? 28 : 14;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const values = points.map((p) => p.value ?? 0);
  const ticks = niceTicks(0, Math.max(1e-9, ...values), expanded ? 5 : 2);
  const max = ticks.at(-1)! || 1;
  const slot = plotW / points.length;
  const barW = Math.max(2, slot * (expanded ? 0.62 : 0.78));
  const x = (i: number) => left + i * slot + (slot - barW) / 2;
  const y = (v: number) => top + plotH - (v / max) * plotH;
  const current = hover !== null ? points[hover] : null;
  return (
    <div className="relative" style={{ width, height }}>
      <svg data-chart width={width} height={height} fontFamily="Inter, Arial, sans-serif" onPointerLeave={() => setHover(null)}>
        {expanded && ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={width - right} y1={y(t)} y2={y(t)} stroke={GRID} />
            <text x={left - 8} y={y(t) + 4} textAnchor="end" fill={AXIS_TEXT} fontSize="11">{fmt(t, unit)}</text>
          </g>
        ))}
        {points.map((p, i) => {
          const last = i === points.length - 1;
          const h = p.value == null ? 4 : Math.max(3, (p.value / max) * plotH);
          return (
            <g key={p.label} onPointerEnter={() => setHover(i)}>
              <rect x={left + i * slot} y={top} width={slot} height={plotH + bottom} fill="transparent" />
              <rect x={x(i)} y={top + plotH - h} width={barW} height={h} rx={2} fill={p.value == null ? "rgba(152,162,179,0.25)" : "#FF2B00"} fillOpacity={p.value == null ? 1 : last ? 1 : hover === i ? 0.75 : 0.42} />
              {expanded && p.value != null ? <text x={x(i) + barW / 2} y={top + plotH - h - 6} textAnchor="middle" fill={AXIS_TEXT} fontSize="11">{fmt(p.value, unit)}</text> : null}
              <text x={x(i) + barW / 2} y={height - (expanded ? 8 : 2)} textAnchor="middle" fill={AXIS_TEXT} fontSize={expanded ? 11 : 9}>{expanded ? `${p.label}${last && partialLast ? " (parcial)" : ""}` : p.label.slice(0, 3)}</text>
            </g>
          );
        })}
      </svg>
      {current ? (
        <div className="pointer-events-none absolute z-10 whitespace-nowrap rounded-md border border-[#E4E7EC] bg-white px-2 py-1 text-[11px] shadow-md" style={{ bottom: height - top + 6, ...(hover! > points.length / 2 ? { right: width - (x(hover!) + barW) } : { left: x(hover!) }) }}>
          <span className="text-[#667085]">{current.label}{hover === points.length - 1 && partialLast ? " (parcial)" : ""}: </span>
          <b className="text-[#101828]">{current.value == null ? "sem dados" : fmt(current.value, unit)}</b>
        </div>
      ) : null}
    </div>
  );
}

export function MetricBars({ title, points, unit, partialLast = false }: { title: string; points: Point[]; unit?: "%" | "s"; partialLast?: boolean }) {
  if (points.length < 2) return <p className="mt-3 text-[11px] text-[#98A2B3]">O gráfico aparece a partir do 2º mês com dados.</p>;
  return (
    <div className="mt-3">
      <ChartFrame title={title} height={70} compact>
        {(size) => <Bars points={points} unit={unit} width={size.width} height={size.expanded ? size.height : 70} expanded={size.expanded} partialLast={partialLast} />}
      </ChartFrame>
    </div>
  );
}
