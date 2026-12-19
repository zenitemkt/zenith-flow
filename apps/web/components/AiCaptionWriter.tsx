"use client";

import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";

type Group = "META" | "YOUTUBE" | "LINKEDIN" | "GOOGLE_BUSINESS" | "TIKTOK";

const POLL_MS = 5_000;
const GIVE_UP_MS = 16 * 60_000;

/**
 * Botão "Escrever com IA": pede à rotina da assinatura do Claude (sem custo de API) as legendas
 * das outras redes e/ou 3 títulos do YouTube. Leva cerca de 1 minuto; o texto cai nos campos
 * para revisar, nada é publicado sozinho.
 */
export function AiCaptionWriter({
  clientId,
  mainGroup,
  mainCaption,
  targets,
  youtubeTitles,
  format,
  youtubeTitle,
  googleType,
  googleCallToAction,
  firstComment,
  onCaptions,
  onTitle,
  onTags,
}: {
  clientId: string;
  mainGroup: Group;
  mainCaption: string;
  targets: Group[];
  youtubeTitles: boolean;
  format: string;
  youtubeTitle?: string;
  googleType?: string;
  googleCallToAction?: string;
  firstComment?: string;
  onCaptions: (captions: Partial<Record<Group, string>>) => void;
  onTitle: (title: string) => void;
  /** Tags do YouTube sugeridas junto com os títulos. */
  onTags?: (tags: string[]) => void;
}) {
  const [requestId, setRequestId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [titles, setTitles] = useState<string[]>([]);
  const [done, setDone] = useState(false);
  const startedAt = useRef(0);
  const handlers = useRef({ onCaptions, onTitle, onTags });
  handlers.current = { onCaptions, onTitle, onTags };

  useEffect(() => {
    if (!requestId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const res = await fetch(`/api/social/caption-requests/${requestId}`, { cache: "no-store" });
        const data = (await res.json().catch(() => null)) as { status?: string; result?: { captions?: Partial<Record<Group, string>>; youtubeTitles?: string[]; youtubeTags?: string[] }; error?: string } | null;
        if (stopped) return;
        if (data?.status === "done") {
          handlers.current.onCaptions(data.result?.captions ?? {});
          setTitles(data.result?.youtubeTitles ?? []);
          if (data.result?.youtubeTags?.length) handlers.current.onTags?.(data.result.youtubeTags);
          setDone(true);
          setRequestId(null);
          return;
        }
        if (data?.status === "failed" || !res.ok) {
          setError(data?.error ?? "A rotina não conseguiu escrever.");
          setRequestId(null);
          return;
        }
      } catch {
        // rede instável: tenta de novo no próximo ciclo
      }
      if (Date.now() - startedAt.current > GIVE_UP_MS) {
        setError("A rotina demorou demais. Tente de novo.");
        setRequestId(null);
        return;
      }
      timer = setTimeout(() => void poll(), POLL_MS);
    };
    timer = setTimeout(() => void poll(), POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [requestId]);

  async function start() {
    setError(null);
    setDone(false);
    setTitles([]);
    const res = await fetch("/api/social/caption-requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId, mainGroup, mainCaption, targets, youtubeTitles, format, youtubeTitle, googleType, googleCallToAction, firstComment }),
    });
    const data = (await res.json().catch(() => null)) as { id?: string; error?: string } | null;
    if (!res.ok || !data?.id) return setError(data?.error ?? "Não consegui pedir as legendas.");
    startedAt.current = Date.now();
    setRequestId(data.id);
  }

  const what = [targets.length ? "legendas das outras redes" : "", youtubeTitles ? "títulos e tags do YouTube" : ""].filter(Boolean).join(" e ");
  const busy = !!requestId;

  return (
    <div className="rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-3">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy || mainCaption.trim().length < 20}
          onClick={() => void start()}
          className="flex h-9 items-center gap-2 rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm font-semibold text-[#344054] hover:bg-[#F2F4F7] disabled:opacity-60"
        >
          <Sparkles size={15} aria-hidden />
          {busy ? "Escrevendo..." : "Escrever com IA"}
        </button>
        <span className="min-w-0 flex-1 text-xs text-[#667085]">
          {busy
            ? "A rotina do Claude está escrevendo (cerca de 1 minuto). Pode seguir preenchendo o resto."
            : mainCaption.trim().length < 20
              ? "Escreva a legenda principal primeiro."
              : `Gera ${what} a partir da legenda principal. Você revisa antes de publicar.`}
        </span>
      </div>
      {error && <p className="mt-2 text-xs text-[#B42318]">{error}</p>}
      {done && targets.length > 0 && <p className="mt-2 text-xs text-[#166534]">Legendas preenchidas nos campos de cada rede. Revise antes de publicar.</p>}
      {titles.length > 0 && (
        <div className="mt-2 flex flex-col gap-1.5">
          <span className="text-xs font-medium text-[#344054]">Títulos sugeridos para o YouTube</span>
          {titles.map((t) => {
            const inUse = (youtubeTitle ?? "").trim() === t.slice(0, 100).trim();
            return (
              <button
                key={t}
                type="button"
                aria-pressed={inUse}
                onClick={() => handlers.current.onTitle(t)}
                className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm ${inUse ? "border-[#FF0000] bg-[#FF0000] text-white" : "border-[#D0D5DD] bg-white text-[#101828] hover:border-[#FF0000]"}`}
              >
                <span className="min-w-0">{t}</span>
                <span className={`shrink-0 text-xs font-semibold ${inUse ? "text-white" : "text-[#FF0000]"}`}>{inUse ? "✓ Em uso" : "Usar"}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
