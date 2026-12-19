"use client";

import { useEffect, useState } from "react";
import { Bookmark, ChevronLeft, ChevronRight, Heart, MapPin, MessageCircle, MoreHorizontal, Send, Share2, ThumbsUp } from "lucide-react";
import type { SocialPlatform, SocialPostFormat } from "@zenite-mkt/db";

export interface PreviewMedia {
  url: string;
  isVideo: boolean;
  /** Capa do vídeo: imagem enviada (tem prioridade) ou segundo do vídeo. */
  poster?: string | null;
  startAt?: number | null;
}

export interface PreviewProfile {
  name: string;
  /** @ do Instagram, sem o "@". */
  username?: string | null;
  avatarUrl?: string | null;
}

const NETWORK_LABEL: Record<string, string> = { INSTAGRAM: "Instagram", FACEBOOK: "Facebook", LINKEDIN: "LinkedIn", YOUTUBE: "YouTube", TIKTOK: "TikTok", GOOGLE_BUSINESS: "Google" };
/** Limite de caracteres da legenda em cada rede. */
const CAPTION_LIMIT: Partial<Record<SocialPlatform, number>> = { INSTAGRAM: 2200, FACEBOOK: 63206, LINKEDIN: 3000, YOUTUBE: 5000, TIKTOK: 2200, GOOGLE_BUSINESS: 1500 };
const LI_CUT = 210;
/** O Instagram mostra ~125 caracteres da legenda antes do "mais". */
const IG_CUT = 125;
const FB_CUT = 240;

function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

function Avatar({ profile, size }: { profile: PreviewProfile; size: number }) {
  const [broken, setBroken] = useState(false);
  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#E4E7EC] text-[10px] font-semibold text-[#475467]"
      style={{ width: size, height: size }}
    >
      {profile.avatarUrl && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={profile.avatarUrl} alt="" className="h-full w-full object-cover" onError={() => setBroken(true)} />
      ) : (
        initialsOf(profile.name)
      )}
    </span>
  );
}

function Media({ item, className }: { item: PreviewMedia; className: string }) {
  if (item.isVideo && item.poster) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={item.poster} alt="" className={className} />;
  }
  return item.isVideo ? (
    <video key={item.startAt ?? 0.1} src={`${item.url}#t=${item.startAt ?? 0.1}`} muted playsInline preload="metadata" className={className} />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={item.url} alt="" className={className} />
  );
}

function Empty({ text }: { text: string }) {
  return <div className="flex h-full w-full items-center justify-center bg-[#F2F4F7] px-4 text-center text-xs text-[#98A2B3]">{text}</div>;
}

/** Legenda com corte no "mais", como a rede mostra; clicar expande. */
function Caption({ lead, text, cut }: { lead?: string; text: string; cut: number }) {
  const [open, setOpen] = useState(false);
  const long = text.length > cut;
  const shown = open || !long ? text : `${text.slice(0, cut).trimEnd()}…`;
  return (
    <p className="whitespace-pre-wrap break-words text-[13px] leading-[18px] text-[#101828]">
      {lead && <span className="mr-1 font-semibold">{lead}</span>}
      {shown}
      {long && !open && (
        <button type="button" onClick={() => setOpen(true)} className="ml-1 text-[#667085]">
          mais
        </button>
      )}
    </p>
  );
}

