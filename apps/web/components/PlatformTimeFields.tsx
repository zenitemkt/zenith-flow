"use client";

import { useEffect, useState } from "react";
import { TikTokIcon } from "@/components/TikTokIcon";
import { Facebook, Instagram, Linkedin, Youtube, Sparkles } from "lucide-react";
import type { SocialPlatform } from "@zenite-mkt/db";
import { WEEKDAY_NAMES, bestTimeFor, weekdayOf } from "@/lib/best-times";
import { PostingTimesHeatmap, type PostingTimesStats } from "@/components/PostingTimesHeatmap";

const LABEL: Record<SocialPlatform, string> = { INSTAGRAM: "Instagram", FACEBOOK: "Facebook", LINKEDIN: "LinkedIn", YOUTUBE: "YouTube", GOOGLE_BUSINESS: "Google", TIKTOK: "TikTok" };
const ICON = { INSTAGRAM: Instagram, FACEBOOK: Facebook, LINKEDIN: Linkedin, YOUTUBE: Youtube, GOOGLE_BUSINESS: null, TIKTOK: TikTokIcon } as const;

interface AccountData {
  bestHourByWeekday: (number | null)[];
  postsAnalyzed: number;
  username: string;
  stats: PostingTimesStats;
  periodDays: number;
  online: number[][] | null;
  platform: "INSTAGRAM" | "FACEBOOK";
}

const MAP_PLATFORMS = ["INSTAGRAM", "FACEBOOK"] as const;
type MapPlatform = (typeof MAP_PLATFORMS)[number];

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
  /** Com o cliente, o Instagram usa o perfil próprio da Análise de Concorrentes (mesma regra de dias e horários de lá). */
  clientId?: string | null;
}) {
  const weekday = weekdayOf(date);
  const [accounts, setAccounts] = useState<Partial<Record<MapPlatform, AccountData | null>>>({});
  const [mapOf, setMapOf] = useState<MapPlatform | null>(null);
  const wantedKey = clientId ? MAP_PLATFORMS.filter((p) => platforms.includes(p)).join(",") : "";
  useEffect(() => {
    if (!clientId || !wantedKey) return;
    let cancelled = false;
    for (const p of wantedKey.split(",") as MapPlatform[]) {
      fetch(`/api/social/best-times?clientId=${encodeURIComponent(clientId)}&platform=${p}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data: AccountData | null) => !cancelled && setAccounts((prev) => ({ ...prev, [p]: data })))
        .catch(() => !cancelled && setAccounts((prev) => ({ ...prev, [p]: null })));
    }
    return () => {
      cancelled = true;
    };
  }, [clientId, wantedKey]);
  const mapPlatforms = MAP_PLATFORMS.filter((p) => platforms.includes(p) && accounts[p]);
  const shown = mapOf && mapPlatforms.includes(mapOf) ? accounts[mapOf]! : null;
  return (
    <>
      {platforms.map((platform) => {
        const account = platform === "INSTAGRAM" || platform === "FACEBOOK" ? accounts[platform] ?? null : null;
        const accountHour = account && weekday !== null ? account.bestHourByWeekday[weekday] ?? null : null;
        const best = accountHour !== null ? `${String(accountHour).padStart(2, "0")}:00` : bestTimeFor(platform, date);
        const Icon = ICON[platform];
        const hint =
          best && weekday !== null
            ? accountHour !== null
              ? `Melhor horário de ${platform === "INSTAGRAM" ? "@" : ""}${account?.username} (${WEEKDAY_NAMES[weekday]}): ${best}, pela média de interações dos últimos ${account?.postsAnalyzed} posts`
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
            {account && (platform === "INSTAGRAM" || platform === "FACEBOOK") && (
              <button type="button" onClick={(e) => { e.preventDefault(); setMapOf(mapOf === platform ? null : platform); }} className="w-fit text-[11px] font-medium text-[#FF2B00] hover:underline">
                {mapOf === platform ? "Fechar mapa" : `Ver mapa de horários do ${LABEL[platform]}`}
              </button>
            )}
          </label>
        );
      })}
      {shown && mapOf && (
        <div className="col-span-full overflow-x-auto rounded-lg border border-[#E4E7EC] bg-white p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#344054]">
              {LABEL[mapOf]} · {mapOf === "INSTAGRAM" ? "@" : ""}
              {shown.username} · Brasília, últimos {shown.periodDays} dias ({shown.postsAnalyzed} posts)
            </p>
            {mapPlatforms.length > 1 && (
              <div className="flex gap-1">
                {mapPlatforms.map((p) => (
                  <button key={p} type="button" onClick={() => setMapOf(p)} aria-pressed={p === mapOf} className={`h-6 rounded px-2 text-[11px] font-medium ${p === mapOf ? "bg-[#101828] text-white" : "border border-[#E4E7EC] text-[#475467]"}`}>
                    {LABEL[p]}
                  </button>
                ))}
              </div>
            )}
          </div>
          <PostingTimesHeatmap key={mapOf} stats={shown.stats} online={shown.online} />
          {mapOf === "FACEBOOK" && <p className="mt-2 text-[11px] text-[#98A2B3]">O Facebook não entrega mais o horário em que os seguidores estão online, então aqui não há essa visão.</p>}
        </div>
      )}
    </>
  );
}
