"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Download, Maximize2, MapPin, MousePointer2, Pencil, Trash2, Undo2, X } from "lucide-react";

/**
 * Moldura dos gráficos: mede a largura disponível (gráfico sempre no tamanho da tela) e
 * oferece "Ampliar": tela cheia com caneta, marcadores com comentário e exportação em PNG.
 * O gráfico filho desenha um <svg data-chart> no tamanho recebido (legenda incluída),
 * para a imagem exportada sair completa.
 */
export interface ChartSize { width: number; height: number; expanded: boolean }

type Tool = "pointer" | "pen" | "pin";
type Stroke = { kind: "stroke"; color: string; points: [number, number][] };
type Pin = { kind: "pin"; color: string; x: number; y: number; text: string };
type Mark = Stroke | Pin;

const COLORS = ["#FF2B00", "#FDB022", "#12B76A", "#2E90FA", "#FFFFFF"];

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(Math.round(el.getBoundingClientRect().width));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export function ChartFrame({ title, height = 320, compact = false, children }: { title: string; height?: number; compact?: boolean; children: (size: ChartSize) => ReactNode }) {
  const [boxRef, width] = useWidth<HTMLDivElement>();
  const [open, setOpen] = useState(false);
  if (compact) {
    return (
      <div className="group relative">
        <button type="button" onClick={() => setOpen(true)} aria-label={`Ampliar ${title}`} title="Ampliar: tela cheia, desenhar, marcar pontos e baixar imagem" className="absolute -top-1 right-0 z-10 rounded p-1 text-[#98A2B3] opacity-60 hover:text-[#FF2B00] hover:opacity-100 group-hover:opacity-100"><Maximize2 size={12} /></button>
        <div ref={boxRef} className="w-full">{width > 0 ? children({ width, height, expanded: false }) : <div style={{ height }} />}</div>
        {open ? <Expanded title={title} onClose={() => setOpen(false)}>{children}</Expanded> : null}
      </div>
    );
  }
  return (
    <div className="relative">
      <div className="mb-1 flex justify-end">
        <button type="button" onClick={() => setOpen(true)} className="inline-flex h-7 items-center gap-1 rounded-md border border-[#E4E7EC] px-2 text-[11px] font-medium text-[#475467] hover:border-[#FF2B00] hover:text-[#FF2B00]" title="Abrir em tela cheia, desenhar, marcar pontos e baixar como imagem">
          <Maximize2 size={12} /> Ampliar
        </button>
      </div>
      <div ref={boxRef} className="w-full">{width > 0 ? children({ width: Math.max(320, width), height, expanded: false }) : <div style={{ height }} />}</div>
      {open ? <Expanded title={title} onClose={() => setOpen(false)}>{children}</Expanded> : null}
    </div>
  );
}

