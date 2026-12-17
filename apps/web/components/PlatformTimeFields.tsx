"use client";

import { useEffect, useState } from "react";
import { Facebook, Instagram, Linkedin, Youtube, Sparkles } from "lucide-react";
import type { SocialPlatform } from "@zenite-mkt/db";
import { WEEKDAY_NAMES, bestTimeFor, weekdayOf } from "@/lib/best-times";
import { PostingTimesHeatmap, type PostingTimesStats } from "@/components/PostingTimesHeatmap";

const LABEL: Record<SocialPlatform, string> = { INSTAGRAM: "Instagram", FACEBOOK: "Facebook", LINKEDIN: "LinkedIn", YOUTUBE: "YouTube", GOOGLE_BUSINESS: "Google" };
const ICON = { INSTAGRAM: Instagram, FACEBOOK: Facebook, LINKEDIN: Linkedin, YOUTUBE: Youtube, GOOGLE_BUSINESS: null } as const;

interface AccountData {
  bestHourByWeekday: (number | null)[];
  postsAnalyzed: number;
  username: string;
  stats: PostingTimesStats;
  periodDays: number;
}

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
  const [account, setAccount] = useState<AccountData | null>(null);
  const [showMap, setShowMap] = useState(false);
  const igOn = Boolean(clientId) && platforms.includes("INSTAGRAM");
  useEffect(() => {
    if (!clientId || !igOn) return;
    let cancelled = false;
    fetch(`/api/social/best-times?clientId=${encodeURIComponent(clientId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: AccountData | null) => !cancelled && setAccount(data))
      .catch(() => !cancelled && setAccount(null));
    return () => {
      cancelled = true;
    };
  }, [clientId, igOn]);
  return (
    <>
      {platforms.map((platform) => {
        const accountHour = platform === "INSTAGRAM" && account && weekday !== null ? account.bestHourByWeekday[weekday] ?? null : null;
        const best = accountHour !== null ? `${String(accountHour).padStart(2, "0")}:00` : bestTimeFor(platform, date);
        const Icon = ICON[platform];
        const hint =
          best && weekday !== null
            ? accountHour !== null
              ? `Melhor horário de @${account?.username} (${WEEKDAY_NAMES[weekday]}): ${best}, pela Análise de Concorrentes (${account?.postsAnalyzed} posts)`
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
            {platform === "INSTAGRAM" && account && (
              <button type="button" onClick={(e) => { e.preventDefault(); setShowMap((v) => !v); }} className="w-fit text-[11px] font-medium text-[#FF2B00] hover:underline">
                {showMap ? "Fechar mapa" : "Ver mapa de horários"}
              </button>
            )}
          </label>
        );
      })}
      {showMap && account && (
        <div className="col-span-full overflow-x-auto rounded-lg border border-[#E4E7EC] bg-white p-3">
          <p className="mb-2 text-xs font-semibold text-[#344054]">Dias e horários em que @{account.username} posta (Brasília, últimos {account.periodDays} dias)</p>
          <PostingTimesHeatmap stats={account.stats} />
          <p className="mt-2 text-[11px] text-[#98A2B3]">Mesmo mapa da Análise de Concorrentes. Número no quadrado = posts naquele horário.</p>
        </div>
      )}
    </>
  );
}