function Carousel({
  media,
  ratio,
  emptyText,
  index,
  onIndex,
  guide,
}: {
  media: PreviewMedia[];
  ratio: string;
  /** Mostrar o corte da grade do perfil (largura/altura do quadro). */
  guide?: number;
  emptyText: string;
  index: number;
  onIndex: (index: number) => void;
}) {
  const current = Math.min(index, Math.max(media.length - 1, 0));
  const setIndex = onIndex;
  return (
    <div className="relative w-full overflow-hidden bg-[#F2F4F7]" style={{ aspectRatio: ratio }}>
      {media.length === 0 ? (
        <Empty text={emptyText} />
      ) : (
        <>
          <Media item={media[current]!} className="h-full w-full object-cover" />
          {guide && current === 0 ? <GridGuide ratio={guide} /> : null}
          {media.length > 1 && (
            <>
              <span className="absolute right-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white">
                {current + 1}/{media.length}
              </span>
              {current > 0 && (
                <button type="button" aria-label="Anterior" onClick={() => setIndex(current - 1)} className="absolute left-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-[#101828]">
                  <ChevronLeft size={14} aria-hidden />
                </button>
              )}
              {current < media.length - 1 && (
                <button type="button" aria-label="Próxima" onClick={() => setIndex(current + 1)} className="absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-[#101828]">
                  <ChevronRight size={14} aria-hidden />
                </button>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Corte da grade do perfil do Instagram (miniaturas em 3:4): escurece o que some na grade
 * e marca a área segura com linha tracejada. `ratio` = largura/altura do quadro do post.
 */
function GridGuide({ ratio }: { ratio: number }) {
  const target = 3 / 4;
  const sides = ratio > target; // quadro mais largo que 3:4 corta nas laterais
  const keep = sides ? target / ratio : ratio / target;
  const cut = `${((1 - keep) / 2) * 100}%`;
  const band = "pointer-events-none absolute bg-black/45";
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      {sides ? (
        <>
          <div className={`${band} inset-y-0 left-0`} style={{ width: cut }} />
          <div className={`${band} inset-y-0 right-0`} style={{ width: cut }} />
          <div className="absolute inset-y-0 border-x-2 border-dashed border-white/90" style={{ left: cut, right: cut }} />
        </>
      ) : (
        <>
          <div className={`${band} inset-x-0 top-0`} style={{ height: cut }} />
          <div className={`${band} inset-x-0 bottom-0`} style={{ height: cut }} />
          <div className="absolute inset-x-0 border-y-2 border-dashed border-white/90" style={{ top: cut, bottom: cut }} />
        </>
      )}
      <span className="absolute left-1/2 top-1.5 -translate-x-1/2 whitespace-nowrap rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-semibold text-white">Área da grade (3:4)</span>
    </div>
  );
}

/** Miniatura do post na grade do perfil: 3 colunas, 3:4, o post novo entra primeiro. */
function ProfileGridMock({ item }: { item: PreviewMedia | undefined }) {
  return (
    <div className="rounded-xl border border-[#E4E7EC] bg-white p-2">
      <p className="mb-1.5 text-[11px] font-semibold text-[#344054]">Como fica na grade do perfil</p>
      <div className="grid grid-cols-3 gap-0.5">
        {[0, 1, 2].map((i) => (
          <div key={i} className="relative overflow-hidden bg-[#E4E7EC]" style={{ aspectRatio: "3 / 4" }}>
            {i === 0 && item ? <Media item={item} className="absolute inset-0 h-full w-full object-cover" /> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function InstagramFeed({ profile, media, caption, guide }: { profile: PreviewProfile; media: PreviewMedia[]; caption: string; guide: boolean }) {
  const handle = profile.username || profile.name;
  const [index, setIndex] = useState(0);
  const current = Math.min(index, Math.max(media.length - 1, 0));
  return (
    <div className="overflow-hidden rounded-xl border border-[#E4E7EC] bg-white">
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <Avatar profile={profile} size={32} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[#101828]">{handle}</span>
        <MoreHorizontal size={16} className="text-[#101828]" aria-hidden />
      </div>
      <Carousel media={media} ratio="4 / 5" emptyText="Anexe a arte para ver como fica" index={current} onIndex={setIndex} guide={guide ? 4 / 5 : undefined} />
      <div className="relative flex items-center gap-3.5 px-3 pb-1 pt-3 text-[#101828]">
        <Heart size={22} aria-hidden />
        <MessageCircle size={22} aria-hidden />
        <Send size={22} aria-hidden />
        {media.length > 1 && (
          <span className="pointer-events-none absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 gap-1 pt-1" aria-hidden>
            {media.slice(0, 10).map((_, i) => (
              <span key={i} className={`h-1.5 w-1.5 rounded-full ${i === current ? "bg-[#0095F6]" : "bg-[#C7CCD4]"}`} />
            ))}
          </span>
        )}
        <Bookmark size={22} className="ml-auto" aria-hidden />
      </div>
      <div className="px-3 pb-3.5 pt-1.5">
        {caption ? <Caption lead={handle} text={caption} cut={IG_CUT} /> : <p className="text-[13px] leading-[18px] text-[#98A2B3]">A legenda aparece aqui.</p>}
      </div>
    </div>
  );
}

function VerticalFrame({ profile, media, caption, story, guide }: { profile: PreviewProfile; media: PreviewMedia[]; caption: string; story: boolean; guide?: boolean }) {
  const handle = profile.username || profile.name;
  const first = media[0];
  return (
    <div className="relative mx-auto w-full max-w-[230px] overflow-hidden rounded-2xl bg-black" style={{ aspectRatio: "9 / 16" }}>
      {first ? <Media item={first} className="h-full w-full object-cover" /> : <Empty text="Anexe a arte para ver como fica" />}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/35 via-transparent to-black/55" />
      {story && <div className="absolute inset-x-3 top-2.5 h-0.5 rounded-full bg-white/80" />}
      <div className={`absolute inset-x-3 flex items-center gap-2 ${story ? "top-5" : "bottom-4"}`}>
        {story ? (
          <>
            <Avatar profile={profile} size={26} />
            <span className="truncate text-xs font-semibold text-white">{handle}</span>
          </>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col gap-2 pr-12 text-white">
            <span className="flex items-center gap-1.5 text-xs font-semibold">
              <Avatar profile={profile} size={22} />
              <span className="truncate">{handle}</span>
            </span>
            {caption && <p className="line-clamp-2 break-words text-[11px] leading-[15px]">{caption}</p>}
          </div>
        )}
      </div>
      {guide && first ? <GridGuide ratio={9 / 16} /> : null}
      {!story && (
        <div className="absolute bottom-24 right-2.5 flex flex-col items-center gap-4 text-white">
          <Heart size={20} aria-hidden />
          <MessageCircle size={20} aria-hidden />
          <Send size={20} aria-hidden />
        </div>
      )}
    </div>
  );
}

function TikTokFrame({ profile, media, caption, title }: { profile: PreviewProfile; media: PreviewMedia[]; caption: string; title?: string }) {
  const handle = profile.username || profile.name;
  const first = media[0];
  const photos = media.length > 1 && media.every((m) => !m.isVideo);
  return (
    <div className="relative mx-auto w-full max-w-[230px] overflow-hidden rounded-2xl bg-black" style={{ aspectRatio: "9 / 16" }}>
      {first ? <Media item={first} className="h-full w-full object-cover" /> : <Empty text="Anexe a arte para ver como fica" />}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/30 via-transparent to-black/60" />
      <div className="absolute inset-x-0 top-2.5 flex justify-center gap-3 text-[11px] font-semibold text-white/70">
        <span>Seguindo</span>
        <span className="text-white">Para você</span>
      </div>
      {photos && (
        <div className="absolute inset-x-0 bottom-[88px] flex justify-center gap-1">
          {media.slice(0, 12).map((_, i) => (
            <span key={i} className={`h-1 w-1 rounded-full ${i === 0 ? "bg-white" : "bg-white/40"}`} />
          ))}
        </div>
      )}
      <div className="absolute inset-x-3 bottom-4 flex min-w-0 flex-col gap-1 pr-12 text-white">
        <span className="truncate text-xs font-semibold">@{handle}</span>
        {title && <p className="truncate text-[11px] font-semibold">{title}</p>}
        {caption && <p className="line-clamp-2 break-words text-[11px] leading-[15px]">{caption}</p>}
      </div>
      <div className="absolute bottom-20 right-2.5 flex flex-col items-center gap-4 text-white">
        <Avatar profile={profile} size={30} />
        <Heart size={20} aria-hidden />
        <MessageCircle size={20} aria-hidden />
        <Bookmark size={20} aria-hidden />
        <Share2 size={20} aria-hidden />
      </div>
    </div>
  );
}

function FacebookPost({ profile, media, caption, whenLabel }: { profile: PreviewProfile; media: PreviewMedia[]; caption: string; whenLabel: string }) {
  const first = media[0];
  return (
    <div className="overflow-hidden rounded-xl border border-[#E4E7EC] bg-white">
      <div className="flex items-center gap-2.5 px-3 py-3">
        <Avatar profile={profile} size={38} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-[#101828]">{profile.name}</p>
          <p className="truncate text-[11px] text-[#667085]">{whenLabel}</p>
        </div>
        <MoreHorizontal size={16} className="text-[#667085]" aria-hidden />
      </div>
      {caption && (
        <div className="px-3 pb-3">
          <Caption text={caption} cut={FB_CUT} />
        </div>
      )}
      <div className="relative w-full bg-[#F2F4F7]">
        {first ? (
          <>
            <Media item={first} className="block max-h-[420px] w-full object-cover" />
            {media.length > 1 && (
              <span className="absolute bottom-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white">+{media.length - 1} fotos</span>
            )}
          </>
        ) : (
          <div className="h-48">
            <Empty text="Anexe a arte para ver como fica" />
          </div>
        )}
      </div>
      <div className="mx-3 grid grid-cols-3 border-t border-[#EEF0F3] py-2 text-[11px] font-medium text-[#667085]">
        <span className="flex min-w-0 items-center justify-center gap-1">
          <ThumbsUp size={14} className="shrink-0" aria-hidden /> <span className="truncate">Curtir</span>
        </span>
        <span className="flex min-w-0 items-center justify-center gap-1">
          <MessageCircle size={14} className="shrink-0" aria-hidden /> <span className="truncate">Comentar</span>
        </span>
        <span className="flex min-w-0 items-center justify-center gap-1">
          <Share2 size={14} className="shrink-0" aria-hidden /> <span className="truncate">Enviar</span>
        </span>
      </div>
    </div>
  );
}

function LinkedInPost({ profile, media, caption, whenLabel, comment }: { profile: PreviewProfile; media: PreviewMedia[]; caption: string; whenLabel: string; comment?: string }) {
  const [index, setIndex] = useState(0);
  return (
    <div className="overflow-hidden rounded-xl border border-[#E4E7EC] bg-white">
      <div className="flex items-center gap-2.5 px-3 py-3">
        <Avatar profile={profile} size={38} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-[#101828]">{profile.name}</p>
          <p className="truncate text-[11px] text-[#667085]">{whenLabel}</p>
        </div>
        <span className="text-xs font-semibold text-[#0A66C2]">+ Seguir</span>
      </div>
      {caption && (
        <div className="px-3 pb-3">
          <Caption text={caption} cut={LI_CUT} />
        </div>
      )}
      {media.length > 1 ? (
        <Carousel media={media} ratio="1 / 1" emptyText="Anexe a arte para ver como fica" index={index} onIndex={setIndex} />
      ) : media[0] ? (
        <Media item={media[0]} className="block max-h-[420px] w-full object-cover" />
      ) : (
        <div className="h-48 bg-[#F2F4F7]">
          <Empty text="Anexe a arte para ver como fica" />
        </div>
      )}
      <div className="mx-3 grid grid-cols-3 border-t border-[#EEF0F3] py-2 text-[11px] font-medium text-[#667085]">
        <span className="flex items-center justify-center gap-1"><ThumbsUp size={14} aria-hidden /> Gostei</span>
        <span className="flex items-center justify-center gap-1"><MessageCircle size={14} aria-hidden /> Comentar</span>
        <span className="flex items-center justify-center gap-1"><Send size={14} aria-hidden /> Enviar</span>
      </div>
      {comment && <FirstComment profile={profile} text={comment} />}
    </div>
  );
}

/** Vídeo em pé (altura maior que a largura): no YouTube vira Shorts. */
function useIsVertical(item: PreviewMedia | undefined): boolean {
  const [vertical, setVertical] = useState(false);
  const url = item?.isVideo ? item.url : null;
  useEffect(() => {
    setVertical(false);
    if (!url) return;
    const probe = document.createElement("video");
    probe.preload = "metadata";
    probe.muted = true;
    probe.onloadedmetadata = () => setVertical(probe.videoHeight > probe.videoWidth);
    probe.src = url;
    return () => {
      probe.onloadedmetadata = null;
      probe.removeAttribute("src");
      probe.load();
    };
  }, [url]);
  return vertical;
}

function YouTubeCard({ profile, media, title, caption, format }: { profile: PreviewProfile; media: PreviewMedia[]; title: string; caption: string; format: SocialPostFormat }) {
  const first = media[0];
  const vertical = useIsVertical(first);
  if (first && (format === "REEL" || vertical)) {
    // Shorts: tela cheia em 9:16, título e canal por cima do vídeo.
    return (
      <div className="relative mx-auto w-full max-w-[260px] overflow-hidden rounded-2xl bg-black" style={{ aspectRatio: "9 / 16" }}>
        <Media item={first} className="absolute inset-0 h-full w-full object-cover" />
        <span className="absolute left-3 top-3 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white">Shorts</span>
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-3 pb-3 pt-10">
          <div className="flex items-center gap-2">
            <Avatar profile={profile} size={24} />
            <span className="truncate text-[12px] font-semibold text-white">{profile.username ? `@${profile.username}` : profile.name}</span>
            <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-black">Inscrever-se</span>
          </div>
          <p className="mt-1.5 line-clamp-2 text-[12px] leading-4 text-white">{title || "Sem título"}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-xl border border-[#E4E7EC] bg-white">
      <div className="relative w-full bg-black" style={{ aspectRatio: "16 / 9" }}>
        {first ? <Media item={first} className="absolute inset-0 h-full w-full object-cover" /> : <Empty text="Anexe o vídeo para ver como fica" />}
      </div>
      <div className="flex gap-2.5 px-3 py-3">
        <Avatar profile={profile} size={34} />
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-[13px] font-semibold leading-[18px] text-[#101828]">{title || "Sem título"}</p>
          <p className="truncate text-[11px] text-[#667085]">{profile.name}</p>
          {caption && <p className="mt-1 line-clamp-2 text-[11px] text-[#667085]">{caption}</p>}
        </div>
      </div>
    </div>
  );
}

function FirstComment({ profile, text }: { profile: PreviewProfile; text: string }) {
  return (
    <div className="flex gap-2 border-t border-[#EEF0F3] px-3 py-2.5">
      <Avatar profile={profile} size={24} />
      <p className="min-w-0 flex-1 whitespace-pre-wrap break-words rounded-lg bg-[#F2F4F7] px-2.5 py-1.5 text-[12px] leading-4 text-[#101828]">
        <span className="mr-1 font-semibold">{profile.username || profile.name}</span>
        {text}
      </p>
    </div>
  );
}

/** Avisos do que a rede vai cortar ou recusar. */
export function previewWarnings(input: { platform: SocialPlatform; format: SocialPostFormat; caption: string; media: PreviewMedia[]; title?: string }): string[] {
  const out: string[] = [];
  const { platform, format, caption, media } = input;
  const limit = CAPTION_LIMIT[platform];
  if (limit && format !== "STORY" && caption.length > limit) out.push(`Legenda com ${caption.length} caracteres: o ${NETWORK_LABEL[platform]} aceita até ${limit}.`);
  const tags = (caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).length;
  if (platform === "INSTAGRAM" && tags > 30) out.push(`${tags} hashtags: o Instagram recusa mais de 30.`);
  if (platform === "INSTAGRAM" && format === "FEED" && media.length > 10) out.push("O carrossel do Instagram aceita até 10 arquivos.");
  if (platform === "INSTAGRAM" && format === "FEED" && media.length >= 1 && !media[0]!.isVideo) out.push("No feed, o Instagram mostra a arte em 4:5 ou 1:1. Imagem mais alta que 4:5 é cortada.");
  if ((format === "REEL" || format === "STORY") && media.length > 0) out.push("Reels e Stories ocupam a tela em 9:16. Arte em outro formato ganha bordas ou corte.");
  if (platform === "LINKEDIN" && media.length > 1 && media.some((m) => m.isVideo)) out.push("O carrossel do LinkedIn vira PDF e não aceita vídeo.");
  else if (platform === "LINKEDIN" && media.length > 1) out.push(`No LinkedIn, as ${media.length} imagens saem como carrossel em PDF. O título do documento é a primeira linha da legenda.`);
  if (platform === "YOUTUBE" && !input.title?.trim()) out.push("Falta o título do vídeo no YouTube.");
  if (platform === "FACEBOOK" && format === "REEL") out.push("Reels do Facebook: vídeo vertical de 3 a 90 segundos. Fora disso o Facebook recusa.");
  if (platform === "GOOGLE_BUSINESS" && media.some((m) => m.isVideo)) out.push("O Google Meu Negócio não publica vídeo pelo portal: só a imagem vai.");
  if (platform === "TIKTOK" && media.length > 1 && media.some((m) => m.isVideo)) out.push("O TikTok aceita um vídeo ou só fotos, sem misturar.");
  if (platform === "TIKTOK" && media.length > 35) out.push("O TikTok aceita até 35 fotos por post.");
  return out;
}

function GooglePost({ profile, media, caption }: { profile: PreviewProfile; media: PreviewMedia[]; caption: string }) {
  const first = media[0];
  return <div className="overflow-hidden rounded-xl border border-[#E4E7EC] bg-white"><div className="flex items-center gap-2.5 px-3 py-3"><span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F2F4F7]"><MapPin size={18} className="text-[#4285F4]" /></span><div className="min-w-0 flex-1"><p className="truncate text-[13px] font-semibold text-[#101828]">{profile.name}</p><p className="text-[11px] text-[#667085]">Atualização no Google</p></div></div>{caption && <div className="px-3 pb-3"><Caption text={caption} cut={FB_CUT} /></div>}{first && <Media item={first} className="block max-h-[420px] w-full object-cover" />}<div className="border-t border-[#EEF0F3] px-3 py-2 text-center text-xs font-semibold text-[#1A73E8]">Ver perfil da empresa</div></div>;
}

/**
 * Simulação de como a publicação vai aparecer (Instagram feed/Reels/Story e
 * Facebook). É aproximada: serve para ver enquadramento da arte e quanto da
 * legenda aparece antes do "mais", não para ser pixel-perfect.
 */
export function PostPreview({
  platforms,
  format,
  media,
  caption,
  profiles,
  whenLabel,
  igCover,
  captionByPlatform,
  firstComment,
  youtubeTitle,
  tiktokTitle,
}: {
  /** Título do post de fotos do TikTok. */
  tiktokTitle?: string;
  platforms: SocialPlatform[];
  format: SocialPostFormat;
  media: PreviewMedia[];
  caption: string;
  profiles: Partial<Record<SocialPlatform, PreviewProfile>>;
  /** Ex.: "Agendado para 29/10 às 13:00". */
  whenLabel: string;
  /** Capa escolhida para o vídeo único (Instagram, YouTube e TikTok). */
  igCover?: { imageUrl: string | null; seconds: number | null } | null;
  /** Legenda própria de cada rede (quando o post usa legendas separadas). */
  captionByPlatform?: Partial<Record<SocialPlatform, string>>;
  /** Primeiro comentário automático (Instagram, Facebook, LinkedIn). */
  firstComment?: string;
  youtubeTitle?: string;
}) {
  const networks: SocialPlatform[] = platforms.filter((p) => p in NETWORK_LABEL);
  const [picked, setPicked] = useState<SocialPlatform | null>(null);
  const [gridGuide, setGridGuide] = useState(true);
  if (networks.length === 0) return null;
  const platform = picked && networks.includes(picked) ? picked : networks[0]!;
  const profile = profiles[platform] ?? { name: "Seu perfil" };
  const text = format === "STORY" ? "" : captionByPlatform?.[platform] ?? caption;
  const comment = format !== "STORY" && (platform === "INSTAGRAM" || platform === "FACEBOOK" || platform === "LINKEDIN") ? firstComment?.trim() || "" : "";
  const warnings = previewWarnings({ platform, format, caption: text, media, title: youtubeTitle });
  // Capa no YouTube: imagem enviada ou o quadro escolhido (o portal tira a foto do momento).
  const ytMedia = media.length >= 1 && media[0]!.isVideo && igCover && (igCover.imageUrl || igCover.seconds != null) ? [{ ...media[0]!, poster: igCover.imageUrl, startAt: igCover.seconds }] : media.slice(0, 1);
  // TikTok: capa só por momento do vídeo (imagem enviada não vale lá).
  const ttMedia = media.length === 1 && media[0]!.isVideo && igCover?.seconds != null ? [{ ...media[0]!, startAt: igCover.seconds }] : media;
  const igMedia = igCover && format !== "STORY" && media.length === 1 && media[0]!.isVideo ? [{ ...media[0]!, poster: igCover.imageUrl, startAt: igCover.seconds }] : media;

  return (
    <div className="mx-auto flex w-full max-w-[340px] flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-[#98A2B3]">Pré-visualização</span>
        {networks.length > 1 && (
          <div className="flex flex-wrap justify-end gap-1">
            {networks.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPicked(p)}
                aria-pressed={p === platform}
                className={`h-7 rounded-md px-2 text-xs font-medium ${p === platform ? "bg-[#101828] text-white" : "border border-[#E4E7EC] text-[#475467]"}`}
              >
                {NETWORK_LABEL[p]}
              </button>
            ))}
          </div>
        )}
      </div>

      {platform === "INSTAGRAM" && format === "FEED" && <InstagramFeed profile={profile} media={igMedia} caption={text} guide={gridGuide} />}
      {platform === "INSTAGRAM" && format !== "FEED" && <VerticalFrame profile={profile} media={igMedia} caption={text} story={format === "STORY"} guide={gridGuide && format === "REEL"} />}
      {platform === "INSTAGRAM" && format !== "STORY" && igMedia.length > 0 && (
        <>
          <label className="flex items-center gap-2 text-[11px] text-[#667085]">
            <input type="checkbox" checked={gridGuide} onChange={(e) => setGridGuide(e.target.checked)} className="accent-[#FF2B00]" />
            Mostrar corte da grade do perfil. Textos, logo e rostos da capa devem ficar dentro da área tracejada.
          </label>
          <ProfileGridMock item={igMedia[0]} />
        </>
      )}
      {platform === "FACEBOOK" && format === "STORY" && <VerticalFrame profile={profile} media={media} caption="" story />}
      {platform === "FACEBOOK" && format !== "STORY" && <FacebookPost profile={profile} media={media} caption={text} whenLabel={whenLabel} />}
      {platform === "GOOGLE_BUSINESS" && <GooglePost profile={profile} media={media.slice(0, 1)} caption={text} />}
      {platform === "LINKEDIN" && <LinkedInPost profile={profile} media={media} caption={text} whenLabel={whenLabel} comment={comment} />}
      {platform === "TIKTOK" && <TikTokFrame profile={profile} media={ttMedia} caption={text} title={media.some((m) => m.isVideo) ? undefined : tiktokTitle} />}
      {platform === "YOUTUBE" && <YouTubeCard profile={profile} media={ytMedia} title={youtubeTitle ?? ""} caption={text} format={format} />}
      {comment && (platform === "INSTAGRAM" || platform === "FACEBOOK") && format !== "STORY" && (
        <div className="overflow-hidden rounded-xl border border-[#E4E7EC] bg-white">
          <p className="px-3 pt-2 text-[11px] font-semibold uppercase tracking-wide text-[#98A2B3]">Primeiro comentário</p>
          <FirstComment profile={profile} text={comment} />
        </div>
      )}
      {warnings.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-[#FEDF89] bg-[#FFFAEB] px-3 py-2 text-[11px] leading-4 text-[#B54708]">
          {warnings.map((w) => (
            <li key={w}>• {w}</li>
          ))}
        </ul>
      )}

      <p className="text-center text-[11px] leading-4 text-[#98A2B3]">Simulação aproximada: o visual final pode variar um pouco em cada aparelho.</p>
    </div>
  );
}
