"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Linkedin, Youtube } from "lucide-react";

type Target = "YOUTUBE" | "LINKEDIN";
interface Video { id: string; caption: string; thumbnailUrl: string | null; permalink: string | null; timestamp: string; onYouTube: boolean; onLinkedIn: boolean }
interface Member { id: string; name: string }

const LABEL: Record<Target, string> = { YOUTUBE: "YouTube", LINKEDIN: "LinkedIn" };

/** Reaproveita um vídeo já publicado no Instagram no YouTube Shorts ou na página do LinkedIn. */
export function RepostInstagramPanel({ clients }: { clients: { id: string; name: string }[] }) {
  const router = useRouter();
  const [clientId, setClientId] = useState(clients[0]?.id ?? "");
  const [targets, setTargets] = useState<Target[]>([]);
  const [target, setTarget] = useState<Target>("YOUTUBE");
  const [videos, setVideos] = useState<Video[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Video | null>(null);
  const [title, setTitle] = useState("");
  const [caption, setCaption] = useState("");
  const [when, setWhen] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [inviteUrl, setInviteUrl] = useState("");
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!clientId) return;
    setVideos(null); setError(null); setSelected(null);
    fetch(`/api/social/youtube/from-instagram?clientId=${clientId}`)
      .then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw new Error(b.error);
        setVideos(b.videos);
        const list: Target[] = b.targets ?? [];
        setTargets(list);
        setTarget((t) => (list.includes(t) ? t : list[0] ?? "YOUTUBE"));
      })
      .catch((e: Error) => setError(e.message || "Não foi possível ler o Instagram."));
  }, [clientId]);

  function loadMembers() {
    fetch("/api/social/linkedin/members")
      .then((r) => r.json())
      .then((b: { members?: Member[]; inviteUrl?: string }) => { setMembers(b.members ?? []); setInviteUrl(b.inviteUrl ?? ""); })
      .catch(() => null);
  }
  useEffect(() => { if (target === "LINKEDIN") loadMembers(); }, [target]);

  function pick(video: Video) {
    setSelected(video); setDone(null); setError(null);
    setCaption(video.caption);
    setTitle((video.caption.split("\n")[0] ?? "").trim().slice(0, 90));
  }

  const already = (v: Video) => (target === "YOUTUBE" ? v.onYouTube : v.onLinkedIn);

  async function submit(now: boolean) {
    if (!selected) return;
    if (!now && !when) return setError("Escolha data e hora.");
    setBusy(true); setError(null);
    const response = await fetch("/api/social/youtube/from-instagram", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId, mediaId: selected.id, target, title, caption, mentionIds: target === "LINKEDIN" ? mentionIds : [], now, publishAt: now ? undefined : new Date(`${when}:00-03:00`).toISOString() }),
    });
    const body = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) return setError(body.error ?? "Não foi possível agendar.");
    setDone(now ? `Enviado ao ${LABEL[target]}. Confira o status na lista abaixo.` : target === "YOUTUBE" ? "Agendado no YouTube Shorts." : "Agendado no LinkedIn.");
    const key = target === "YOUTUBE" ? "onYouTube" : "onLinkedIn";
    setVideos((list) => list?.map((v) => (v.id === selected.id ? { ...v, [key]: true } : v)) ?? null);
    setSelected(null);
    router.refresh();
  }

  async function copyInvite() {
    await navigator.clipboard.writeText(`Oi! Autoriza seu LinkedIn pra gente te marcar nas publicações da página da Zenite? É só abrir e entrar com sua conta (vale por 7 dias):\n${inviteUrl}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (clients.length === 0) return <p className="text-sm text-[#667085]">Conecte o Instagram e o YouTube ou o LinkedIn no perfil do cliente para reaproveitar vídeos.</p>;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[#101828]">
            {target === "YOUTUBE" ? <Youtube size={16} className="text-[#FF0000]" /> : <Linkedin size={16} className="text-[#0A66C2]" />}
            Aproveitar vídeo do Instagram no {target === "YOUTUBE" ? "YouTube Shorts" : "LinkedIn"}
          </h2>
          <p className="text-xs text-[#667085]">
            {target === "YOUTUBE" ? "Escolha um vídeo já publicado no Instagram. Shorts aceita vídeo vertical de até 3 minutos." : "Escolha um vídeo já publicado no Instagram. Ele sai na página da empresa no LinkedIn, com os sócios marcados."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {targets.length > 1 && (
            <div className="flex rounded-lg border border-[#D0D5DD] p-0.5">
              {targets.map((t) => (
                <button key={t} type="button" onClick={() => setTarget(t)} className={`h-8 rounded-md px-3 text-sm font-semibold ${target === t ? "bg-[#101828] text-white" : "text-[#475467]"}`}>{LABEL[t]}</button>
              ))}
            </div>
          )}
          {clients.length > 1 && (
            <select value={clientId} onChange={(e) => setClientId(e.target.value)} className="h-9 rounded-lg border border-[#D0D5DD] bg-white px-2 text-sm">
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
        </div>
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
              {already(v) && <span className={`absolute left-1 top-1 rounded px-1 text-[9px] font-semibold text-white ${target === "YOUTUBE" ? "bg-[#FF0000]" : "bg-[#0A66C2]"}`}>Já no {LABEL[target]}</span>}
            </button>
          ))}
        </div>
      )}

      {selected && (
        <div className="flex flex-col gap-2 rounded-lg border border-[#EEF0F3] p-3">
          {already(selected) && <p className="text-xs text-[#B54708]">Este vídeo já foi enviado ao {LABEL[target]} antes. Enviar de novo cria uma publicação duplicada.</p>}
          {target === "YOUTUBE" && (
            <label className="text-xs font-semibold text-[#344054]">Título no YouTube
              <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={90} className="mt-1 h-9 w-full rounded-lg border border-[#D0D5DD] px-3 text-sm font-normal" />
            </label>
          )}
          <label className="text-xs font-semibold text-[#344054]">{target === "YOUTUBE" ? "Descrição" : "Texto do post"}
            <textarea value={caption} onChange={(e) => setCaption(e.target.value)} rows={4} className="mt-1 w-full rounded-lg border border-[#D0D5DD] p-3 text-sm font-normal" />
          </label>

          {target === "LINKEDIN" && (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-[#344054]">Marcar sócios</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {members.map((m) => {
                  const on = mentionIds.includes(m.id);
                  return (
                    <button key={m.id} type="button" onClick={() => setMentionIds((ids) => (on ? ids.filter((id) => id !== m.id) : [...ids, m.id]))} className={`h-8 rounded-full border px-3 text-sm ${on ? "border-[#0A66C2] bg-[#0A66C2] text-white" : "border-[#D0D5DD] text-[#344054]"}`}>
                      @{m.name}
                    </button>
                  );
                })}
                <a href="/api/social/linkedin/member/start" target="_blank" rel="noopener noreferrer" onClick={() => setTimeout(loadMembers, 15_000)} className="h-8 rounded-full border border-dashed border-[#98A2B3] px-3 text-sm leading-8 text-[#475467]">+ Autorizar meu perfil</a>
                {inviteUrl && <button type="button" onClick={() => void copyInvite()} className="h-8 rounded-full border border-dashed border-[#98A2B3] px-3 text-sm text-[#475467]">{copied ? "Link copiado!" : "Copiar link para o sócio"}</button>}
                <button type="button" onClick={loadMembers} className="text-xs font-semibold text-[#475467] hover:underline">Atualizar</button>
              </div>
              <p className="text-[11px] text-[#667085]">O LinkedIn não tem post em collab pela API, então o sócio é marcado no texto do post. Cada pessoa autoriza o próprio perfil uma vez e fica salva aqui.</p>
            </div>
          )}

          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-semibold text-[#344054]">Data e hora
              <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className="mt-1 block h-9 rounded-lg border border-[#D0D5DD] px-2 text-sm font-normal" />
            </label>
            <button type="button" disabled={busy} onClick={() => void submit(false)} className="h-9 rounded-lg bg-[#FF2B00] px-3 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Enviando..." : target === "YOUTUBE" ? "Agendar no Shorts" : "Agendar no LinkedIn"}</button>
            <button type="button" disabled={busy} onClick={() => void submit(true)} className="h-9 rounded-lg border border-[#D0D5DD] px-3 text-sm font-semibold text-[#101828] disabled:opacity-60">Publicar agora</button>
            {selected.permalink && <a href={selected.permalink} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-[#475467] hover:underline">Ver no Instagram</a>}
          </div>
        </div>
      )}
    </div>
  );
}
