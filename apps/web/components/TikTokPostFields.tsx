"use client";

import { useEffect, useState } from "react";

export type TikTokPrivacy = "PUBLIC_TO_EVERYONE" | "MUTUAL_FOLLOW_FRIENDS" | "FOLLOWER_OF_CREATOR" | "SELF_ONLY";
export interface TikTokState {
  privacy: TikTokPrivacy | "";
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  disclose: boolean;
  brandOrganic: boolean;
  brandContent: boolean;
  /** Rótulo de conteúdo gerado por IA (vídeo). */
  aigc: boolean;
  /** Capa do vídeo: segundo escolhido ("" = o TikTok escolhe). */
  coverSeconds: string;
  /** Fotos: título, foto de capa (índice) e música automática. */
  title: string;
  photoCoverIndex: number;
  autoMusic: boolean;
  /** Enviar como rascunho para o app do TikTok. */
  draft: boolean;
}
// Padrão "Todo mundo" e interações marcadas por decisão da agência (a diretriz do TikTok pede sem padrão e desmarcadas).
export const EMPTY_TIKTOK: TikTokState = { privacy: "PUBLIC_TO_EVERYONE", allowComment: true, allowDuet: true, allowStitch: true, disclose: false, brandOrganic: false, brandContent: false, aigc: false, coverSeconds: "", title: "", photoCoverIndex: 0, autoMusic: true, draft: false };

