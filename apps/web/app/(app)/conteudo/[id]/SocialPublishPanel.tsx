"use client";

import { confirmDialog } from "@/lib/dialogs";
import { TikTokIcon } from "@/components/TikTokIcon";
import { EMPTY_EXTRAS, PublishExtrasFields, extrasPayload, extrasToState, type ExtrasState } from "@/components/PublishExtrasFields";
import { useEffect, useRef, useState } from "react";
import { registerUnsavedGuard } from "@/lib/unsaved-guard";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  CalendarClock,
  ExternalLink,
  ListPlus,
  Facebook,
  Instagram,
  Linkedin,
  Youtube,
  Send,
  Zap,
} from "lucide-react";
import type {
  SocialPlatform,
  SocialPostFormat,
  SocialPostStatus,
} from "@zenite-mkt/db";
import { PlatformTimeFields } from "@/components/PlatformTimeFields";
import {
  PostPreview,
  type PreviewMedia,
  type PreviewProfile,
} from "@/components/PostPreview";
import { RescheduleSocialPostButton } from "@/components/RescheduleSocialPostButton";
import {
  VideoCoverPicker,
  emptyCover,
  useCoverPreview,
  type CoverValue,
} from "@/components/VideoCoverPicker";
import { uploadSocialMedia } from "@/lib/content-media-upload";
import { TrialReelPicker, type TrialStrategy } from "@/components/TrialReelPicker";
import { AiLabelToggle } from "@/components/AiLabelToggle";
import { ChannelSection, platformColor } from "@/components/ChannelSection";
import { formatSlot } from "@/lib/posting-queue-format";
import { AiCaptionWriter } from "@/components/AiCaptionWriter";
import { captureVideoFrame } from "@/lib/video-frame";
import { probeVideo, videoIssues, facebookReelTooLong, type VideoMeta } from "@/lib/video-rules";
import type { CaptionGroup } from "@/lib/caption-ai";
import { EMPTY_TIKTOK, TikTokPostFields, tiktokFormError, tiktokPayload, type TikTokState } from "@/components/TikTokPostFields";

export interface PanelConnection {
  platform: SocialPlatform;
  name: string;
  username?: string | null;
  avatarUrl?: string | null;
  status: "ACTIVE" | "ERROR";
  youtubeCategoryId?: string | null;
}

export interface PanelPost {
  id: string;
  platform: SocialPlatform;
  status: SocialPostStatus;
  format: SocialPostFormat;
  publishAtISO: string;
  permalink: string | null;
  lastError: string | null;
  autoScheduled: boolean;
  caption: string | null;
  collaborators: string[];
  coverOffsetMs: number | null;
  coverKey: string | null;
  trialStrategy: string | null;
  title: string | null;
  aiGenerated: boolean;
  firstComment: string | null;
  firstCommentError: string | null;
  firstCommentSent?: boolean;
  extras: unknown;
}

const ICON = {
  INSTAGRAM: Instagram,
  FACEBOOK: Facebook,
  LINKEDIN: Linkedin,
  YOUTUBE: Youtube,
  GOOGLE_BUSINESS: Send,
  TIKTOK: TikTokIcon,
} as const;
const LABEL: Record<SocialPlatform, string> = {
  INSTAGRAM: "Instagram",
  FACEBOOK: "Facebook",
  LINKEDIN: "LinkedIn",
  YOUTUBE: "YouTube",
  GOOGLE_BUSINESS: "Google",
  TIKTOK: "TikTok",
};
type CapGroup = CaptionGroup;
const CAP_GROUP_ORDER: CapGroup[] = ["META", "TIKTOK", "YOUTUBE", "LINKEDIN", "GOOGLE_BUSINESS"];
const capGroupOf = (p: SocialPlatform): CapGroup => (p === "INSTAGRAM" || p === "FACEBOOK" ? "META" : p);
/** Redes sem Stories. */
const NO_STORY_PLATFORMS: SocialPlatform[] = ["LINKEDIN", "YOUTUBE", "TIKTOK", "GOOGLE_BUSINESS"];
const FORMAT_LABEL: Record<SocialPostFormat, string> = {
  FEED: "Feed",
  REEL: "Reels / Shorts",
  STORY: "Story",
};
const STATUS: Record<SocialPostStatus, { label: string; cls: string }> = {
  SCHEDULED: { label: "Agendado", cls: "bg-[#EEF4FF] text-[#2859B8]" },
  PUBLISHING: { label: "Publicando...", cls: "bg-[#FEF3C7] text-[#92600A]" },
  PROCESSING: {
    label: "Processando vídeo",
    cls: "bg-[#FEF3C7] text-[#92600A]",
  },
  PUBLISHED: { label: "Publicado", cls: "bg-[#DCFCE7] text-[#166534]" },
  FAILED: { label: "Falhou", cls: "bg-[#FEE4E2] text-[#B42318]" },
  CANCELED: { label: "Cancelado", cls: "bg-[#F2F4F7] text-[#667085]" },
};

const CAPTION_MAX = 2200;

function fmt(iso: string) {
  return new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });
}

/** Data (AAAA-MM-DD) e hora (HH:MM) em Brasília. */
function spParts(iso: string) {
  const d = new Date(new Date(iso).getTime() - 3 * 3600_000).toISOString();
  return { date: d.slice(0, 10), time: d.slice(11, 16) };
}

/** Hoje em São Paulo, AAAA-MM-DD. */
function todaySP() {
  return new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
}

