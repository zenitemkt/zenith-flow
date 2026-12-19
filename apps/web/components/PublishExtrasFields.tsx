"use client";

import { useEffect, useState } from "react";
import type { SocialPlatform, SocialPostFormat } from "@zenite-mkt/db";

/** Estado dos extras por rede no formulário (vira `extras` no corpo do agendamento). */
export interface ExtrasState {
  igTags: { username: string; x: number; y: number }[];
  igLocationId: string;
  igShareToFeed: boolean;
  googleType: "STANDARD" | "OFFER" | "EVENT";
  googleTitle: string;
  googleStart: string;
  googleEnd: string;
  googleCoupon: string;
  googleRedeemUrl: string;
  googleTerms: string;
  pollOn: boolean;
  pollQuestion: string;
  pollOptions: string[];
  pollDuration: "ONE_DAY" | "THREE_DAYS" | "SEVEN_DAYS" | "FOURTEEN_DAYS";
  ytPlaylistId: string;
  ytPrivacy: "public" | "unlisted" | "private";
  ytSynthetic: boolean;
  ytCategory: string;
  ytTags: string;
  ytNotify: boolean;
  liDocTitle: string;
}

export const EMPTY_EXTRAS: ExtrasState = {
  igTags: [],
  igLocationId: "",
  igShareToFeed: true,
  googleType: "STANDARD",
  googleTitle: "",
  googleStart: "",
  googleEnd: "",
  googleCoupon: "",
  googleRedeemUrl: "",
  googleTerms: "",
  pollOn: false,
  pollQuestion: "",
  pollOptions: ["", ""],
  pollDuration: "SEVEN_DAYS",
  ytPlaylistId: "",
  ytPrivacy: "public",
  ytSynthetic: false,
  ytCategory: "22",
  ytTags: "",
  ytNotify: true,
  liDocTitle: "",
};

/** Categorias do YouTube que o canal pode escolher no Brasil. */
export const YT_CATEGORIES: [string, string][] = [
  ["22", "Pessoas e blogs"],
  ["27", "Educação"],
  ["28", "Ciência e tecnologia"],
  ["26", "Guias e estilo"],
  ["24", "Entretenimento"],
  ["25", "Notícias e política"],
  ["23", "Comédia"],
  ["17", "Esportes"],
  ["10", "Música"],
  ["1", "Filmes e animação"],
  ["2", "Autos e veículos"],
  ["15", "Animais"],
  ["19", "Viagens e eventos"],
  ["20", "Jogos"],
];

type Loc = { id: string; name: string };
type Playlist = { id: string; title: string };

const toLocal = (iso?: string) => (iso ? new Date(new Date(iso).getTime() - 3 * 3600_000).toISOString().slice(0, 16) : "");
const fromLocal = (v: string) => (v ? new Date(`${v}:00-03:00`).toISOString() : undefined);

/** Extras salvos num post → estado do formulário. */
export function extrasToState(raw: unknown): ExtrasState {
  const e = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  const ig = e.instagram ?? {};
  const g = e.google ?? {};
  const poll = (e.linkedin?.poll ?? null) as { question?: string; options?: string[]; duration?: ExtrasState["pollDuration"] } | null;
  return {
    ...EMPTY_EXTRAS,
    igTags: Array.isArray(ig.userTags) ? (ig.userTags as ExtrasState["igTags"]) : [],
    igLocationId: typeof ig.locationId === "string" ? ig.locationId : "",
    igShareToFeed: ig.shareToFeed !== false,
    googleType: g.type === "OFFER" || g.type === "EVENT" ? g.type : "STANDARD",
    googleTitle: String(g.title ?? ""),
    googleStart: toLocal(g.startAt as string | undefined),
    googleEnd: toLocal(g.endAt as string | undefined),
    googleCoupon: String(g.couponCode ?? ""),
    googleRedeemUrl: String(g.redeemUrl ?? ""),
    googleTerms: String(g.terms ?? ""),
    pollOn: Boolean(poll),
    pollQuestion: poll?.question ?? "",
    pollOptions: poll?.options?.length ? [...poll.options, "", ""].slice(0, Math.max(2, poll.options.length)) : ["", ""],
    pollDuration: poll?.duration ?? "SEVEN_DAYS",
    ytPlaylistId: typeof e.youtube?.playlistId === "string" ? (e.youtube.playlistId as string) : "",
    ytPrivacy: e.youtube?.privacy === "unlisted" || e.youtube?.privacy === "private" ? e.youtube.privacy : "public",
    ytSynthetic: e.youtube?.synthetic === true,
    ytCategory: typeof e.youtube?.categoryId === "string" ? (e.youtube.categoryId as string) : "22",
    ytTags: Array.isArray(e.youtube?.tags) ? (e.youtube.tags as string[]).join(", ") : "",
    ytNotify: e.youtube?.notify !== false,
    liDocTitle: typeof e.linkedin?.documentTitle === "string" ? (e.linkedin.documentTitle as string) : "",
  };
}