type CreatorInfo = {
  nickname: string;
  username: string;
  avatarUrl: string | null;
  privacyOptions: TikTokPrivacy[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxDurationSec: number;
};

const PRIVACY_LABEL: Record<TikTokPrivacy, string> = {
  PUBLIC_TO_EVERYONE: "Todo mundo",
  MUTUAL_FOLLOW_FRIENDS: "Amigos (seguidores que a conta segue de volta)",
  FOLLOWER_OF_CREATOR: "Seguidores",
  SELF_ONLY: "Só eu (privado)",
};

/** Erro que impede publicar no TikTok (null = pode). Mesmas regras conferidas no servidor. */
export function tiktokFormError(s: TikTokState, info: { maxDurationSec: number } | null, videoDurationSec: number | null): string | null {
  if (!s.privacy) return "Escolha quem pode ver o vídeo no TikTok.";
  if (s.disclose && !s.brandOrganic && !s.brandContent) return "No TikTok, marque se o conteúdo comercial é da sua marca, de marca parceira ou os dois.";
  if (s.disclose && s.brandContent && s.privacy === "SELF_ONLY") return "No TikTok, conteúdo de marca não pode ser privado (só eu).";
  if (info && videoDurationSec && videoDurationSec > info.maxDurationSec) return `Este vídeo passa de ${info.maxDurationSec} s, o limite desta conta do TikTok.`;
  return null;
}

/** Parte "tiktok" dos extras enviados à API. */
export function tiktokPayload(s: TikTokState) {
  return {
    privacy: s.privacy,
    allowComment: s.allowComment,
    allowDuet: s.allowDuet,
    allowStitch: s.allowStitch,
    brandOrganic: s.disclose && s.brandOrganic,
    brandContent: s.disclose && s.brandContent,
    aigc: s.aigc,
    coverMs: s.coverSeconds.trim() && Number.isFinite(Number(s.coverSeconds.replace(",", "."))) ? Math.max(0, Math.round(Number(s.coverSeconds.replace(",", ".")) * 1000)) : null,
    title: s.title.trim(),
    photoCoverIndex: s.photoCoverIndex,
    autoMusic: s.autoMusic,
    draft: s.draft,
  };
}

const BOX = "rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-3";
const CHECK = "flex items-center gap-2 text-sm text-[#344054]";

/**
 * Campos que o TikTok exige no formulário antes de postar: conta que vai publicar, privacidade
 * sem valor padrão, interações desmarcadas por padrão, divulgação comercial e aviso de música.
 */
export function TikTokPostFields({
  clientId,
  value,
  onChange,
  onInfo,
  videoDurationSec,
  photos = false,
  photoCount = 0,
}: {
  /** Quantas fotos o post tem (para escolher a capa). */
  photoCount?: number;
  /** Post de fotos: o TikTok não tem dueto nem stitch para foto. */
  photos?: boolean;
  clientId: string | null;
  value: TikTokState;
  onChange: (next: TikTokState) => void;
  onInfo?: (info: CreatorInfo | null) => void;
  videoDurationSec: number | null;
}) {
  const [info, setInfo] = useState<CreatorInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!clientId) return;
    let alive = true;
    setError(null);
    fetch(`/api/clients/${clientId}/tiktok-creator`)
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!alive) return;
        if (!res.ok) {
          setInfo(null);
          onInfo?.(null);
          setError(body?.error ?? "Não foi possível carregar a conta do TikTok.");
          return;
        }
        setInfo(body);
        onInfo?.(body);
      })
      .catch(() => alive && setError("Não foi possível carregar a conta do TikTok."));
    return () => {
      alive = false;
    };
    // onInfo muda a cada render do pai; só recarrega ao trocar de cliente.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);

  const set = (patch: Partial<TikTokState>) => onChange({ ...value, ...patch });
  // Conta que não aceita "Todo mundo" (ex.: privada): volta para "Escolha...".
  useEffect(() => {
    if (info && value.privacy && !info.privacyOptions.includes(value.privacy)) onChange({ ...value, privacy: "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info]);
  const tooLong = info && videoDurationSec ? videoDurationSec > info.maxDurationSec : false;

  if (error) return <p className="text-sm text-[#B42318]">{error}</p>;
  if (!info) return <p className="text-xs text-[#667085]">Carregando a conta do TikTok...</p>;

  return (
    <>
      <div className="flex items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {info.avatarUrl && <img src={info.avatarUrl} alt="" className="h-8 w-8 rounded-full object-cover" />}
        <p className="text-sm text-[#344054]">
          Publicando como <span className="font-semibold text-[#101828]">{info.nickname}</span>
          {info.username && <span className="text-[#667085]"> (@{info.username})</span>}
        </p>
      </div>
      <div className={BOX}>
        <label className="flex items-center justify-between gap-3 text-sm font-semibold text-[#101828]">
          Enviar como rascunho
          <input type="checkbox" checked={value.draft} onChange={(e) => set({ draft: e.target.checked })} />
        </label>
        <p className="mt-1 text-xs text-[#667085]">
          {value.draft
            ? "O post não é publicado: chega nas notificações do app do TikTok para você escolher som, efeitos e marcar pessoas, e publicar por lá."
            : "Ligue para terminar no app do TikTok (som em alta, efeitos, marcações) antes de publicar."}
        </p>
      </div>

      {!photos && (
        <div className={BOX}>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-sm font-semibold text-[#101828]">Capa do vídeo</span>
              <span className="flex items-center gap-2 text-sm text-[#344054]">
                No segundo
                <input
                  value={value.coverSeconds}
                  onChange={(e) => set({ coverSeconds: e.target.value.replace(/[^0-9.,]/g, "") })}
                  inputMode="decimal"
                  placeholder="auto"
                  className="h-9 w-20 rounded-lg border border-[#D0D5DD] bg-white px-2 text-sm outline-none focus:border-[#FE2C55]"
                />
              </span>
            </label>
            <p className="pb-2 text-xs text-[#667085]">{value.draft ? "No rascunho, a capa é escolhida no app do TikTok." : "Vazio: o TikTok escolhe."}</p>
          </div>
          <label className={`${CHECK} mt-3`}>
            <input type="checkbox" checked={value.aigc} onChange={(e) => set({ aigc: e.target.checked })} />
            Conteúdo gerado por IA (aparece o rótulo do TikTok)
          </label>
        </div>
      )}

      {photos && (
        <div className={`${BOX} flex flex-col gap-3`}>
          <label className="flex flex-col gap-1">
            <span className="flex justify-between text-sm font-semibold text-[#101828]">
              Título do post (opcional)<span className="text-xs font-normal text-[#98A2B3]">{value.title.length}/90</span>
            </span>
            <input
              value={value.title}
              onChange={(e) => set({ title: e.target.value.slice(0, 90) })}
              placeholder="Aparece em destaque acima da legenda"
              className="h-9 rounded-lg border border-[#D0D5DD] bg-white px-2 text-sm outline-none focus:border-[#FE2C55]"
            />
          </label>
          {photoCount > 1 && (
            <label className="flex items-center gap-2 text-sm text-[#344054]">
              Foto de capa
              <select
                value={Math.min(value.photoCoverIndex, photoCount - 1)}
                onChange={(e) => set({ photoCoverIndex: Number(e.target.value) })}
                className="h-9 rounded-lg border border-[#D0D5DD] bg-white px-2 text-sm outline-none focus:border-[#FE2C55]"
              >
                {Array.from({ length: photoCount }, (_, i) => (
                  <option key={i} value={i}>Foto {i + 1}</option>
                ))}
              </select>
            </label>
          )}
          {!value.draft && (
            <label className={CHECK}>
              <input type="checkbox" checked={value.autoMusic} onChange={(e) => set({ autoMusic: e.target.checked })} />
              Adicionar música automática do TikTok
            </label>
          )}
        </div>
      )}

      {tooLong && <p className="text-sm text-[#B42318]">Este vídeo passa de {info.maxDurationSec} s, o limite desta conta do TikTok.</p>}

      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-[#344054]">Quem pode ver (obrigatório)</span>
        <select
          value={value.privacy}
          onChange={(e) => set({ privacy: e.target.value as TikTokPrivacy })}
          className="h-10 rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm text-[#101828] outline-none focus:border-[#FE2C55]"
        >
          <option value="" disabled>
            Escolha...
          </option>
          {info.privacyOptions.map((p) => (
            <option key={p} value={p} disabled={p === "SELF_ONLY" && value.disclose && value.brandContent}>
              {PRIVACY_LABEL[p]}
              {p === "SELF_ONLY" && value.disclose && value.brandContent ? " (indisponível para conteúdo de marca)" : ""}
            </option>
          ))}
        </select>
      </label>

      <div className={BOX}>
        <p className="mb-2 text-sm font-semibold text-[#101828]">Permitir que outras pessoas</p>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {(
            [
              ["allowComment", "Comentem", info.commentDisabled],
              ["allowDuet", "Façam dueto", info.duetDisabled],
              ["allowStitch", "Façam stitch", info.stitchDisabled],
            ] as const
          )
            .filter(([key]) => !photos || key === "allowComment")
            .map(([key, label, disabled]) => (
            <label key={key} className={`${CHECK} ${disabled ? "opacity-50" : ""}`} title={disabled ? "Desligado nas configurações desta conta do TikTok." : undefined}>
              <input type="checkbox" checked={!disabled && value[key]} disabled={disabled} onChange={(e) => set({ [key]: e.target.checked })} />
              {label}
            </label>
          ))}
        </div>
      </div>

      <div className={BOX}>
        <label className="flex items-center justify-between gap-3 text-sm font-semibold text-[#101828]">
          Divulgar conteúdo comercial
          <input type="checkbox" checked={value.disclose} onChange={(e) => set({ disclose: e.target.checked, ...(e.target.checked ? {} : { brandOrganic: false, brandContent: false }) })} />
        </label>
        <p className="mt-1 text-xs text-[#667085]">Ligue se o vídeo promove uma marca, produto ou serviço em troca de algo de valor.</p>
        {value.disclose && (
          <div className="mt-2 flex flex-col gap-2">
            <label className={CHECK}>
              <input type="checkbox" checked={value.brandOrganic} onChange={(e) => set({ brandOrganic: e.target.checked })} />
              Sua marca (o próprio negócio do cliente)
            </label>
            <label className={CHECK}>
              <input
                type="checkbox"
                checked={value.brandContent}
                onChange={(e) => set({ brandContent: e.target.checked, ...(e.target.checked && value.privacy === "SELF_ONLY" ? { privacy: "" } : {}) })}
              />
              Conteúdo de marca (parceria com outra marca)
            </label>
            {(value.brandOrganic || value.brandContent) && (
              <p className="text-xs text-[#667085]">
                O vídeo vai aparecer com o rótulo &quot;{value.brandContent ? "Parceria paga" : "Conteúdo promocional"}&quot;.
              </p>
            )}
            {!value.brandOrganic && !value.brandContent && <p className="text-xs text-[#B42318]">Marque pelo menos uma das opções.</p>}
          </div>
        )}
      </div>

      <p className="text-xs text-[#667085]">
        Ao publicar, você concorda com a{" "}
        <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noreferrer" className="underline">
          Confirmação de Uso de Música
        </a>
        {value.disclose && value.brandContent && (
          <>
            {" "}e a{" "}
            <a href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noreferrer" className="underline">
              Política de Conteúdo de Marca
            </a>
          </>
        )}{" "}
        do TikTok. Depois de enviado, o vídeo pode levar alguns minutos para aparecer no perfil.
      </p>
    </>
  );
}