export function SocialPublishPanel({
  contentId,
  clientId,
  connections,
  posts,
  media,
  mediaCount,
  hasVideo,
  defaultCaption,
  defaultDate,
  defaultTime,
  defaultFormat,
  defaultPlatforms,
}: {
  contentId: string;
  clientId: string;
  connections: PanelConnection[];
  posts: PanelPost[];
  media: PreviewMedia[];
  mediaCount: number;
  hasVideo: boolean;
  defaultCaption: string;
  defaultDate: string | null;
  defaultTime: string;
  defaultFormat: SocialPostFormat;
  /** Redes da peça: o painel já abre com elas marcadas (as que estiverem conectadas). */
  defaultPlatforms: SocialPlatform[];
}) {
  const router = useRouter();
  const active = connections.filter((c) => c.status === "ACTIVE");
  // Já agendado: o painel abre com os dados do agendamento e o botão vira "Salvar alterações".
  // Aberto pelo calendário: ?post=<id> diz qual publicação foi clicada.
  const focusId = useSearchParams().get("post");
  const focused = focusId ? posts.find((p) => p.id === focusId) ?? null : null;
  const focusRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (focused) focusRef.current?.scrollIntoView({ block: "start" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId]);
  const scheduled = posts.filter((p) => p.status === "SCHEDULED");
  const editing = scheduled.length > 0;
  const firstScheduled = [...scheduled].sort((a, b) =>
    a.publishAtISO.localeCompare(b.publishAtISO),
  )[0];
  const igScheduled = scheduled.find((p) => p.platform === "INSTAGRAM");
  const [platforms, setPlatforms] = useState<SocialPlatform[]>(() => {
    if (editing) return Array.from(new Set(scheduled.map((p) => p.platform)));
    const preferred = active.filter((c) => defaultPlatforms.includes(c.platform)).map((c) => c.platform);
    return preferred.length ? preferred : active.map((c) => c.platform);
  });
  const [format, setFormat] = useState<SocialPostFormat>(
    firstScheduled?.format ?? defaultFormat,
  );
  const accountsFor = (list: SocialPlatform[]) =>
    active
      .filter((c) => list.includes(c.platform) && platforms.includes(c.platform))
      .map((c) => ({ platform: c.platform, name: c.name, username: c.username, pictureUrl: c.avatarUrl }));
  const [caption, setCaption] = useState(
    (igScheduled ?? firstScheduled)?.caption || defaultCaption,
  );
  // Legenda própria de cada rede (ex.: escrita pela IA). Mesmo modelo do formulário de
  // criação: um campo principal (o primeiro grupo de redes) e um por grupo nas demais.
  const [groupCaptions, setGroupCaptions] = useState<Partial<Record<CapGroup, string>>>(() => {
    const main = ((igScheduled ?? firstScheduled)?.caption ?? "").trim();
    const out: Partial<Record<CapGroup, string>> = {};
    for (const p of scheduled) {
      const g = capGroupOf(p.platform);
      if (g === "META") continue;
      const text = (p.caption ?? "").trim();
      if (text && text !== main) out[g] = p.caption ?? "";
    }
    return out;
  });
  const [captionMode, setCaptionMode] = useState<"shared" | "individual">(() => (Object.keys(groupCaptions).length ? "individual" : "shared"));
  const [youtubeTitle, setYoutubeTitle] = useState(scheduled.find((p) => p.platform === "YOUTUBE")?.title ?? "");
  const [date, setDate] = useState(() => {
    if (firstScheduled) return spParts(firstScheduled.publishAtISO).date;
    return defaultDate && defaultDate >= todaySP() ? defaultDate : todaySP();
  });
  const [time, setTime] = useState(
    firstScheduled ? spParts(firstScheduled.publishAtISO).time : defaultTime,
  );
  /** Horário próprio de cada rede (mesma data); a rede que não está aqui usa `time`. */
  const [overrides, setOverrides] = useState<
    Partial<Record<SocialPlatform, string>>
  >(() =>
    Object.fromEntries(
      scheduled.map((p) => [p.platform, spParts(p.publishAtISO).time]),
    ),
  );
  const timeOf = (p: SocialPlatform) => overrides[p] ?? time;
  const [busy, setBusy] = useState<"schedule" | "now" | string | null>(null);
  const [message, setMessage] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);
  const [collabText, setCollabText] = useState(
    (igScheduled?.collaborators ?? []).map((c) => `@${c}`).join(", "),
  );
  const [cover, setCover] = useState<CoverValue>(() => {
    if (igScheduled?.coverKey)
      return {
        ...emptyCover,
        mode: "image",
        savedKey: igScheduled.coverKey,
        savedUrl: `/api/social-posts/${igScheduled.id}/cover`,
      };
    if (igScheduled?.coverOffsetMs != null)
      return {
        ...emptyCover,
        mode: "frame",
        seconds: igScheduled.coverOffsetMs / 1000,
      };
    return emptyCover;
  });
  const igOn = platforms.includes("INSTAGRAM");
  const captionGroups = CAP_GROUP_ORDER.filter((g) => platforms.some((p) => capGroupOf(p) === g));
  const mainGroup: CapGroup = captionGroups[0] ?? "META";
  const individualCaptions = captionMode === "individual" && captionGroups.length > 1 && format !== "STORY";
  const captionOfGroup = (g: CapGroup) => (g === mainGroup ? caption : groupCaptions[g] ?? caption);
  const captionFor = (pl: SocialPlatform) => (individualCaptions ? captionOfGroup(capGroupOf(pl)) : caption);
  const groupLabel = (g: CapGroup) =>
    g === "META"
      ? platforms.filter((p) => p === "INSTAGRAM" || p === "FACEBOOK").map((p) => LABEL[p]).join(" e ") || "Instagram e Facebook"
      : g === "YOUTUBE"
        ? "YouTube (descrição)"
        : g === "GOOGLE_BUSINESS"
          ? "Google Meu Negócio"
          : LABEL[g];
  const collabAvailable = igOn && format !== "STORY";
  const coverAvailable =
    (igOn || platforms.includes("YOUTUBE") || platforms.includes("TIKTOK")) && format !== "STORY" && media.length === 1 && media[0]!.isVideo;
  // Uma capa só para as redes de vídeo; o seletor fica na primeira seção presente.
  const coverNetworks = (["INSTAGRAM", "YOUTUBE", "TIKTOK"] as SocialPlatform[]).filter((p) => platforms.includes(p));
  const coverHost = coverNetworks[0] ?? null;
  const coverPicker = coverAvailable ? (
    <VideoCoverPicker
      videoUrl={media[0]!.url}
      value={cover}
      onChange={setCover}
      networks={coverNetworks.map((p) => LABEL[p]).join(", ").replace(/, ([^,]*)$/, " e $1")}
      allowImage={igOn || platforms.includes("YOUTUBE")}
      tiktokNote={platforms.includes("TIKTOK")}
    />
  ) : null;
  const [extras, setExtras] = useState<ExtrasState>(() => {
    // Junta os extras já salvos de cada rede num estado só.
    const merged: Record<string, unknown> = {};
    for (const p of scheduled) if (p.extras && typeof p.extras === "object") Object.assign(merged, p.extras);
    return Object.keys(merged).length ? extrasToState(merged) : EMPTY_EXTRAS;
  });
  const [tiktok, setTiktok] = useState<TikTokState>(() => {
    const saved = scheduled.find((p) => p.platform === "TIKTOK")?.extras as { tiktok?: Partial<TikTokState> & { privacy?: string; coverMs?: number | null } } | null | undefined;
    const t = saved?.tiktok;
    return t ? { ...EMPTY_TIKTOK, ...t, privacy: (t.privacy ?? "") as TikTokState["privacy"], disclose: !!(t.brandOrganic || t.brandContent), title: t.title ?? "", coverSeconds: t.coverMs != null ? String(t.coverMs / 1000) : "" } : EMPTY_TIKTOK;
  });
  const [tiktokInfo, setTiktokInfo] = useState<{ maxDurationSec: number } | null>(null);
  const [videoMeta, setVideoMeta] = useState<VideoMeta | null>(null);
  const videoUrl = media.length === 1 && media[0]!.isVideo ? media[0]!.url : null;
  useEffect(() => {
    setVideoMeta(null);
    if (!videoUrl) return;
    let alive = true;
    void probeVideo(videoUrl).then((meta) => alive && setVideoMeta(meta));
    return () => {
      alive = false;
    };
  }, [videoUrl]);
  const videoProblems = videoMeta ? videoIssues(videoMeta, { platforms, format, tiktokMaxSec: tiktokInfo?.maxDurationSec ?? null }) : [];
  const videoBlock = videoProblems.find((i) => i.level === "error")?.text ?? null;
  const tiktokError = () => (platforms.includes("TIKTOK") ? tiktokFormError(tiktok, tiktokInfo, null) : null);
  const allExtras = () => ({ ...extrasPayload(extras, { platforms, format, ...extraOptions }), ...(platforms.includes("TIKTOK") ? { tiktok: tiktokPayload(tiktok) } : {}), ...(platforms.includes("FACEBOOK") && facebookReelTooLong(videoMeta, format) ? { facebook: { asVideo: true } } : {}) });
  const [extraOptions, setExtraOptions] = useState<{ locations: { id: string; name: string }[]; playlists: { id: string; title: string }[] }>({ locations: [], playlists: [] });
  const coverPreview = useCoverPreview(cover);
  const [trial, setTrial] = useState<TrialStrategy>((igScheduled?.trialStrategy as TrialStrategy) ?? "");
  const trialAvailable = igOn && format === "REEL";
  const [firstComment, setFirstComment] = useState(scheduled.find((p) => p.platform !== "LINKEDIN" && p.firstComment)?.firstComment ?? "");
  const [firstCommentLinkedIn, setFirstCommentLinkedIn] = useState(scheduled.find((p) => p.platform === "LINKEDIN" && p.firstComment)?.firstComment ?? "");
  const firstCommentMetaAvailable = format !== "STORY" && (platforms.includes("INSTAGRAM") || platforms.includes("FACEBOOK"));
  const firstCommentLinkedInAvailable = format !== "STORY" && platforms.includes("LINKEDIN");
  const [aiLabel, setAiLabel] = useState(scheduled.some((p) => (p.platform === "INSTAGRAM" || p.platform === "FACEBOOK") && p.aiGenerated));
  const collaborators = collabText
    .split(/[\s,;]+/)
    .map((x) => x.replace(/^@/, "").trim())
    .filter(Boolean);

  // O que estava salvo ao abrir (ou no último "Salvar"): base para saber se há alteração pendente.
  const snapshot = () =>
    JSON.stringify({
      platforms: [...platforms].sort(),
      format,
      caption,
      groupCaptions,
      captionMode,
      youtubeTitle,
      date,
      times: platforms.map((p) => timeOf(p)),
      collabText,
      firstComment,
      extras,
      mode: cover.mode,
      seconds: cover.seconds,
      file: cover.file?.name ?? null,
      savedKey: cover.savedKey ?? null,
      trial,
    });
  const baseline = useRef<string | null>(null);
  if (baseline.current === null) baseline.current = snapshot();
  const latest = useRef<{ dirty: () => boolean; save: () => Promise<boolean> }>({ dirty: () => false, save: async () => true });
  latest.current = {
    dirty: () => editing && snapshot() !== baseline.current,
    save: () => saveChanges(true),
  };
  useEffect(
    () =>
      registerUnsavedGuard(`social-panel-${contentId}`, {
        dirty: () => latest.current.dirty(),
        save: () => latest.current.save(),
      }),
    [contentId],
  );

  async function saveChanges(fromClose = false): Promise<boolean> {
    if (busy) return false;
    setMessage(null);
    if (collabAvailable && collaborators.length > 3) {
      setMessage({ kind: "error", text: "Collab aceita no máximo 3 perfis." });
      return false;
    }
    if (
      coverAvailable &&
      cover.mode === "image" &&
      !cover.file &&
      !cover.savedKey
    ) {
      setMessage({
        kind: "error",
        text: "Escolha a imagem da capa ou mude para Automática.",
      });
      return false;
    }
    if (platforms.includes("YOUTUBE") && !youtubeTitle.trim()) {
      setMessage({ kind: "error", text: "Dê um título para o vídeo do YouTube." });
      return false;
    }
    if (tiktokError()) {
      setMessage({ kind: "error", text: tiktokError()! });
      return false;
    }
    if (videoBlock) {
      setMessage({ kind: "error", text: videoBlock });
      return false;
    }
    const targets = scheduled.filter((p) => platforms.includes(p.platform));
    // Rede marcada agora que ainda não tinha agendamento: cria junto ao salvar.
    const added = platforms.filter((pl) => !scheduled.some((p) => p.platform === pl));
    if (!targets.length && !added.length) {
      setMessage({ kind: "error", text: "Marque ao menos uma rede agendada." });
      return false;
    }
    const when = [...targets.map((p) => p.platform), ...added]
      .map((pl) => `${LABEL[pl]} às ${timeOf(pl)}`)
      .join(" e ");
    if (
      !fromClose &&
      !(await confirmDialog(
        `Salvar alterações? Fica para ${date.split("-").reverse().join("/")}: ${when}.`,
        { title: "Salvar agendamento", confirmLabel: "Salvar" },
      ))
    )
      return false;
    setBusy("schedule");
    let coverKey: string | null =
      cover.mode === "image" ? (cover.savedKey ?? null) : null;
    if (coverAvailable && cover.mode === "image" && cover.file) {
      try {
        coverKey = (await uploadSocialMedia(contentId, cover.file)).key;
      } catch {
        setBusy(null);
        setMessage({ kind: "error", text: "Não foi possível enviar a capa." });
        return false;
      }
    }
    // Capa por momento do vídeo: o YouTube só aceita imagem, então tira o quadro aqui.
    if (coverAvailable && cover.mode === "frame" && platforms.includes("YOUTUBE") && media[0]?.isVideo) {
      try {
        const frame = await captureVideoFrame(media[0].url, cover.seconds);
        coverKey = (await uploadSocialMedia(contentId, frame)).key;
      } catch (error) {
        console.warn("youtube_frame_cover_failed", error);
      }
    }
    for (const p of targets) {
      const res = await fetch(`/api/social-posts/${p.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          publishAt: new Date(
            `${date}T${timeOf(p.platform)}:00-03:00`,
          ).toISOString(),
          format,
          caption: format === "STORY" ? "" : captionFor(p.platform),
          collaborators: collabAvailable ? collaborators : [],
          coverOffsetMs:
            coverAvailable && cover.mode === "frame"
              ? Math.round(cover.seconds * 1000)
              : null,
          coverKey: coverAvailable ? coverKey : null,
          trialStrategy: trialAvailable ? trial || null : null,
          aiGenerated: aiLabel,
          firstComment: firstCommentMetaAvailable ? firstComment : "",
          firstCommentLinkedIn: firstCommentLinkedInAvailable ? firstCommentLinkedIn : "",
          extras: allExtras(),
          ...(p.platform === "YOUTUBE" ? { title: youtubeTitle.trim() } : {}),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setBusy(null);
        setMessage({
          kind: "error",
          text: `${LABEL[p.platform]}: ${body?.error ?? "não foi possível salvar."}`,
        });
        router.refresh();
        return false;
      }
    }
    if (added.length) {
      const instantOf = (pl: SocialPlatform) => new Date(`${date}T${timeOf(pl)}:00-03:00`).toISOString();
      const res = await fetch(`/api/content/${contentId}/social-posts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          platforms: added,
          youtubeTitle: youtubeTitle.trim(),
          format,
          caption: format === "STORY" ? "" : caption,
          publishAt: instantOf(added[0]!),
          publishAtByPlatform: Object.fromEntries(added.map((pl) => [pl, instantOf(pl)])),
          now: false,
          collaborators: collabAvailable ? collaborators : [],
          coverOffsetMs: coverAvailable && cover.mode === "frame" ? Math.round(cover.seconds * 1000) : null,
          coverKey: coverAvailable ? coverKey : null,
          trialStrategy: trialAvailable ? trial || null : null,
          aiGenerated: aiLabel,
          firstComment: firstCommentMetaAvailable ? firstComment : "",
          firstCommentLinkedIn: firstCommentLinkedInAvailable ? firstCommentLinkedIn : "",
          extras: allExtras(),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setBusy(null);
        setMessage({ kind: "error", text: body?.error ?? "Não foi possível agendar a rede nova." });
        router.refresh();
        return false;
      }
    }
    setBusy(null);
    setMessage({ kind: "ok", text: "Alterações salvas." });
    baseline.current = snapshot();
    router.refresh();
    return true;
  }

  function toggle(p: SocialPlatform) {
    // LinkedIn, YouTube e Google não têm Story: ao marcar um deles, o formato volta para Feed.
    if (NO_STORY_PLATFORMS.includes(p) && !platforms.includes(p) && format === "STORY") setFormat("FEED");
    setPlatforms((prev) =>
      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p],
    );
  }

  // Fila por horários fixos: só aparece quando todas as redes marcadas têm fila cadastrada no cliente.
  const [queueNext, setQueueNext] = useState<Partial<Record<string, string[]>> | null>(null);
  const queueKey = platforms.length ? [...platforms].sort().join(",") : "";
  useEffect(() => {
    setQueueNext(null);
    if (!queueKey) return;
    let cancelled = false;
    fetch(`/api/clients/${clientId}/posting-queue?platforms=${queueKey}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { next?: Partial<Record<string, string[]>> } | null) => !cancelled && setQueueNext(data?.next ?? null))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [clientId, queueKey]);
  const queueAvailable = !!queueNext && platforms.length > 0 && platforms.every((p) => queueNext[p] !== undefined);

  async function addToQueue() {
    if (busy || !queueAvailable) return;
    setMessage(null);
    // Relê a fila na hora: outro post pode ter ocupado o horário desde que o painel abriu.
    const res = await fetch(`/api/clients/${clientId}/posting-queue?platforms=${platforms.join(",")}`);
    const data = (await res.json().catch(() => null)) as { next?: Partial<Record<string, string[]>> } | null;
    const next = data?.next ?? {};
    setQueueNext(next);
    const full = platforms.filter((p) => !next[p]?.length);
    if (full.length) {
      setMessage({ kind: "error", text: `A fila de ${full.map((p) => LABEL[p]).join(" e ")} não tem horário livre nos próximos 30 dias. Cadastre mais horários no perfil do cliente ou agende manualmente.` });
      return;
    }
    await submit(false, Object.fromEntries(platforms.map((p) => [p, new Date(next[p]![0]!)])));
  }

  async function submit(now: boolean, queue?: Record<string, Date>) {
    if (busy) return;
    setMessage(null);
    if (tiktokError()) return setMessage({ kind: "error", text: tiktokError()! });
    if (videoBlock) return setMessage({ kind: "error", text: videoBlock });
    const instants = queue ?? (Object.fromEntries(
      platforms.map((p) => [p, new Date(`${date}T${timeOf(p)}:00-03:00`)]),
    ) as Record<string, Date>);
    if (
      !now &&
      Object.values(instants).some((d) => Number.isNaN(d.getTime()))
    ) {
      setMessage({ kind: "error", text: "Escolha a hora de cada rede." });
      return;
    }
    const when = platforms
      .map((p) => `${LABEL[p]} às ${timeOf(p)}`)
      .join(" e ");
    if (
      !now &&
      !(await confirmDialog(
        queue
          ? `Adicionar à fila? ${platforms.map((p) => `${LABEL[p]} vai para ${formatSlot(instants[p]!.toISOString())}`).join("; ")}.`
          : `Agendar para ${date.split("-").reverse().join("/")} — ${when}?`,
      ))
    )
      return;
    if (
      now &&
      !(await confirmDialog(
        "Publicar agora nas redes marcadas? Isso vai ao ar imediatamente.",
      ))
    )
      return;
    if (collabAvailable && collaborators.length > 3) {
      setMessage({ kind: "error", text: "Collab aceita no máximo 3 perfis." });
      return;
    }
    if (platforms.includes("YOUTUBE") && coverAvailable && cover.mode === "image" && cover.file && cover.file.size > 2 * 1024 * 1024) {
      setMessage({ kind: "error", text: "A capa passa de 2 MB, o limite do YouTube. Escolha uma imagem menor." });
      return;
    }
    if (coverAvailable && cover.mode === "image" && !cover.file) {
      setMessage({
        kind: "error",
        text: "Escolha a imagem da capa ou mude para Automática.",
      });
      return;
    }
    setBusy(queue ? "queue" : now ? "now" : "schedule");
    let coverKey: string | null = null;
    if (coverAvailable && cover.mode === "image" && cover.file) {
      try {
        coverKey = (await uploadSocialMedia(contentId, cover.file)).key;
      } catch {
        setBusy(null);
        setMessage({ kind: "error", text: "Não foi possível enviar a capa." });
        return;
      }
    }
    // publishAt = o mais cedo (padrão); cada rede segue o próprio horário em publishAtByPlatform.
    const earliest = Math.min(
      ...Object.values(instants).map((d) => d.getTime()),
    );
    const publishAt = new Date(
      now || !Number.isFinite(earliest) ? Date.now() : earliest,
    ).toISOString();
    const publishAtByPlatform = now
      ? undefined
      : Object.fromEntries(
          Object.entries(instants).map(([p, d]) => [p, d.toISOString()]),
        );
    const res = await fetch(`/api/content/${contentId}/social-posts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        platforms,
        youtubeTitle: youtubeTitle.trim(),
        format,
        caption: format === "STORY" ? "" : caption,
        publishAt,
        publishAtByPlatform,
        now,
        collaborators: collabAvailable ? collaborators : [],
        coverOffsetMs:
          coverAvailable && cover.mode === "frame"
            ? Math.round(cover.seconds * 1000)
            : null,
        coverKey,
        trialStrategy: trialAvailable ? trial || null : null,
        aiGenerated: aiLabel,
        firstComment: firstCommentMetaAvailable ? firstComment : "",
        firstCommentLinkedIn: firstCommentLinkedInAvailable ? firstCommentLinkedIn : "",
        extras: allExtras(),
      }),
    });
    const body = await res.json().catch(() => null);
    setBusy(null);
    if (!res.ok && !body && now) {
      // Resposta cortada por tempo com o envio já em andamento no servidor.
      setMessage({ kind: "ok", text: "Enviado! Está demorando mais que o normal; acompanhe o status no calendário." });
      router.refresh();
      return;
    }
    if (!res.ok) {
      setMessage({
        kind: "error",
        text: body?.error ?? "Não foi possível agendar.",
      });
      return;
    }
    if (now) {
      const outcomes = Object.values(
        (body?.outcomes ?? {}) as Record<string, string | null>,
      );
      const failed = outcomes.filter((o) => o === "failed").length;
      setMessage(
        failed
          ? {
              kind: "error",
              text: "Uma ou mais redes falharam — veja o erro abaixo.",
            }
          : {
              kind: "ok",
              text: outcomes.includes("processing")
                ? "Enviado! O vídeo está processando e sai em alguns minutos."
                : "Publicado!",
            },
      );
    } else {
      setMessage({
        kind: "ok",
        text: "Agendado! Vai ao ar sozinho na data e hora escolhidas.",
      });
    }
    router.refresh();
  }

  async function act(postId: string, action: "cancel" | "retry" | "confirm_published", extra: Record<string, unknown> = {}) {
    if (busy) return;
    if (
      action === "cancel" &&
      !(await confirmDialog("Cancelar este agendamento?", { danger: true }))
    )
      return;
    setBusy(postId);
    const res = await fetch(`/api/social-posts/${postId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...extra }),
    });
    const body = await res.json().catch(() => null);
    setBusy(null);
    if (!res.ok)
      setMessage({
        kind: "error",
        text: body?.error ?? "Não foi possível concluir.",
      });
    router.refresh();
  }

  async function confirmPublished(postId: string) {
    if (busy) return;
    if (
      !(await confirmDialog(
        "Confirma que esta publicação já saiu no ar (você conferiu na própria rede)? Isso NÃO publica de novo, só corrige o status — clicar sem ter certeza pode esconder uma falha real.",
        { title: "Já publicou, só corrigir status", confirmLabel: "Confirmar" },
      ))
    )
      return;
    const permalink = window.prompt("Link do post na rede (opcional, Enter pra pular):", "") || null;
    await act(postId, "confirm_published", { permalink });
  }

  const history = posts.length > 0 && (
    <ul className="flex flex-col gap-2">
      {posts.map((post) => {
        const Icon = ICON[post.platform];
        const status = STATUS[post.status];
        return (
          <li
            key={post.id}
            className="flex flex-col gap-1 rounded-lg border border-[#EEF0F3] px-3 py-2.5"
          >
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Icon size={15} className="text-[#475467]" aria-hidden />
              <span className="font-medium text-[#101828]">
                {LABEL[post.platform]} · {FORMAT_LABEL[post.format]}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${status.cls}`}
              >
                {status.label}
              </span>
              {post.autoScheduled && (
                <span className="text-[11px] text-[#98A2B3]">automático</span>
              )}
              <span className="ml-auto text-xs text-[#667085]">
                {fmt(post.publishAtISO)}
              </span>
            </div>
            {post.lastError && post.status !== "PUBLISHED" && (
              <p className="text-xs text-[#B42318]">{post.lastError}</p>
            )}
            <div className="flex flex-wrap gap-3 text-xs">
              {post.permalink && (
                <a
                  href={post.permalink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#101828] hover:underline"
                >
                  Ver post <ExternalLink size={12} aria-hidden />
                </a>
              )}
              {(post.status === "SCHEDULED" || post.status === "FAILED") && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void act(post.id, "cancel")}
                  className="font-medium text-[#667085] hover:text-[#B42318] disabled:opacity-60"
                >
                  Cancelar
                </button>
              )}
              {post.status === "FAILED" && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void act(post.id, "retry")}
                  className="font-semibold text-[#FF2B00] hover:underline disabled:opacity-60"
                >
                  {busy === post.id ? "Reenviando..." : "Tentar de novo agora"}
                </button>
              )}
              {post.status === "FAILED" && post.lastError?.includes("interrompida") && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void confirmPublished(post.id)}
                  title="A publicação foi interrompida no meio, mas pode ter saído mesmo assim — confira na rede antes de usar"
                  className="font-medium text-[#667085] hover:text-[#101828] disabled:opacity-60"
                >
                  Já publicou, só corrigir
                </button>
              )}
              {(post.status === "FAILED" ||
                post.status === "SCHEDULED" ||
                post.status === "CANCELED") && (
                <RescheduleSocialPostButton
                  postId={post.id}
                  publishAtISO={post.publishAtISO}
                  label={`${LABEL[post.platform]} · ${FORMAT_LABEL[post.format]} — estava para ${fmt(post.publishAtISO)}`}
                />
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );

  const focusCard = focused && (() => {
    const Icon = ICON[focused.platform];
    const status = STATUS[focused.status];
    return (
      <div ref={focusRef} className="flex scroll-mt-4 flex-col gap-2 rounded-xl border-2 p-3" style={{ borderColor: platformColor(focused.platform) }}>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Icon size={16} style={{ color: platformColor(focused.platform) }} aria-hidden />
          <span className="font-semibold text-[#101828]">
            {LABEL[focused.platform]} · {FORMAT_LABEL[focused.format]}
          </span>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${status.cls}`}>{status.label}</span>
          <span className="ml-auto text-xs text-[#667085]">{fmt(focused.publishAtISO)}</span>
        </div>
        {focused.title && (
          <p className="text-sm text-[#344054]"><span className="font-medium text-[#667085]">Título: </span>{focused.title}</p>
        )}
        <div>
          <p className="text-xs font-medium text-[#667085]">Legenda</p>
          <p className="mt-0.5 whitespace-pre-wrap text-sm text-[#101828]">{focused.caption || "Sem legenda."}</p>
        </div>
        {focused.firstComment && (
          <div className="text-sm text-[#344054]">
            <p>
              <span className="font-medium text-[#667085]">Primeiro comentário configurado: </span>
              {focused.firstComment}
            </p>
            {focused.status === "PUBLISHED" && (
              <p className={`mt-0.5 text-xs font-medium ${focused.firstCommentSent ? "text-[#067647]" : "text-[#B42318]"}`}>
                {focused.firstCommentSent
                  ? "Comentário enviado."
                  : focused.firstCommentError
                    ? `O comentário não saiu: ${focused.firstCommentError}`
                    : "O comentário não saiu."}
              </p>
            )}
          </div>
        )}
        {focused.collaborators.length > 0 && (
          <p className="text-sm text-[#344054]"><span className="font-medium text-[#667085]">Collab: </span>{focused.collaborators.map((c) => `@${c}`).join(", ")}</p>
        )}
        {focused.lastError && focused.status !== "PUBLISHED" && <p className="text-xs text-[#B42318]">{focused.lastError}</p>}
        {focused.permalink && (
          <a href={focused.permalink} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-[#101828] hover:underline">
            Ver post <ExternalLink size={12} aria-hidden />
          </a>
        )}
        {focused.status === "SCHEDULED" && (
          <p className="text-xs text-[#667085]">Para mudar este agendamento, use o formulário abaixo.</p>
        )}
      </div>
    );
  })();

  if (connections.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        {focusCard}
        <p className="text-sm text-[#667085]">
          Este cliente ainda não tem Instagram ou Facebook conectado.{" "}
          <Link
            href={`/clientes/${clientId}#redes`}
            className="font-semibold text-[#FF2B00] hover:underline"
          >
            Conectar redes
          </Link>
        </p>
        {history}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {focusCard}
      {mediaCount === 0 && (
        <p className="rounded-lg bg-[#FEF3C7] px-3 py-2 text-xs text-[#92600A]">
          A última versão não tem arquivos da arte. Para publicar no Instagram,
          envie os arquivos em &quot;+ Nova versão&quot;.
        </p>
      )}

      {videoProblems.length > 0 && (
        <ul className="flex flex-col gap-1.5" aria-live="polite">
          {videoProblems.map((i) => (
            <li key={i.text} className={`rounded-lg px-3 py-2 text-xs font-medium ${i.level === "error" ? "bg-[#FEF3F2] text-[#B42318]" : "bg-[#FFFAEB] text-[#B54708]"}`}>
              {i.text}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap gap-2">
        {connections.map((c) => {
          const Icon = ICON[c.platform];
          const on = platforms.includes(c.platform);
          return (
            <button
              key={c.platform}
              type="button"
              disabled={c.status !== "ACTIVE"}
              onClick={() => toggle(c.platform)}
              aria-pressed={on}
              title={
                c.status !== "ACTIVE"
                  ? "Conexão com erro — reconecte no perfil do cliente"
                  : c.name
              }
              style={on ? { backgroundColor: platformColor(c.platform), borderColor: platformColor(c.platform) } : undefined}
              className={`flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-medium disabled:opacity-50 ${
                on
                  ? "text-white"
                  : "border-[#D0D5DD] bg-white text-[#344054] hover:bg-[#F9FAFB]"
              }`}
            >
              <Icon size={15} style={on ? undefined : { color: platformColor(c.platform) }} aria-hidden />
              {LABEL[c.platform]}
              <span
                className={`max-w-[120px] truncate text-xs ${on ? "text-white/70" : "text-[#98A2B3]"}`}
              >
                {c.name}
              </span>
            </button>
          );
        })}
      </div>

      {editing && (
        <p className="rounded-lg bg-[#EEF4FF] px-3 py-2 text-xs text-[#2859B8]">
          Editando o agendamento:{" "}
          {scheduled
            .map((p) => `${LABEL[p.platform]} ${fmt(p.publishAtISO)}`)
            .join(" · ")}
          . Mude o que quiser e clique em Salvar alterações.
        </p>
      )}

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-[#667085]">Formato</span>
        <div className="flex gap-1.5">
          {(["FEED", "REEL", "STORY"] as SocialPostFormat[]).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFormat(f)}
              aria-pressed={format === f}
              disabled={
                (f === "REEL" && !hasVideo) ||
                (f === "STORY" && (mediaCount !== 1 || platforms.some((pl) => NO_STORY_PLATFORMS.includes(pl))))
              }
              title={f === "STORY" && platforms.some((pl) => NO_STORY_PLATFORMS.includes(pl)) ? "LinkedIn, YouTube, TikTok e Google não têm Stories" : undefined}
              className={`h-9 flex-1 rounded-lg text-sm font-medium disabled:opacity-40 ${
                format === f
                  ? "bg-[#F2F4F7] font-semibold text-[#101828] ring-1 ring-[#101828]"
                  : "border border-[#E4E7EC] text-[#475467]"
              }`}
            >
              {FORMAT_LABEL[f]}
            </button>
          ))}
        </div>
        {mediaCount > 1 && format === "FEED" && (
          <p className="text-xs text-[#667085]">
            {mediaCount} arquivos → sai como carrossel.
          </p>
        )}
      </div>

      {captionGroups.length > 1 && format !== "STORY" && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-[#667085]">Legendas</span>
          <div className="inline-flex rounded-lg border border-[#D0D5DD] p-0.5">
            {([["shared", "Mesma em todas as redes"], ["individual", "Uma por rede"]] as const).map(([mode, label]) => (
              <button key={mode} type="button" onClick={() => setCaptionMode(mode)} aria-pressed={captionMode === mode} className={`h-8 rounded-md px-3 text-xs font-semibold ${captionMode === mode ? "bg-[#FF2B00] text-white" : "text-[#344054] hover:bg-[#F2F4F7]"}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="social-caption"
          className="flex justify-between text-xs font-medium text-[#667085]"
        >
          {individualCaptions ? `Legenda: ${groupLabel(mainGroup)}` : "Legenda"}
          <span
            className={caption.length > CAPTION_MAX ? "text-[#B42318]" : ""}
          >
            {caption.length}/{CAPTION_MAX}
          </span>
        </label>
        <textarea
          id="social-caption"
          value={format === "STORY" ? "" : caption}
          onChange={(e) => setCaption(e.target.value)}
          rows={5}
          disabled={format === "STORY"}
          placeholder={
            format === "STORY"
              ? "Story não tem legenda."
              : "Legenda com hashtags..."
          }
          className="w-full min-w-0 resize-y rounded-lg border border-[#D0D5DD] px-3 py-2 text-sm outline-none focus:border-[#FF2B00] disabled:bg-[#F9FAFB]"
        />
      </div>

      {individualCaptions &&
        captionGroups.slice(1).map((g) => {
          const text = captionOfGroup(g);
          return (
            <div key={g} className="flex flex-col gap-1.5">
              <label htmlFor={`social-caption-${g}`} className="flex justify-between text-xs font-medium text-[#667085]">
                Legenda: {groupLabel(g)}
                <span className={text.length > CAPTION_MAX ? "text-[#B42318]" : ""}>{text.length}/{CAPTION_MAX}</span>
              </label>
              <textarea
                id={`social-caption-${g}`}
                value={text}
                onChange={(e) => setGroupCaptions((prev) => ({ ...prev, [g]: e.target.value }))}
                rows={4}
                placeholder="Legenda desta rede..."
                className="w-full min-w-0 resize-y rounded-lg border border-[#D0D5DD] px-3 py-2 text-sm outline-none focus:border-[#FF2B00]"
              />
            </div>
          );
        })}

      {individualCaptions && (
        <AiCaptionWriter
          clientId={clientId}
          mainGroup={mainGroup}
          mainCaption={caption}
          targets={captionGroups.slice(1)}
          youtubeTitles={false}
          format={format}
          onCaptions={(captions) =>
            setGroupCaptions((prev) => ({ ...prev, ...Object.fromEntries(Object.entries(captions).filter(([g]) => g !== mainGroup)) }))
          }
          onTitle={() => {}}
        />
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[#667085]">
          Data
          <input
            type="date"
            value={date}
            min={todaySP()}
            onChange={(e) => {
              setDate(e.target.value);
              setOverrides({});
            }}
            className="h-10 w-full min-w-0 rounded-lg border border-[#D0D5DD] bg-white px-2 text-sm text-[#101828] outline-none focus:border-[#FF2B00]"
          />
        </label>
        {platforms.length === 0 ? (
          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[#667085]">
            Hora (Brasília)
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="h-10 w-full min-w-0 rounded-lg border border-[#D0D5DD] px-2 text-sm text-[#101828] outline-none focus:border-[#FF2B00]"
            />
          </label>
        ) : (
          <PlatformTimeFields
                clientId={clientId}
            platforms={platforms}
            date={date}
            times={Object.fromEntries(platforms.map((p) => [p, timeOf(p)]))}
            onChange={(p, value) =>
              setOverrides((prev) => ({ ...prev, [p]: value }))
            }
            labelClass="text-xs font-medium text-[#667085]"
          />
        )}
      </div>

      {(igOn || platforms.includes("FACEBOOK")) && (
        <ChannelSection group="META" accounts={accountsFor(["INSTAGRAM", "FACEBOOK"])}>
          <PublishExtrasFields
        only="META"
            clientId={clientId}
            platforms={platforms}
            format={format}
            mediaCount={media.length}
            firstImageUrl={media.find((m) => !m.isVideo)?.url ?? null}
            value={extras}
            onChange={setExtras}
            onOptions={setExtraOptions}
          />
          {firstCommentMetaAvailable && (
            <label className="flex flex-col gap-1 text-xs font-medium text-[#667085]">
              Primeiro comentário (opcional)
              <textarea
                value={firstComment}
                onChange={(e) => setFirstComment(e.target.value)}
                rows={2}
                maxLength={2200}
                placeholder="#hashtags, link ou chamada"
                className="w-full min-w-0 resize-y rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 text-sm text-[#101828] outline-none focus:border-[#FF2B00]"
              />
              <span className="font-normal">
                Sai pela própria conta logo depois do post (Instagram e Facebook).
                {scheduled.find((p) => p.platform !== "LINKEDIN" && p.firstCommentError)?.firstCommentError ? ` Última falha: ${scheduled.find((p) => p.platform !== "LINKEDIN" && p.firstCommentError)!.firstCommentError}` : ""}
              </span>
            </label>
          )}
          {collabAvailable && (
            <label className="flex flex-col gap-1 text-xs font-medium text-[#667085]">
              Collab no Instagram (opcional)
              <input
                value={collabText}
                onChange={(e) => setCollabText(e.target.value)}
                placeholder="@perfil1, @perfil2"
                className="h-10 w-full min-w-0 rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm text-[#101828] outline-none focus:border-[#FF2B00]"
              />
              <span className="font-normal">
                Até 3 perfis. Cada um recebe o convite e precisa aceitar para o post
                aparecer no perfil dele.
              </span>
            </label>
          )}
          {trialAvailable && <TrialReelPicker value={trial} onChange={setTrial} />}
          {(igOn || platforms.includes("FACEBOOK")) && <AiLabelToggle value={aiLabel} onChange={setAiLabel} />}
          {coverHost === "INSTAGRAM" && coverPicker}
        </ChannelSection>
      )}

      {platforms.includes("GOOGLE_BUSINESS") && format !== "STORY" && (
        <ChannelSection group="GOOGLE" accounts={accountsFor(["GOOGLE_BUSINESS"])}>
          <PublishExtrasFields
        only="GOOGLE"
            clientId={clientId}
            platforms={platforms}
            format={format}
            mediaCount={media.length}
            firstImageUrl={media.find((m) => !m.isVideo)?.url ?? null}
            value={extras}
            onChange={setExtras}
            onOptions={setExtraOptions}
          />
        </ChannelSection>
      )}

      {platforms.includes("TIKTOK") && (
        <ChannelSection group="TIKTOK">
          {coverHost === "TIKTOK" && coverPicker}
          {coverAvailable && coverHost !== "TIKTOK" && <p className="text-xs text-[#667085]">A capa do vídeo é a mesma escolhida na seção {coverHost === "INSTAGRAM" ? "Instagram e Facebook" : "YouTube"}.</p>}
          <TikTokPostFields photos={media.length > 0 && media.every((m) => !m.isVideo)} clientId={clientId} value={tiktok} onChange={setTiktok} onInfo={setTiktokInfo} videoDurationSec={null} />
        </ChannelSection>
      )}

      {platforms.includes("YOUTUBE") && (
        <ChannelSection group="YOUTUBE" accounts={accountsFor(["YOUTUBE"])}>
          {coverHost === "YOUTUBE" && coverPicker}
          {coverAvailable && coverHost === "INSTAGRAM" && <p className="text-xs text-[#667085]">A capa do vídeo é a mesma escolhida na seção Instagram e Facebook.</p>}
          <AiCaptionWriter
            clientId={clientId}
            mainGroup={igOn || platforms.includes("FACEBOOK") ? "META" : "YOUTUBE"}
            mainCaption={caption}
            targets={[]}
            youtubeTitles
            format={format}
            youtubeTitle={youtubeTitle}
            onCaptions={() => {}}
            onTitle={(t) => setYoutubeTitle(t.slice(0, 100))}
            onTags={(tags) => setExtras((prev) => (prev.ytTags.trim() ? prev : { ...prev, ytTags: tags.join(", ").slice(0, 500) }))}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="social-yt-title" className="flex justify-between text-xs font-medium text-[#667085]">
              Título no YouTube (obrigatório)
              <span>{youtubeTitle.length}/100</span>
            </label>
            <input id="social-yt-title" value={youtubeTitle} onChange={(e) => setYoutubeTitle(e.target.value.slice(0, 100))} placeholder="Título do vídeo no YouTube" className="h-10 rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm text-[#101828] outline-none focus:border-[#FF2B00]" />
            <span className="text-[11px] text-[#98A2B3]">A descrição do vídeo usa a legenda abaixo.</span>
          </div>
          <PublishExtrasFields
        only="YOUTUBE"
        ytChannelCategoryId={connections.find((c) => c.platform === "YOUTUBE")?.youtubeCategoryId ?? null}
            clientId={clientId}
            platforms={platforms}
            format={format}
            mediaCount={media.length}
            firstImageUrl={media.find((m) => !m.isVideo)?.url ?? null}
            value={extras}
            onChange={setExtras}
            onOptions={setExtraOptions}
          />
        </ChannelSection>
      )}

      {platforms.includes("LINKEDIN") && (
        <ChannelSection group="LINKEDIN" accounts={accountsFor(["LINKEDIN"])}>
          <PublishExtrasFields
        only="LINKEDIN"
            clientId={clientId}
            platforms={platforms}
            format={format}
            mediaCount={media.length}
            firstImageUrl={media.find((m) => !m.isVideo)?.url ?? null}
            value={extras}
            onChange={setExtras}
            onOptions={setExtraOptions}
          />
          {firstCommentLinkedInAvailable && (
            <label className="flex flex-col gap-1 text-xs font-medium text-[#667085]">
              Primeiro comentário (opcional)
              <textarea
                value={firstCommentLinkedIn}
                onChange={(e) => setFirstCommentLinkedIn(e.target.value)}
                rows={2}
                maxLength={2200}
                placeholder="#hashtags, link ou chamada"
                className="w-full min-w-0 resize-y rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 text-sm text-[#101828] outline-none focus:border-[#FF2B00]"
              />
              <span className="font-normal">
                Sai pela própria conta logo depois do post (LinkedIn).
                {scheduled.find((p) => p.platform === "LINKEDIN" && p.firstCommentError)?.firstCommentError ? ` Última falha: ${scheduled.find((p) => p.platform === "LINKEDIN" && p.firstCommentError)!.firstCommentError}` : ""}
              </span>
            </label>
          )}
        </ChannelSection>
      )}

      <PostPreview
        tiktokTitle={tiktok.title}
        igCover={coverAvailable ? coverPreview : null}
        platforms={platforms}
        format={format}
        media={media}
        caption={caption}
        captionByPlatform={individualCaptions ? Object.fromEntries(platforms.map((p) => [p, captionFor(p)])) : undefined}
        firstComment={firstCommentMetaAvailable ? firstComment : firstCommentLinkedInAvailable ? firstCommentLinkedIn : ""}
        youtubeTitle={youtubeTitle}
        profiles={Object.fromEntries(
          connections.map((c) => [
            c.platform,
            {
              name: c.name,
              username: c.username,
              avatarUrl: c.avatarUrl,
            } satisfies PreviewProfile,
          ]),
        )}
        whenLabel={`Agendado para ${date.split("-").reverse().slice(0, 2).join("/")} às ${timeOf("FACEBOOK")}`}
      />

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy !== null || platforms.length === 0}
          onClick={() => void (editing ? saveChanges() : submit(false))}
          className="flex h-10 flex-1 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-60"
          style={{ backgroundColor: "#FF2B00" }}
        >
          <CalendarClock size={16} aria-hidden />
          {editing
            ? busy === "schedule"
              ? "Salvando..."
              : "Salvar alterações"
            : busy === "schedule"
              ? "Agendando..."
              : "Agendar"}
        </button>
        {!editing && (
          <button
            type="button"
            disabled={busy !== null || platforms.length === 0}
            onClick={() => void submit(true)}
            className="flex h-10 flex-1 items-center justify-center gap-2 rounded-lg border border-[#D0D5DD] bg-white px-4 text-sm font-semibold text-[#344054] hover:bg-[#F6F7FB] disabled:opacity-60"
          >
            <Zap size={16} aria-hidden />
            {busy === "now" ? "Publicando..." : "Publicar agora"}
          </button>
        )}
        {!editing && queueAvailable && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void addToQueue()}
            className="flex h-10 flex-1 items-center justify-center gap-2 rounded-lg border border-[#D0D5DD] bg-white px-4 text-sm font-semibold text-[#344054] hover:bg-[#F6F7FB] disabled:opacity-60"
          >
            <ListPlus size={16} aria-hidden />
            {busy === "queue" ? "Agendando..." : "Adicionar à fila"}
          </button>
        )}
      </div>
      {!editing && queueAvailable && (
        <p className={`text-xs ${platforms.some((p) => !queueNext![p]!.length) ? "text-[#B42318]" : "text-[#667085]"}`}>
          Fila: {platforms.map((p) => `${LABEL[p]} ${queueNext![p]![0] ? formatSlot(queueNext![p]![0]!) : "sem horário livre nos próximos 30 dias"}`).join(" · ")}
        </p>
      )}

      {message && (
        <p
          className={`rounded-lg px-3 py-2 text-sm ${message.kind === "ok" ? "bg-[#DCFCE7] text-[#166534]" : "bg-[#FEE4E2] text-[#B42318]"}`}
        >
          {message.text}
        </p>
      )}

      {history && (
        <div className="flex flex-col gap-2 border-t border-[#EEF0F3] pt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#98A2B3]">
            Publicações
          </p>
          {history}
        </div>
      )}
    </div>
  );
}