function Expanded({ title, onClose, children }: { title: string; onClose: () => void; children: (size: ChartSize) => ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const overlay = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [tool, setTool] = useState<Tool>("pointer");
  const [color, setColor] = useState(COLORS[0]!);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [drawing, setDrawing] = useState<Stroke | null>(null);
  const [editing, setEditing] = useState<number | null>(null);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const update = () => { const r = el.getBoundingClientRect(); setSize({ width: Math.round(r.width), height: Math.round(r.height) }); };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && editing === null) onClose(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { observer.disconnect(); window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose, editing]);

  // Marcas guardadas em fração da área: continuam no lugar se a janela mudar de tamanho.
  const rel = (e: React.PointerEvent) => {
    const r = overlay.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height] as [number, number];
  };
  const px = (p: [number, number]) => [p[0] * size.width, p[1] * size.height] as const;

  function down(e: React.PointerEvent) {
    // Sem isso o clique tira o foco da caixa de comentário logo que ela abre (e o marcador sumia).
    e.preventDefault();
    if (tool === "pen") { (e.target as Element).setPointerCapture?.(e.pointerId); setDrawing({ kind: "stroke", color, points: [rel(e)] }); }
    if (tool === "pin") {
      const [x, y] = rel(e);
      setEditing(marks.length);
      setMarks([...marks, { kind: "pin", color, x, y, text: "" }]);
    }
  }
  const move = (e: React.PointerEvent) => { if (drawing) setDrawing({ ...drawing, points: [...drawing.points, rel(e)] }); };
  const up = () => { if (drawing && drawing.points.length > 1) setMarks((m) => [...m, drawing]); setDrawing(null); };

  /** Salva o comentário (vazio = marcador só com o número). `remove` apaga o marcador (Esc). */
  function setPinText(index: number, text: string, remove = false) {
    setMarks((m) => (remove ? m.filter((_, i) => i !== index) : m.map((mark, i) => (i === index && mark.kind === "pin" ? { ...mark, text: text.trim() } : mark))));
    setEditing(null);
  }

  async function download() {
    const chart = area.current?.querySelector("svg[data-chart]") as SVGSVGElement | null;
    if (!chart || !overlay.current) return;
    const clone = chart.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("font-family", "Inter, Arial, sans-serif");
    for (const node of Array.from(overlay.current.childNodes)) clone.appendChild(node.cloneNode(true));
    const svgText = new XMLSerializer().serializeToString(clone);
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
    await image.decode();
    const scale = 2;
    const titleH = 44;
    const canvas = document.createElement("canvas");
    canvas.width = size.width * scale;
    canvas.height = (size.height + titleH) * scale;
    const ctx = canvas.getContext("2d")!;
    ctx.scale(scale, scale);
    ctx.fillStyle = getComputedStyle(panel.current!).backgroundColor || "#ffffff";
    ctx.fillRect(0, 0, size.width, size.height + titleH);
    ctx.fillStyle = getComputedStyle(panel.current!).color || "#101828";
    ctx.font = "600 16px Inter, Arial, sans-serif";
    ctx.fillText(title, 16, 28);
    ctx.drawImage(image, 0, titleH, size.width, size.height);
    const link = document.createElement("a");
    link.download = `${title.replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase()}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  }

  const btn = (active: boolean) => `inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium ${active ? "bg-[#FF2B00] text-white" : "border border-[#E4E7EC] text-[#344054] hover:border-[#FF2B00]"}`;
  const pins = marks.map((m, i) => ({ m, i })).filter((x): x is { m: Pin; i: number } => x.m.kind === "pin");

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-black/70 p-3" role="dialog" aria-modal="true" aria-label={title}>
      <div ref={panel} className="flex min-h-0 flex-1 flex-col rounded-xl border border-[#E4E7EC] bg-white text-[#101828]">
        <div className="flex flex-wrap items-center gap-2 border-b border-[#E4E7EC] px-4 py-2.5">
          <p className="mr-auto text-sm font-semibold">{title}</p>
          <button type="button" className={btn(tool === "pointer")} onClick={() => setTool("pointer")} title="Ver valores passando o mouse"><MousePointer2 size={14} />Ver valores</button>
          <button type="button" className={btn(tool === "pen")} onClick={() => setTool("pen")} title="Desenhar à mão livre"><Pencil size={14} />Caneta</button>
          <button type="button" className={btn(tool === "pin")} onClick={() => setTool("pin")} title="Clique no gráfico para marcar um ponto com comentário"><MapPin size={14} />Marcar ponto</button>
          <span className="mx-1 flex items-center gap-1">
            {COLORS.map((c) => <button key={c} type="button" aria-label={`Cor ${c}`} onClick={() => setColor(c)} className={`h-5 w-5 rounded-full border ${color === c ? "ring-2 ring-[#FF2B00] ring-offset-1" : "border-[#D0D5DD]"}`} style={{ backgroundColor: c }} />)}
          </span>
          <button type="button" className={btn(false)} disabled={!marks.length} onClick={() => setMarks((m) => m.slice(0, -1))} title="Desfazer a última marca"><Undo2 size={14} />Desfazer</button>
          <button type="button" className={btn(false)} disabled={!marks.length} onClick={() => setMarks([])} title="Apagar todas as marcas"><Trash2 size={14} />Limpar</button>
          <button type="button" className={btn(false)} onClick={() => void download()} title="Baixar o gráfico com as marcas como imagem PNG"><Download size={14} />Baixar imagem</button>
          <button type="button" onClick={onClose} aria-label="Fechar" className="ml-1 rounded-md p-1.5 text-[#667085] hover:bg-[#F2F4F7]"><X size={18} /></button>
        </div>
        <div ref={area} className="relative m-4 min-h-0 flex-1">
          {size.width > 0 ? children({ width: size.width, height: size.height, expanded: true }) : null}
          <svg
            ref={overlay}
            width={size.width}
            height={size.height}
            className="absolute inset-0"
            style={{ pointerEvents: tool === "pointer" ? "none" : "auto", cursor: tool === "pen" ? "crosshair" : tool === "pin" ? "copy" : "default", touchAction: "none" }}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerLeave={up}
          >
            {[...marks, ...(drawing ? [drawing] : [])].map((mark, i) => (mark.kind === "stroke" ? (
              <path key={i} d={mark.points.map((p, j) => `${j ? "L" : "M"} ${px(p)[0]} ${px(p)[1]}`).join(" ")} fill="none" stroke={mark.color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
            ) : null))}
            {pins.map(({ m, i }, n) => {
              const [x, y] = px([m.x, m.y]);
              const label = m.text;
              const w = Math.min(320, label.length * 6.6 + 16);
              const left = x + 14 + w > size.width;
              return (
                <g key={i}>
                  <circle cx={x} cy={y} r={9} fill={m.color} stroke="#ffffff" strokeWidth={2} />
                  <text x={x} y={y + 4} textAnchor="middle" fontSize={11} fontWeight={700} fill={m.color === "#FFFFFF" ? "#101828" : "#ffffff"}>{n + 1}</text>
                  {label ? (
                    <>
                      <rect x={left ? x - 14 - w : x + 14} y={y - 12} width={w} height={24} rx={6} fill="#101828" fillOpacity={0.88} />
                      <text x={(left ? x - 14 - w : x + 14) + 8} y={y + 4} fontSize={12} fill="#ffffff">{label.length > 46 ? `${label.slice(0, 45)}…` : label}</text>
                    </>
                  ) : null}
                </g>
              );
            })}
          </svg>
          {editing !== null && marks[editing]?.kind === "pin" ? (
            <PinInput x={(marks[editing] as Pin).x * size.width} y={(marks[editing] as Pin).y * size.height} onDone={(text, remove) => setPinText(editing, text, remove)} />
          ) : null}
        </div>
        <p className="px-4 pb-3 text-[11px] text-[#98A2B3]">Passe o mouse para ver os valores. Caneta e marcadores ficam até você fechar; use &quot;Baixar imagem&quot; para guardar.</p>
      </div>
    </div>
  );
}

function PinInput({ x, y, onDone }: { x: number; y: number; onDone: (text: string, remove?: boolean) => void }) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { const t = setTimeout(() => ref.current?.focus(), 0); return () => clearTimeout(t); }, []);
  const finish = (value: string, remove = false) => { if (done.current) return; done.current = true; onDone(value, remove); };
  return (
    <input
      ref={ref}
      onPointerDown={(e) => e.stopPropagation()}
      value={text}
      maxLength={120}
      placeholder="Comentário (Enter salva, Esc apaga)"
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter") finish(text); if (e.key === "Escape") finish("", true); }}
      onBlur={() => finish(text)}
      className="absolute z-20 h-8 w-64 rounded-lg border border-[#FF2B00] bg-white px-2 text-xs text-[#101828] shadow-lg outline-none"
      style={{ left: Math.max(0, x + 14), top: y - 16 }}
    />
  );
}
