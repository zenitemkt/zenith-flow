"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Youtube } from "lucide-react";

interface Video { id: string; caption: string; thumbnailUrl: string | null; permalink: string | null; timestamp: string; reposted: boolean }

/** Reaproveita um vídeo já publicado no Instagram como YouTube Shorts. */
export function RepostInstagramPanel({ clients }: { clients: { id: string; name: string }[] }) {
  const router = useRouter();
  const [clientId, setClientId] = useState(clients[0]?.id ?? "");
  const [videos, setVideos] = useState<Video[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Video | null>(null);
  const [title, setTitle] = useState("");
  const [caption, setCaption] = useState("");
  const [when, setWhen] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (!clientId) return;
    setVideos(null); setError(null); setSelected(null);
    fetch(`/api/social/youtube/from-instagram?clientId=${clientId}`)
      .then(async (r) => { const b = await r.json(); if (!r.ok) throw new Error(b.error); setVideos(b.videos); })
      .catch((e: Error) => setError(e.message || "Não foi possível ler o Instagram."));
  }, [clientId]);

  function pick(video: Video) {
    setSelected(video); setDone(null); setError(null);
    setCaption(video.caption);
    setTitle((video.caption.split("\n")[0] ?? "").trim().slice(0, 90));
  }

  async function submit(now: boolean) {
    if (!selected) return;
    if (!now && !when) return setError("Escolha data e hora.");
    setBusy(true); setError(null);
    const response = await fetch("/api/social/youtube/from-instagram", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId, mediaId: selected.id, title, caption, now, publishAt: now ? undefined : new Date(`${when}:00-03:00`).toISOString() }),
    });
    const body = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) return setError(body.error ?? "Não foi possível agendar.");
    setDone(now ? "Enviado ao YouTube. Confira o status na lista abaixo." : "Agendado no YouTube Shorts.");
    setVideos((list) => list?.map((v) => (v.id === selected.id ? { ...v, reposted: true } : v)) ?? null);
    setSelected(null);
    router.refresh();
  }

  if (clients.length === 0) return <p className="text-sm text-[#667085]">Conecte Instagram e YouTube no perfil do cliente para reaproveitar vídeos.</p>;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[#101828]"><Youtube size={16} className="text-[#FF0000]" />Aproveitar vídeo do Instagram no YouTube Shorts</h2>
          <p className="text-xs text-[#667085]">Escolha um vídeo já publicado no Instagram. Shorts aceita vídeo vertical de até 3 minutos.</p>
        </div>
        {clients.length > 1 && (
          <select value={clientId} onChange={(e) => setClientId(e.target.value)} className="h-9 rounded-lg border border-[#D0D5DD] bg-white px-2 text-sm">
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
      </div>

      {error && <p className="rounded-lg bg-[#FEE4E2] px-3 py-2 text-sm text-[#B42318]">{error}</p>}
      {done && <p className="rounded-lg bg-[#ECFDF3] px-3 py-2 text-sm text-[#067647]">{done}</p>}
      {!videos && !error && <p className="text-sm text-[#667085]">Carregando vídeos do Instagram...</p>}
      {videos && videos.length === 0 && <p className="text-sm text-[#667085]">Nenhum vídeo encontrado no Instagram.</p>}

      {videos && videos.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {videos.map((v) => (
            <button key={v.id} type="button" onClick={() => pick(v)} className={`relative w-24 shrink-0 overflow-hidden rounded-lg border-2 text-left ${selected?.id === v.id ? "border-[#FF2B00]" : "border-transparent"}`}>
              {v.thumbnailUrl ? <img src={v.thumbnailUrl} alt="" className="aspect-[9/16] w-full object-cover" /> : <div className="aspect-[9/16] w-full bg-[#F2F4F7]" />}
              <span className="block truncate px-1 py-0.5 text-[10px] text-[#475467]">{v.timestamp ? new Date(v.timestamp).toLocaleDateString("pt-BR") : ""}</span>
              {v.reposted && <span className="absolute left-1 top-1 rounded bg-[#FF0000] px-1 text-[9px] font-semibold text-white">Já no YouTube</span>}
            </button>
          ))}
        </div>
      )}

      {selected && (
        <div className="flex flex-col gap-2 rounded-lg border border-[#EEF0F3] p-3">
          {selected.reposted && <p className="text-xs text-[#B54708]">Este vídeo já foi enviado ao YouTube antes. Enviar de novo cria um vídeo duplicado.</p>}
          <label className="text-xs font-semibold text-[#344054]">Título no YouTube
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={90} className="mt-1 h-9 w-full rounded-lg border border-[#D0D5DD] px-3 text-sm font-normal" />
          </label>
          <label className="text-xs font-semibold text-[#344054]">Descrição
            <textarea value={caption} onChange={(e) => setCaption(e.target.value)} rows={4} className="mt-1 w-full rounded-lg border border-[#D0D5DD] p-3 text-sm font-normal" />
          </label>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-semibold text-[#344054]">Data e hora
              <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className="mt-1 block h-9 rounded-lg border border-[#D0D5DD] px-2 text-sm font-normal" />
            </label>
            <button type="button" disabled={busy} onClick={() => void submit(false)} className="h-9 rounded-lg bg-[#FF2B00] px-3 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Enviando..." : "Agendar no Shorts"}</button>
            <button type="button" disabled={busy} onClick={() => void submit(true)} className="h-9 rounded-lg border border-[#D0D5DD] px-3 text-sm font-semibold text-[#101828] disabled:opacity-60">Publicar agora</button>
            {selected.permalink && <a href={selected.permalink} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-[#475467] hover:underline">Ver no Instagram</a>}
          </div>
        </div>
      )}
    </div>
  );
}
