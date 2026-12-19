/** Contas compartilhadas dos gráficos em SVG (eixos com números redondos, datas e legenda que quebra linha). */

export const GRID = "rgba(152, 162, 179, 0.25)";
export const AXIS_TEXT = "#98A2B3";

/** Marcas do eixo com passos redondos (1, 2, 5 × 10ⁿ). */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (max === min) max = min + (Math.abs(min) || 1);
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Number(v.toFixed(10)));
  return ticks;
}

/** Datas espaçadas por igual no eixo, quantas couberem (uma a cada ~110 px). */
export function dateTicks(start: number, end: number, plotWidth: number): number[] {
  const n = Math.max(2, Math.min(12, Math.floor(plotWidth / 110)));
  if (end <= start) return [start];
  return Array.from({ length: n }, (_, i) => Math.round(start + ((end - start) * i) / (n - 1)));
}

/** As datas dos gráficos são dias (meia-noite UTC), então a data é lida em UTC. */
export function dateLabel(ts: number, spanDays: number): string {
  const d = new Date(ts);
  return spanDays > 200
    ? d.toLocaleDateString("pt-BR", { month: "short", year: "2-digit", timeZone: "UTC" })
    : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short", timeZone: "UTC" });
}

/** Largura aproximada de um texto em px (fonte do sistema, 11 px). */
export const textWidth = (text: string, size = 11) => text.length * size * 0.56;

/** Posição de cada item da legenda, quebrando linha quando não cabe. */
export function legendLayout(items: string[], width: number, size = 11, gap = 18) {
  const rowH = size + 8;
  let x = 0;
  let row = 0;
  const pos = items.map((text) => {
    const w = 16 + textWidth(text, size);
    if (x > 0 && x + w > width) { x = 0; row += 1; }
    const p = { x, y: row * rowH, w };
    x += w + gap;
    return p;
  });
  return { pos, height: items.length ? (row + 1) * rowH : 0 };
}
