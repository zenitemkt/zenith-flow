"use client";

import { useState } from "react";

type Item = { label: string; count: number };

/** Lista completa de contagens: mostra os primeiros `limit` itens e um botão pra ver o resto. */
export function ExpandableCountList({ items, limit = 8, bars = false }: { items: Item[]; limit?: number; bars?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? items : items.slice(0, limit);
  const hidden = items.length - limit;
  const max = items.reduce((acc, item) => Math.max(acc, item.count), 0);

  return (
    <div>
      <div className={bars ? "flex flex-col gap-2" : "flex flex-col gap-1.5"}>
        {visible.map((item) =>
          bars ? (
            <div key={item.label} className="flex items-center gap-3">
              <span className="w-40 shrink-0 truncate text-sm text-[#344054]" title={item.label}>{item.label}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#F2F4F7]">
                <div className="h-full rounded-full bg-[#FF2B00]" style={{ width: `${max > 0 ? (item.count / max) * 100 : 0}%` }} />
              </div>
              <span className="w-12 shrink-0 text-right text-sm font-semibold text-[#101828]">{item.count}</span>
            </div>
          ) : (
            <div key={item.label} className="flex items-center justify-between gap-2 text-sm">
              <span className="truncate text-[#344054]" title={item.label}>{item.label}</span>
              <span className="shrink-0 font-semibold text-[#101828]">{item.count}</span>
            </div>
          ),
        )}
      </div>
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="mt-2 text-xs font-semibold text-[#FF2B00] hover:underline"
        >
          {expanded ? "Mostrar menos" : `Mostrar mais (${hidden})`}
        </button>
      )}
    </div>
  );
}