/** Estado → corpo `extras` aceito pela API (lib/social-post-extras.ts). */
export function extrasPayload(s: ExtrasState, ctx: { platforms: SocialPlatform[]; format: SocialPostFormat; locations: Loc[]; playlists: Playlist[] }) {
  const out: Record<string, unknown> = {};
  if (ctx.platforms.includes("INSTAGRAM") && ctx.format !== "STORY") {
    out.instagram = { userTags: s.igTags, locationId: s.igLocationId || undefined, locationName: ctx.locations.find((l) => l.id === s.igLocationId)?.name, shareToFeed: s.igShareToFeed };
  }
  if (ctx.platforms.includes("GOOGLE_BUSINESS") && s.googleType !== "STANDARD") {
    out.google = { type: s.googleType, title: s.googleTitle, startAt: fromLocal(s.googleStart), endAt: fromLocal(s.googleEnd), couponCode: s.googleCoupon, redeemUrl: s.googleRedeemUrl, terms: s.googleTerms };
  }
  if (ctx.platforms.includes("LINKEDIN") && (s.pollOn || s.liDocTitle.trim())) {
    out.linkedin = {
      ...(s.pollOn ? { poll: { question: s.pollQuestion, options: s.pollOptions, duration: s.pollDuration } } : {}),
      ...(s.liDocTitle.trim() ? { documentTitle: s.liDocTitle.trim() } : {}),
    };
  }
  if (ctx.platforms.includes("YOUTUBE")) {
    out.youtube = {
      ...(s.ytPlaylistId ? { playlistId: s.ytPlaylistId, playlistName: ctx.playlists.find((p) => p.id === s.ytPlaylistId)?.title } : {}),
      privacy: s.ytPrivacy,
      synthetic: s.ytSynthetic,
      categoryId: s.ytCategory,
      tags: s.ytTags.split(",").map((t) => t.trim().replace(/^#/, "")).filter(Boolean),
      notify: s.ytNotify,
    };
  }
  return out;
}

const BOX = "rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-3";
const IN = "h-9 w-full min-w-0 rounded-lg border border-[#D0D5DD] bg-white px-2.5 text-sm text-[#101828] outline-none focus:border-[#FF2B00]";
const LBL = "flex min-w-0 flex-col gap-1 text-xs font-medium text-[#667085]";
const TITLE = "mb-2 text-sm font-semibold text-[#101828]";

/**
 * Opções que só existem numa rede: marcação/local/Reels no feed (Instagram), oferta e evento
 * (Google), enquete (LinkedIn) e playlist (YouTube). Mesmo bloco no post rápido e no conteúdo.
 */
export function PublishExtrasFields({
  clientId,
  platforms,
  format,
  mediaCount,
  mediaHasVideo = false,
  firstImageUrl,
  value,
  onChange,
  onOptions,
  only,
}: {
  clientId: string | null;
  platforms: SocialPlatform[];
  format: SocialPostFormat;
  mediaCount: number;
  /** Algum arquivo é vídeo (o carrossel em PDF do LinkedIn é só de imagens). */
  mediaHasVideo?: boolean;
  /** Primeira imagem (para marcar a posição das pessoas). */
  firstImageUrl: string | null;
  value: ExtrasState;
  onChange: (next: ExtrasState) => void;
  /** Locais e playlists carregados (o formulário usa para montar o payload). */
  onOptions?: (o: { locations: Loc[]; playlists: Playlist[] }) => void;
  /** Só o bloco de um canal (o formulário põe cada um dentro da seção da rede). */
  only?: "META" | "GOOGLE" | "LINKEDIN" | "YOUTUBE";
}) {
  const [locations, setLocations] = useState<Loc[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [playlistsError, setPlaylistsError] = useState("");
  const [newTag, setNewTag] = useState("");
  const [placing, setPlacing] = useState<number | null>(null);
  const [locInput, setLocInput] = useState("");
  const [locName, setLocName] = useState("");
  const [locMsg, setLocMsg] = useState("");
  const [addingLoc, setAddingLoc] = useState(false);
  // Marcação/local começa fechado; abre sozinho se o post já tiver algum dos dois salvo.
  const [igOpen, setIgOpen] = useState(value.igTags.length > 0 || Boolean(value.igLocationId));
  const set = (patch: Partial<ExtrasState>) => onChange({ ...value, ...patch });

  const ig = (!only || only === "META") && platforms.includes("INSTAGRAM") && format !== "STORY";
  const google = (!only || only === "GOOGLE") && platforms.includes("GOOGLE_BUSINESS") && format !== "STORY";
  const linkedin = (!only || only === "LINKEDIN") && platforms.includes("LINKEDIN") && format === "FEED";
  const youtube = (!only || only === "YOUTUBE") && platforms.includes("YOUTUBE");

  useEffect(() => {
    if (!clientId || (!ig && !youtube)) return;
    let cancelled = false;
    fetch(`/api/clients/${clientId}/publish-options`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { locations?: Loc[]; playlists?: Playlist[]; playlistsError?: string } | null) => {
        if (cancelled || !d) return;
        setLocations(d.locations ?? []);
        setPlaylists(d.playlists ?? []);
        setPlaylistsError(d.playlistsError ?? "");
        onOptions?.({ locations: d.locations ?? [], playlists: d.playlists ?? [] });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // onOptions muda a cada render do pai; só recarrega quando muda o cliente ou as redes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, ig, youtube]);

  async function addLocation() {
    if (!clientId) return;
    setAddingLoc(true);
    setLocMsg("");
    const res = await fetch(`/api/clients/${clientId}/publish-options`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "addLocation", input: locInput, name: locName }) });
    const d = await res.json().catch(() => null);
    setAddingLoc(false);
    if (!res.ok) return setLocMsg(d?.error ?? "Não consegui salvar o local.");
    setLocations(d.locations);
    onOptions?.({ locations: d.locations, playlists });
    set({ igLocationId: d.locations[0]?.id ?? "" });
    setLocInput("");
    setLocName("");
  }

  if (!ig && !google && !linkedin && !youtube) return null;
  const isReel = format === "REEL";

  return (
    <div className="flex flex-col gap-3">
      {ig && (
        <div className={BOX}>
          <label className="flex items-center gap-2 text-sm font-semibold text-[#101828]">
            <input
              type="checkbox"
              checked={igOpen}
              onChange={(e) => {
                setIgOpen(e.target.checked);
                // Desmarcar descarta o que foi preenchido (nada de marcação "escondida" indo junto).
                if (!e.target.checked) {
                  set({ igTags: [], igLocationId: "" });
                  setPlacing(null);
                }
              }}
              className="h-4 w-4 accent-[#FF2B00]"
            />
            Instagram: marcar perfis e local
          </label>
          {igOpen && (
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <div className={LBL}>
              Marcar perfis
              <div className="flex gap-1.5">
                <input value={newTag} onChange={(e) => setNewTag(e.target.value)} placeholder="@perfil" className={IN} />
                <button
                  type="button"
                  onClick={() => {
                    const u = newTag.trim().replace(/^@/, "");
                    if (!/^[A-Za-z0-9._]{1,30}$/.test(u) || value.igTags.some((t) => t.username.toLowerCase() === u.toLowerCase())) return;
                    set({ igTags: [...value.igTags, { username: u, x: 0.5, y: 0.5 }].slice(0, 20) });
                    setNewTag("");
                  }}
                  className="h-9 shrink-0 rounded-lg border border-[#D0D5DD] bg-white px-3 text-xs font-medium text-[#344054]"
                >
                  Adicionar
                </button>
              </div>
              {value.igTags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {value.igTags.map((t, i) => (
                    <span key={t.username} className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${placing === i ? "border-[#FF2B00] text-[#FF2B00]" : "border-[#D0D5DD] text-[#344054]"}`}>
                      @{t.username}
                      {!isReel && firstImageUrl && (
                        <button type="button" onClick={() => setPlacing(placing === i ? null : i)} className="underline">
                          posição
                        </button>
                      )}
                      <button type="button" aria-label={`Remover @${t.username}`} onClick={() => set({ igTags: value.igTags.filter((_, j) => j !== i) })}>
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <span className="font-normal">{isReel ? "No Reels a marcação não tem posição." : mediaCount > 1 ? "No carrossel, a marcação vai na primeira foto." : "Clique em \"posição\" e depois na foto para marcar onde a pessoa aparece."}</span>
            </div>
            <div className={LBL}>
              Local
              <select value={value.igLocationId} onChange={(e) => set({ igLocationId: e.target.value })} className={IN}>
                <option value="">Sem local</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
              {!addingLoc && (
                <details className="text-xs font-normal">
                  <summary className="cursor-pointer text-[#FF2B00]">Cadastrar local novo</summary>
                  <div className="mt-1.5 flex flex-col gap-1.5">
                    <input value={locInput} onChange={(e) => setLocInput(e.target.value)} placeholder="Link da Página do local no Facebook ou ID" className={IN} />
                    <input value={locName} onChange={(e) => setLocName(e.target.value)} placeholder="Nome para mostrar (opcional)" className={IN} />
                    <button type="button" onClick={addLocation} disabled={!locInput.trim()} className="h-8 w-fit rounded-lg bg-[#101828] px-3 text-xs font-medium text-white disabled:opacity-50">
                      Salvar local
                    </button>
                    {locMsg && <span className="text-[#B42318]">{locMsg}</span>}
                    <span>O Instagram só aceita local que seja uma Página de lugar do Facebook (com endereço). Fica salvo para os próximos posts deste cliente.</span>
                  </div>
                </details>
              )}
            </div>
          </div>
          )}
          {igOpen && placing !== null && firstImageUrl && (
            <div className="mt-3">
              <p className="mb-1 text-xs text-[#667085]">Clique na foto onde está @{value.igTags[placing]?.username}:</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <div className="relative inline-block max-w-[280px] cursor-crosshair overflow-hidden rounded-lg" onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
                const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
                set({ igTags: value.igTags.map((t, j) => (j === placing ? { ...t, x, y } : t)) });
                setPlacing(null);
              }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={firstImageUrl} alt="Foto para marcar" className="block w-full" />
                {value.igTags.map((t) => (
                  <span key={t.username} className="absolute -translate-x-1/2 -translate-y-1/2 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white" style={{ left: `${t.x * 100}%`, top: `${t.y * 100}%` }}>
                    @{t.username}
                  </span>
                ))}
              </div>
            </div>
          )}
          {isReel && (
            <label className="mt-3 flex items-center gap-2 text-sm font-semibold text-[#101828]">
              <input type="checkbox" checked={value.igShareToFeed} onChange={(e) => set({ igShareToFeed: e.target.checked })} className="h-4 w-4 accent-[#FF2B00]" />
              Mostrar o Reels também no feed do perfil
            </label>
          )}
        </div>
      )}

      {google && (
        <div className={BOX}>
          <p className={TITLE}>Google Meu Negócio: tipo de post</p>
          <div className="mb-3 flex gap-1">
            {(["STANDARD", "OFFER", "EVENT"] as const).map((t) => (
              <button key={t} type="button" onClick={() => set({ googleType: t })} aria-pressed={value.googleType === t} className={`h-8 rounded-lg px-3 text-xs font-medium ${value.googleType === t ? "bg-[#101828] text-white" : "border border-[#D0D5DD] bg-white text-[#344054]"}`}>
                {t === "STANDARD" ? "Novidade" : t === "OFFER" ? "Oferta" : "Evento"}
              </button>
            ))}
          </div>
          {value.googleType !== "STANDARD" && (
            <div className="grid gap-3 md:grid-cols-2">
              <label className={`${LBL} md:col-span-2`}>
                {value.googleType === "OFFER" ? "Título da oferta" : "Nome do evento"}
                <input value={value.googleTitle} onChange={(e) => set({ googleTitle: e.target.value })} maxLength={58} className={IN} />
              </label>
              <label className={LBL}>
                Início (Brasília)
                <input type="datetime-local" value={value.googleStart} onChange={(e) => set({ googleStart: e.target.value })} className={IN} />
              </label>
              <label className={LBL}>
                Fim (Brasília)
                <input type="datetime-local" value={value.googleEnd} onChange={(e) => set({ googleEnd: e.target.value })} className={IN} />
              </label>
              {value.googleType === "OFFER" && (
                <>
                  <label className={LBL}>
                    Cupom (opcional)
                    <input value={value.googleCoupon} onChange={(e) => set({ googleCoupon: e.target.value })} maxLength={58} className={IN} />
                  </label>
                  <label className={LBL}>
                    Link para resgatar (opcional)
                    <input value={value.googleRedeemUrl} onChange={(e) => set({ googleRedeemUrl: e.target.value })} placeholder="https://" className={IN} />
                  </label>
                  <label className={`${LBL} md:col-span-2`}>
                    Termos e condições (opcional)
                    <textarea value={value.googleTerms} onChange={(e) => set({ googleTerms: e.target.value })} rows={2} className="w-full min-w-0 resize-y rounded-lg border border-[#D0D5DD] bg-white px-2.5 py-2 text-sm text-[#101828] outline-none focus:border-[#FF2B00]" />
                  </label>
                </>
              )}
              <p className="text-xs text-[#667085] md:col-span-2">
                {value.googleType === "OFFER" ? "A oferta ganha o botão \"Ver oferta\" do Google (o botão de ação escolhido acima não vai junto)." : "O evento usa o botão de ação escolhido acima."} Depois do fim, o Google tira o post do destaque.
              </p>
            </div>
          )}
        </div>
      )}

      {linkedin && mediaCount > 1 && !mediaHasVideo && (
        <div className={BOX}>
          <label className={LBL}>
            <span className="flex justify-between text-sm font-semibold text-[#101828]">
              LinkedIn: título do carrossel (PDF)
              <span className="text-xs font-normal text-[#98A2B3]">{value.liDocTitle.length}/100</span>
            </span>
            <input value={value.liDocTitle} onChange={(e) => set({ liDocTitle: e.target.value.slice(0, 100) })} placeholder="Se ficar vazio, usa a primeira linha da legenda" className={IN} />
          </label>
        </div>
      )}

      {linkedin && (
        <div className={BOX}>
          <label className="flex items-center gap-2 text-sm font-semibold text-[#101828]">
            <input type="checkbox" checked={value.pollOn} disabled={mediaCount > 0} onChange={(e) => set({ pollOn: e.target.checked })} className="h-4 w-4 accent-[#FF2B00]" />
            LinkedIn: publicar como enquete
          </label>
          {mediaCount > 0 && <p className="mt-1 text-xs text-[#667085]">Enquete no LinkedIn não leva imagem nem vídeo. Tire os arquivos para usar.</p>}
          {value.pollOn && mediaCount === 0 && (
            <div className="mt-3 grid gap-3">
              <label className={LBL}>
                Pergunta ({value.pollQuestion.length}/140)
                <input value={value.pollQuestion} onChange={(e) => set({ pollQuestion: e.target.value })} maxLength={140} className={IN} />
              </label>
              {value.pollOptions.map((o, i) => (
                <label key={i} className={LBL}>
                  Opção {i + 1} ({o.length}/30)
                  <div className="flex gap-1.5">
                    <input value={o} onChange={(e) => set({ pollOptions: value.pollOptions.map((x, j) => (j === i ? e.target.value : x)) })} maxLength={30} className={IN} />
                    {value.pollOptions.length > 2 && (
                      <button type="button" onClick={() => set({ pollOptions: value.pollOptions.filter((_, j) => j !== i) })} className="h-9 shrink-0 rounded-lg border border-[#D0D5DD] bg-white px-2.5 text-xs text-[#344054]">
                        Remover
                      </button>
                    )}
                  </div>
                </label>
              ))}
              <div className="flex flex-wrap items-end gap-3">
                {value.pollOptions.length < 4 && (
                  <button type="button" onClick={() => set({ pollOptions: [...value.pollOptions, ""] })} className="h-9 rounded-lg border border-[#D0D5DD] bg-white px-3 text-xs font-medium text-[#344054]">
                    + Opção
                  </button>
                )}
                <label className={LBL}>
                  Duração
                  <select value={value.pollDuration} onChange={(e) => set({ pollDuration: e.target.value as ExtrasState["pollDuration"] })} className={IN}>
                    <option value="ONE_DAY">1 dia</option>
                    <option value="THREE_DAYS">3 dias</option>
                    <option value="SEVEN_DAYS">1 semana</option>
                    <option value="FOURTEEN_DAYS">2 semanas</option>
                  </select>
                </label>
              </div>
            </div>
          )}
        </div>
      )}

      {youtube && (
        <div className={BOX}>
          <label className={LBL}>
            <span className="text-sm font-semibold text-[#101828]">YouTube: adicionar à playlist</span>
            <select value={value.ytPlaylistId} onChange={(e) => set({ ytPlaylistId: e.target.value })} className={IN}>
              <option value="">Nenhuma</option>
              {playlists.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
            <span className="font-normal">
              {playlistsError ? `Não consegui ler as playlists: ${playlistsError}` : null}
            </span>
          </label>
        </div>
      )}

      {youtube && (
        <div className={`${BOX} flex flex-col gap-3`}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={LBL}>
              <span className="text-sm font-semibold text-[#101828]">YouTube: visibilidade</span>
              <select value={value.ytPrivacy} onChange={(e) => set({ ytPrivacy: e.target.value as ExtrasState["ytPrivacy"] })} className={IN}>
                <option value="public">Público</option>
                <option value="unlisted">Não listado (só quem tem o link)</option>
                <option value="private">Privado</option>
              </select>
            </label>
            <label className={LBL}>
              <span className="text-sm font-semibold text-[#101828]">Categoria</span>
              <select value={value.ytCategory} onChange={(e) => set({ ytCategory: e.target.value })} className={IN}>
                {YT_CATEGORIES.map(([id, name]) => (
                  <option key={id} value={id}>{name}</option>
                ))}
              </select>
            </label>
          </div>
          <label className={LBL}>
            <span className="flex justify-between text-sm font-semibold text-[#101828]">
              Tags (opcional)
              <span className="text-xs font-normal text-[#98A2B3]">{value.ytTags.length}/500</span>
            </span>
            <input value={value.ytTags} onChange={(e) => set({ ytTags: e.target.value.slice(0, 500) })} placeholder="marketing digital, google ads, tráfego pago" className={IN} />
            <span className="font-normal">Separe por vírgula. Ajudam a busca do YouTube a entender o tema.</span>
          </label>
          <label className="flex cursor-pointer items-start gap-2 text-sm text-[#344054]">
            <input type="checkbox" checked={value.ytNotify} onChange={(e) => set({ ytNotify: e.target.checked })} className="mt-1" />
            <span>
              <span className="block font-medium text-[#101828]">Avisar os inscritos</span>
              <span className="block text-xs text-[#667085]">Manda notificação e mostra no feed de inscrições.</span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-2 text-sm text-[#344054]">
            <input type="checkbox" checked={value.ytSynthetic} onChange={(e) => set({ ytSynthetic: e.target.checked })} className="mt-1" />
            <span>
              <span className="block font-medium text-[#101828]">Adicionar rótulo de IA</span>
              <span className="block text-xs text-[#667085]">Conteúdo alterado ou sintético: obrigatório no YouTube quando o vídeo parece real e foi criado ou alterado com IA.</span>
            </span>
          </label>
        </div>
      )}
    </div>
  );
}
