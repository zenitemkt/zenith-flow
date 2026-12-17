"use client";

import { useEffect, useState } from "react";
import { Facebook, Instagram, Linkedin, Youtube, Sparkles } from "lucide-react";
import type { SocialPlatform } from "@zenite-mkt/db";
import { WEEKDAY_NAMES, bestTimeFor, weekdayOf } from "@/lib/best-times";

interface AccountData {
  grid: number[][];
  sources: string[];
  postsAnalyzed: number;
}

const ACCOUNT_PLATFORMS: SocialPlatform[] = ["INSTAGRAM", "FACEBOOK"];
const WEEKDAY_SHORT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

function bestHourOf(grid: number[][], weekday: number): number | null {
  const row = grid[weekday] ?? [];
  let best: number | null = null;
  for (let h = 7; h < 24; h++) if ((row[h] ?? 0) > 0 && (best === null || row[h]! > row[best]!)) best = h;
  return best;
}

/** Mapa 7 × 17 (7h às 23h) com a nota de cada horário; clicar escolhe o horário. */
function Heatmap({ data, weekday, onPick }: { data: AccountData; weekday: number | null; onPick: (hour: number) => void }) {
  const hours = Array.from({ length: 17 }, (_, i) => i + 7);
  return (
    <div className="col-span-full rounded-lg border border-[#EEF0F3] bg-white p-2.5">
      <div className="overflow-x-auto">
        <table className="border-separate border-spacing-[2px] text-[10px] text-[#667085]">
          <thead>
            <tr>
              <th />
              {hours.map((h) => (
                <th key={h} className="w-5 font-normal">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.grid.map((row, d) => (
              <tr key={d}>
                <th className={`pr-1 text-left font-medium ${d === weekday ? "text-[#FF2B00]" : ""}`}>{WEEKDAY_SHORT[d]}</th>
                {hours.map((h) => {
                  const v = row[h] ?? 0;
                  return (
                    <td key={h} className="p-0">
                      <button
                        type="button"
                        disabled={d !== weekday}
                        onClick={() => onPick(h)}
                        title={`${WEEKDAY_NAMES[d]} às ${h}h: nota ${v}`}
                        aria-label={`${WEEKDAY_NAMES[d]} às ${h}h, nota ${v}`}
                        className="block h-4 w-5 rounded-[3px] disabled:cursor-default"
                        style={{ background: v ? `rgba(255, 43, 0, ${0.08 + (v / 100) * 0.85})` : "#F2F4F7", outline: d === weekday ? "1px solid #FFD0C2" : undefined }}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1.5 text-[11px] leading-4 text-[#98A2B3]">Base: {data.sources.join(" + ")}. Mais escuro = melhor. Clique numa hora da linha do dia escolhido para usar.</p>
    </div>
  );
}

const LABEL: Record<SocialPlatform, string> = { INSTAGRAM: "Instagram", FACEBOOK: "Facebook", LINKEDIN: "LinkedIn", YOUTUBE: "YouTube", GOOGLE_BUSINESS: "Google" };
const ICON = { INSTAGRAM: Instagram, FACEBOOK: Facebook, LINKEDIN: Linkedin, YOUTUBE: Youtube, GOOGLE_BUSINESS: null } as const;

/**
 * Um campo de hora (Brasília) por rede marcada, cada um com o botão discreto
 * "melhor horário". O botão lê a data que está no campo Data NO MOMENTO do
 * clique, então vale para o dia que a pessoa digitou, não o que abriu o cartão.
 */
export function PlatformTimeFields({
  platforms,
  date,
  times,
  onChange,
  labelClass,
  clientId,
}: {
  platforms: SocialPlatform[];
  date: string;
  times: Partial<Record<SocialPlatform, string>>;
  onChange: (platform: SocialPlatform, time: string) => void;
  labelClass: string;
  /** Com o cliente, Instagram e Facebook usam os dados da própria conta (seguidores online + engajamento). */
  clientId?: string | null;
}) {
  const weekday = weekdayOf(date);
  const [account, setAccount] = useState<Partial<Record<SocialPlatform, AccountData | null>>>({});
  const [mapOf, setMapOf] = useState<SocialPlatform | null>(null);
  const wanted = clientId ? platforms.filter((p) => ACCOUNT_PLATFORMS.includes(p)) : [];
  const wantedKey = wanted.join(",");
  useEffect(() => {
    if (!clientId || !wantedKey) return;
    let cancelled = false;
    for (const p of wantedKey.split(",") as SocialPlatform[]) {
      fetch(`/api/social/best-times?clientId=${encodeURIComponent(clientId)}&platform=${p}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data: AccountData | null) => {
          if (!cancelled) setAccount((prev) => ({ ...prev, [p]: data && data.sources?.length ? data : null }));
        })
        .catch(() => !cancelled && setAccount((prev) => ({ ...prev, [p]: null })));
    }
    return () => {
      cancelled = true;
    };
  }, [clientId, wantedKey]);
  return (
    <>
      {platforms.map((platform) => {
        const data = account[platform];
        const accountHour = data && weekday !== null ? bestHourOf(data.grid, weekday) : null;
        const best = accountHour !== null ? `${String(accountHour).padStart(2, "0")}:00` : bestTimeFor(platform, date);
        const Icon = ICON[platform];
        const hint =
          best && weekday !== null
            ? accountHour !== null
              ? `Melhor horário pelos dados desta conta (${WEEKDAY_NAMES[weekday]}): ${best}`
              : `Melhor horário do ${LABEL[platform]} pela pesquisa de mercado (${WEEKDAY_NAMES[weekday]}): ${best}`
            : "Escolha uma data válida";
        return (
          <label key={platform} className={`flex min-w-0 flex-col gap-1 ${labelClass}`}>
            <span className="flex items-center justify-between gap-1">
              <span className="flex items-center gap-1">
                {Icon && <Icon size={12} aria-hidden />}
                {platforms.length > 1 ? `Hora ${LABEL[platform]}` : "Hora (Brasília)"}
              </span>
              <button
                type="button"
                disabled={!best}
                onClick={() => best && onChange(platform, best)}
                title={hint}
                aria-label={hint}
                className="flex h-5 items-center gap-0.5 rounded px-1 text-[11px] font-medium text-[#98A2B3] hover:bg-[#F2F4F7] hover:text-[#FF2B00] disabled:opacity-40"
              >
                <Sparkles size={11} aria-hidden />
                {best ?? "—"}
                {accountHour !== null && <span className="text-[9px] uppercase">conta</span>}
              </button>
            </span>
            <input
              type="time"
              value={times[platform] ?? ""}
              onChange={(e) => onChange(platform, e.target.value)}
              className="h-10 w-full min-w-0 rounded-lg border border-[#D0D5DD] bg-white px-2 text-sm text-[#101828] outline-none focus:border-[#FF2B00]"
            />
            {data && (
              <button type="button" onClick={(e) => { e.preventDefault(); setMapOf(mapOf === platform ? null : platform); }} className="w-fit text-[11px] font-medium text-[#FF2B00] hover:underline">
                {mapOf === platform ? "Fechar mapa" : `Ver mapa de horários do ${LABEL[platform]}`}
              </button>
            )}
          </label>
        );
      })}
      {mapOf && account[mapOf] && (
        <Heatmap
          data={account[mapOf]!}
          weekday={weekday}
          onPick={(h) => {
            onChange(mapOf, `${String(h).padStart(2, "0")}:00`);
          }}
        />
      )}
    </>
  );
}
