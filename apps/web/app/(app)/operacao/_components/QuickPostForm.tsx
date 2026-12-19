"use client";

import { confirmDialog } from "@/lib/dialogs";
import { TikTokIcon } from "@/components/TikTokIcon";
import { ChannelSection, platformColor } from "@/components/ChannelSection";
import { captureVideoFrame } from "@/lib/video-frame";
import { probeVideo, videoIssues, facebookReelTooLong, type VideoMeta } from "@/lib/video-rules";
import { EMPTY_EXTRAS, PublishExtrasFields, extrasPayload, type ExtrasState } from "@/components/PublishExtrasFields";
import { useEffect, useMemo, useState } from "react";
import { useSubmitGuard } from "@/lib/useSubmitGuard";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { CalendarClock, ListPlus, Facebook, Film, ImagePlus, Instagram, Linkedin, Youtube, MapPin, MessageCircle, X, Zap } from "lucide-react";
import type { SocialPlatform, SocialPostFormat } from "@zenite-mkt/db";
import { CONTENT_MEDIA_MAX_FILES, isVideoType, validateContentMediaFile } from "@/lib/content-media";
import { uploadSocialMedia, type UploadedMedia } from "@/lib/content-media-upload";
import { formatBytes } from "@/lib/media";
import { quickPostMediaError } from "@/lib/social-quick-post";
import { EMPTY_TIKTOK, TikTokPostFields, tiktokFormError, tiktokPayload, type TikTokState } from "@/components/TikTokPostFields";
import { PlatformTimeFields } from "@/components/PlatformTimeFields";
import { PostPreview, type PreviewProfile } from "@/components/PostPreview";
import { useCoverPreview } from "@/components/VideoCoverPicker";
import { TrialReelPicker, type TrialStrategy } from "@/components/TrialReelPicker";
import { AiLabelToggle } from "@/components/AiLabelToggle";
import { formatSlot } from "@/lib/posting-queue-format";
import { AiCaptionWriter } from "@/components/AiCaptionWriter";
import { buildRepeatDates, STORY_REPEAT_MAX, STORY_REPEAT_MAX_DAYS } from "@/lib/story-repeat";

/** Cliente com Instagram/Facebook conectado — só esses aparecem na publicação direta. */
export interface QuickPostClient {
  id: string;
  name: string;
  defaultPublishTime: string;
  hasAvatar: boolean;
  connections: { platform: SocialPlatform; name: string; username?: string | null; pictureUrl?: string | null; active: boolean; youtubeCategoryId?: string | null }[];
  /** Perfis já usados em collab deste cliente (sem @), para sugerir de novo. */
  collabHandles: string[];
}

interface PendingMedia {
  id: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
}
/** Publicação já criada com arte enviada, mas nunca chegou a ser agendada. */
interface PendingQuickPost {
  id: string;
  title: string | null;
  caption: string | null;
  createdAt: string;
  platforms: SocialPlatform[];
  format: SocialPostFormat;
  pendingCoverKey: string | null;
  media: PendingMedia[];
}

const ICON = { INSTAGRAM: Instagram, FACEBOOK: Facebook, LINKEDIN: Linkedin, YOUTUBE: Youtube, GOOGLE_BUSINESS: MapPin, TIKTOK: TikTokIcon } as const;
const YT_COVER_MAX_BYTES = 2 * 1024 * 1024;
const addDaysYmd = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const LABEL: Record<SocialPlatform, string> = { INSTAGRAM: "Instagram", FACEBOOK: "Facebook", LINKEDIN: "LinkedIn", YOUTUBE: "YouTube", GOOGLE_BUSINESS: "Google", TIKTOK: "TikTok" };
/** Redes que não publicam Story nem carrossel por este sistema. */
const NO_STORY_OR_CAROUSEL: SocialPlatform[] = ["YOUTUBE", "GOOGLE_BUSINESS"];
/** O LinkedIn não tem Story; carrossel sai como documento PDF. */
const NO_STORY: SocialPlatform[] = ["LINKEDIN", "TIKTOK", ...NO_STORY_OR_CAROUSEL];
/** Botões de formato: "Carrossel" é Feed com 2 a 10 arquivos (a Meta publica como CAROUSEL_ALBUM). */
type FormatChoice = "POST" | "CAROUSEL" | "REEL" | "STORY";
const FORMAT_CHOICES: Array<{ id: FormatChoice; label: string; format: SocialPostFormat }> = [
  { id: "POST", label: "Post", format: "FEED" },
  { id: "CAROUSEL", label: "Carrossel", format: "FEED" },
  { id: "REEL", label: "Reels / Shorts", format: "REEL" },
  { id: "STORY", label: "Story", format: "STORY" },
];
const CAPTION_MAX = 2200;

/** Grupos de legenda no modo "legendas individuais": Instagram e Facebook dividem a mesma. */
type CaptionGroup = "META" | "YOUTUBE" | "LINKEDIN" | "GOOGLE_BUSINESS" | "TIKTOK";
const CAPTION_GROUP_ORDER: CaptionGroup[] = ["META", "TIKTOK", "YOUTUBE", "LINKEDIN", "GOOGLE_BUSINESS"];
const captionGroupOf = (p: SocialPlatform): CaptionGroup => (p === "INSTAGRAM" || p === "FACEBOOK" ? "META" : p);
function captionGroupLabel(group: CaptionGroup, platforms: SocialPlatform[]): string {
  if (group === "META") return platforms.includes("INSTAGRAM") && platforms.includes("FACEBOOK") ? "Instagram e Facebook" : platforms.includes("INSTAGRAM") ? "Instagram" : "Facebook";
  return group === "YOUTUBE" ? "YouTube (descrição)" : group === "LINKEDIN" ? "LinkedIn" : group === "TIKTOK" ? "TikTok" : "Google Meu Negócio";
}

const INPUT = "h-10 w-full min-w-0 rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm text-[#101828] outline-none focus:border-[#FF2B00]";
const FIELD_LABEL = "text-sm font-medium text-[#344054]";

/** Hoje em São Paulo, AAAA-MM-DD. */
export function todaySP(): string {
  return new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
}

/** Próxima hora cheia em São Paulo ("14:00"), pra quando o dia escolhido é hoje. */
function nextRoundHourSP(): string {
  const hour = (new Date(Date.now() - 3 * 3600_000).getUTCHours() + 1) % 24;
  return `${String(hour).padStart(2, "0")}:00`;
}

function defaultTimeFor(date: string, client: QuickPostClient | undefined): string {
  const preferred = client?.defaultPublishTime ?? "10:00";
  if (date !== todaySP()) return preferred;
  const nowTime = new Date(Date.now() - 3 * 3600_000).toISOString().slice(11, 16);
  return preferred > nowTime ? preferred : nextRoundHourSP();
}

function activePlatforms(client: QuickPostClient | undefined): SocialPlatform[] {
  return client ? client.connections.filter((c) => c.active).map((c) => c.platform) : [];
}

/**
 * Formulário da publicação direta (cliente → redes → formato → arte → legenda).
 * - `mode="schedule"` (Calendário): data/hora por rede, Agendar e, no dia de hoje, Publicar agora.
 * - `mode="instant"` (Operação > Publicação): sem data nem hora, só Publicar agora.
 * Monta limpo a cada vez (o modal desmonta ao fechar; a página troca a `key`).
 */
export function QuickPostForm({
  mode,
  clients,
  initialDate,
  initialClientId,
  source,
  onClose,
  onReset,
  onBusyChange,
}: {
  mode: "schedule" | "instant";
  clients: QuickPostClient[];
  initialDate?: string;
  initialClientId?: string;
  /** Vai na nota da versão ("Enviada pelo Calendário"). */
  source: string;
  /** Modal: botão Fechar depois de concluir. */
  onClose?: () => void;
  /** Página: botão "Fazer outra publicação". */
  onReset?: () => void;
  /** Avisa quando começa/termina um envio (o modal não deixa fechar no meio). */
  onBusyChange?: (busy: boolean) => void;
}) {
  const router = useRouter();
  const instant = mode === "instant";
  const startDate = !initialDate || initialDate < todaySP() ? todaySP() : initialDate;
  const preset = clients.find((c) => c.id === initialClientId) ?? (clients.length === 1 ? clients[0] : undefined);

  const [clientId, setClientId] = useState(preset?.id ?? "");
  const [platforms, setPlatforms] = useState<SocialPlatform[]>(() => activePlatforms(preset));
  const [format, setFormat] = useState<SocialPostFormat>("FEED");
  const [carousel, setCarousel] = useState(false);
  const formatChoice: FormatChoice = format === "FEED" ? (carousel ? "CAROUSEL" : "POST") : format;
  const [files, setFiles] = useState<File[]>([]);
  // Retomar publicação com arte já enviada antes (a pessoa fechou no meio, ou o passo final falhou).
  const [pendingItems, setPendingItems] = useState<PendingQuickPost[]>([]);
  const [showPendingPicker, setShowPendingPicker] = useState(false);
  const [resuming, setResuming] = useState<{ contentId: string; media: PendingMedia[]; coverKey: string | null } | null>(null);
  // Collab (até 3 perfis) e capa do vídeo, só no Instagram.
  const [collabText, setCollabText] = useState("");
  const [firstComment, setFirstComment] = useState("");
  const [firstCommentLinkedIn, setFirstCommentLinkedIn] = useState("");
  const [coverMode, setCoverMode] = useState<"auto" | "frame" | "image">("auto");
  const [coverSeconds, setCoverSeconds] = useState("0");
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [trial, setTrial] = useState<TrialStrategy>("");
  const [aiLabel, setAiLabel] = useState(false);
  const coverPreview = useCoverPreview({ mode: coverMode, seconds: Number(coverSeconds) || 0, file: coverFile });
  const [title, setTitle] = useState("");
  const [caption, setCaption] = useState("");
  const [captionMode, setCaptionMode] = useState<"shared" | "individual">("shared");
  const [groupCaptions, setGroupCaptions] = useState<Partial<Record<CaptionGroup, string>>>({});
  const captionGroups = CAPTION_GROUP_ORDER.filter((g) => platforms.some((p) => captionGroupOf(p) === g));
  const individualCaptions = captionMode === "individual" && captionGroups.length > 1 && format !== "STORY";
  // A primeira rede usa o campo principal; as outras começam com o mesmo texto até serem editadas.
  const captionOfGroup = (g: CaptionGroup) => (g === captionGroups[0] ? caption : groupCaptions[g] ?? caption);
  const [youtubeTitle, setYoutubeTitle] = useState("");
  const [googleCallToAction, setGoogleCallToAction] = useState("");
  const [googleCallToActionUrl, setGoogleCallToActionUrl] = useState("");
  const [date, setDate] = useState(startDate);
  // Story recorrente: mesmo Story em vários dias (todo dia por N dias ou dias fixos da semana).
  const [repeatMode, setRepeatMode] = useState<"none" | "daily" | "weekly">("none");
  const [repeatDays, setRepeatDays] = useState("7");
  const [repeatWeekdays, setRepeatWeekdays] = useState<number[]>([]);
  const [repeatUntil, setRepeatUntil] = useState("");
  const [time, setTime] = useState(() => defaultTimeFor(startDate, preset));
  /** Horário próprio de cada rede (mesma data); a rede que não está aqui usa `time`. */
  const [overrides, setOverrides] = useState<Partial<Record<SocialPlatform, string>>>({});
  // Mini-chat do post: palavra-chave nos comentários → resposta pública + direct automático.
  const [miniChat, setMiniChat] = useState({ enabled: false, keyword: "", responseText: "", publicReplies: "", buttons: [{ text: "", url: "" }] });
  const miniChatAvailable = platforms.includes("INSTAGRAM") && format !== "STORY";
  const collabAvailable = miniChatAvailable;
  const firstCommentMetaAvailable = format !== "STORY" && (platforms.includes("INSTAGRAM") || platforms.includes("FACEBOOK"));
  const firstCommentLinkedInAvailable = format !== "STORY" && platforms.includes("LINKEDIN");
  const collaborators = collabText.split(/[\s,;]+/).map((c) => c.trim().replace(/^@/, "")).filter(Boolean).slice(0, 3);
  const mediaCount = resuming ? resuming.media.length : files.length;
  const mediaIsVideo = resuming ? resuming.media.length === 1 && isVideoType(resuming.media[0]!.contentType) : files.length === 1 && isVideoType(files[0]!.type);
  // Capa: Instagram, vídeo único (Reels ou vídeo no feed).
  const coverAvailable = (miniChatAvailable || platforms.includes("YOUTUBE") || platforms.includes("TIKTOK")) && format !== "STORY" && mediaCount === 1 && mediaIsVideo;
  // Uma capa só para as redes de vídeo; o seletor fica na primeira seção presente.
  const coverNetworks = (["INSTAGRAM", "YOUTUBE", "TIKTOK"] as SocialPlatform[]).filter((p) => platforms.includes(p));
  const coverHost = coverAvailable ? coverNetworks[0] ?? null : null;
  const coverNetworkLabel = coverNetworks.map((p) => LABEL[p]).join(", ").replace(/, ([^,]*)$/, " e $1");
  const coverImageAllowed = platforms.includes("INSTAGRAM") || platforms.includes("YOUTUBE");
  const [extras, setExtras] = useState<ExtrasState>(EMPTY_EXTRAS);
  const [extraOptions, setExtraOptions] = useState<{ locations: { id: string; name: string }[]; playlists: { id: string; title: string }[] }>({ locations: [], playlists: [] });
  const [videoDuration, setVideoDuration] = useState(0);
  const [tiktok, setTiktok] = useState<TikTokState>(EMPTY_TIKTOK);
  const [tiktokInfo, setTiktokInfo] = useState<{ maxDurationSec: number } | null>(null);
  // Checagem do vídeo na hora de anexar (duração e formato x limite de cada rede).
  const [videoMeta, setVideoMeta] = useState<VideoMeta | null>(null);
  const videoSource: File | string | null =
    files.length === 1 && isVideoType(files[0]!.type)
      ? files[0]!
      : resuming && resuming.media.length === 1 && isVideoType(resuming.media[0]!.contentType)
        ? `/api/content-media/${resuming.media[0]!.id}`
        : null;
  useEffect(() => {
    setVideoMeta(null);
    if (!videoSource) return;
    let alive = true;
    void probeVideo(videoSource).then((meta) => {
      if (!alive || !meta) return;
      setVideoMeta(meta);
      setVideoDuration(meta.duration);
    });
    return () => {
      alive = false;
    };
  }, [videoSource]);
  const videoProblems = videoMeta ? videoIssues(videoMeta, { platforms, format, tiktokMaxSec: tiktokInfo?.maxDurationSec ?? null }) : [];
  const [busy, setBusy] = useState<"schedule" | "now" | "queue" | null>(null);
  const guardSubmit = useSubmitGuard();
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ text: string; contentId: string } | null>(null);
  // ---------- Rascunho automático (fechou sem querer, travou): guarda o que foi digitado ----------
  // Arquivos não cabem no navegador: ao continuar, a arte precisa ser anexada de novo.
  const draftKey = `zf:quickpost-draft:${mode}`;
  const draftData = {
    clientId, platforms, format, carousel, collabText, firstComment, firstCommentLinkedIn, coverMode, coverSeconds, trial, aiLabel,
    title, caption, captionMode, groupCaptions, youtubeTitle, googleCallToAction, googleCallToActionUrl, date, time, overrides,
    repeatMode, repeatDays, repeatWeekdays, repeatUntil, miniChat, extras, tiktok,
  };
  type Draft = typeof draftData & { savedAt: number; fileNames: string[] };
  const meaningful = Boolean(caption.trim() || title.trim() || youtubeTitle.trim() || firstComment.trim() || Object.values(groupCaptions).some((c) => c?.trim()) || files.length);
  const [draftOffer, setDraftOffer] = useState<Draft | null>(null);
  const [draftNote, setDraftNote] = useState<string | null>(null);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(draftKey);
      if (!raw) return;
      const d = JSON.parse(raw) as Draft;
      if (Date.now() - d.savedAt > 7 * 86_400_000) return localStorage.removeItem(draftKey);
      setDraftOffer(d);
    } catch {
      localStorage.removeItem(draftKey);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const draftJson = JSON.stringify(draftData);
  const fileNames = files.map((f) => f.name).join("|");
  useEffect(() => {
    if (done || !meaningful) return;
    const t = setTimeout(() => {
      try {
        localStorage.setItem(draftKey, JSON.stringify({ ...JSON.parse(draftJson), savedAt: Date.now(), fileNames: fileNames ? fileNames.split("|") : [] }));
      } catch {
        // Navegador sem espaço ou em modo restrito: segue sem rascunho.
      }
    }, 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftJson, fileNames, done, meaningful]);
  useEffect(() => {
    if (done) localStorage.removeItem(draftKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);
  function restoreDraft(d: Draft) {
    setClientId(d.clientId); setPlatforms(d.platforms); setFormat(d.format); setCarousel(d.carousel);
    setCollabText(d.collabText); setFirstComment(d.firstComment); setFirstCommentLinkedIn(d.firstCommentLinkedIn);
    setCoverMode(d.coverMode === "image" ? "auto" : d.coverMode); setCoverSeconds(d.coverSeconds); setTrial(d.trial); setAiLabel(d.aiLabel);
    setTitle(d.title); setCaption(d.caption); setCaptionMode(d.captionMode); setGroupCaptions(d.groupCaptions); setYoutubeTitle(d.youtubeTitle);
    setGoogleCallToAction(d.googleCallToAction); setGoogleCallToActionUrl(d.googleCallToActionUrl);
    if (d.date >= todaySP()) { setDate(d.date); setTime(d.time); setOverrides(d.overrides); }
    setRepeatMode(d.repeatMode); setRepeatDays(d.repeatDays); setRepeatWeekdays(d.repeatWeekdays); setRepeatUntil(d.repeatUntil);
    setMiniChat(d.miniChat); setExtras({ ...EMPTY_EXTRAS, ...d.extras }); setTiktok({ ...EMPTY_TIKTOK, ...d.tiktok });
    setDraftOffer(null);
    setDraftNote(
      d.fileNames.length
        ? `Texto e configurações recuperados. Anexe a arte de novo: ${d.fileNames.join(", ")}.${d.coverMode === "image" ? " A capa enviada como imagem também." : ""}`
        : "Texto e configurações recuperados.",
    );
  }
  function discardDraft() {
    localStorage.removeItem(draftKey);
    setDraftOffer(null);
  }


  const client = clients.find((c) => c.id === clientId);
  const accountsFor = (list: SocialPlatform[]) =>
    (client?.connections ?? []).filter((c) => c.active && list.includes(c.platform) && platforms.includes(c.platform));

  useEffect(() => {
    onBusyChange?.(busy !== null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  useEffect(() => {
    if (!clientId) {
      setPendingItems([]);
      return;
    }
    let cancelled = false;
    fetch(`/api/social/quick-post/pending?clientId=${clientId}`)
      .then((res) => res.json())
      .then((body) => !cancelled && setPendingItems(body?.items ?? []))
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  function selectClient(id: string) {
    const next = clients.find((c) => c.id === id);
    setClientId(id);
    setPlatforms(activePlatforms(next));
    setTime(defaultTimeFor(date, next));
    setOverrides({});
    setResuming(null);
    setShowPendingPicker(false);
  }

  function resumePending(item: PendingQuickPost) {
    setPlatforms(item.platforms.length ? item.platforms : activePlatforms(client));
    setFormat(item.format);
    setCarousel(item.format === "FEED" && item.media.length > 1);
    setCaption(item.caption ?? "");
    setTitle(item.title ?? "");
    setFiles([]);
    setCoverFile(null);
    setCoverMode(item.pendingCoverKey ? "image" : "auto");
    setResuming({ contentId: item.id, media: item.media, coverKey: item.pendingCoverKey });
    setShowPendingPicker(false);
  }

  function discardResuming() {
    setResuming(null);
    setFiles([]);
    setCoverFile(null);
  }

  const timeOf = (p: SocialPlatform) => overrides[p] ?? time;

  // Pré-visualização: a arte escolhida vira URL local (liberada ao trocar os arquivos); a retomada usa o link já existente do arquivo.
  const previewMedia = useMemo(
    () => (resuming ? resuming.media.map((m) => ({ url: `/api/content-media/${m.id}`, isVideo: isVideoType(m.contentType) })) : files.map((f) => ({ url: URL.createObjectURL(f), isVideo: isVideoType(f.type) }))),
    [files, resuming],
  );
  useEffect(() => () => {
    if (!resuming) previewMedia.forEach((m) => URL.revokeObjectURL(m.url));
  }, [previewMedia, resuming]);
  const previewProfiles = useMemo(() => {
    const out: Partial<Record<SocialPlatform, PreviewProfile>> = {};
    if (!client) return out;
    for (const c of client.connections) {
      out[c.platform] = {
        name: c.name || client.name,
        username: c.username,
        avatarUrl: client.hasAvatar ? `/api/clients/${client.id}/image/avatar` : c.pictureUrl,
      };
    }
    return out;
  }, [client]);

  function addFiles(list: FileList | null) {
    if (!list) return;
    setError(null);
    const next = [...files];
    for (const file of Array.from(list)) {
      const invalid = validateContentMediaFile(file, { source: true });
      if (invalid) {
        setError(invalid);
        continue;
      }
      if (next.length >= CONTENT_MEDIA_MAX_FILES) {
        setError(`No máximo ${CONTENT_MEDIA_MAX_FILES} arquivos (limite do carrossel).`);
        break;
      }
      next.push(file);
    }
    setFiles(next);
  }

  function togglePlatform(p: SocialPlatform) {
    // Redes sem Story nem carrossel: ao marcar, volta o formato para Post.
    if (NO_STORY.includes(p) && !platforms.includes(p)) {
      if (format === "STORY") setFormat("FEED");
      if (NO_STORY_OR_CAROUSEL.includes(p)) setCarousel(false);
    }
    setPlatforms((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));
  }

  // Trava síncrona cobrindo a confirmação: clique duplo em Agendar/Publicar abria duas confirmações e criava dois cartões.
  // Fila por horários fixos: só aparece quando todas as redes marcadas têm fila cadastrada no cliente.
  const [queueNext, setQueueNext] = useState<Partial<Record<SocialPlatform, string[]>> | null>(null);
  const queueKey = client && platforms.length ? `${client.id}|${[...platforms].sort().join(",")}` : "";
  useEffect(() => {
    setQueueNext(null);
    if (!queueKey) return;
    const [clientId, list] = queueKey.split("|");
    let cancelled = false;
    fetch(`/api/clients/${clientId}/posting-queue?platforms=${list}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { next?: Partial<Record<SocialPlatform, string[]>> } | null) => !cancelled && setQueueNext(data?.next ?? null))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [queueKey]);
  const queueAvailable = !!queueNext && platforms.length > 0 && platforms.every((p) => queueNext[p] !== undefined);
  const queueFull = queueAvailable && platforms.filter((p) => !queueNext![p]!.length);

  async function addToQueue() {
    if (!client || !queueAvailable) return;
    // Relê a fila na hora: outro post pode ter ocupado o horário desde que o formulário abriu.
    const res = await fetch(`/api/clients/${client.id}/posting-queue?platforms=${platforms.join(",")}`);
    const data = (await res.json().catch(() => null)) as { next?: Partial<Record<SocialPlatform, string[]>> } | null;
    const next = data?.next ?? {};
    setQueueNext(next);
    const full = platforms.filter((p) => !next[p]?.length);
    if (full.length) return setError(`A fila de ${full.map((p) => LABEL[p]).join(" e ")} não tem horário livre nos próximos 30 dias. Cadastre mais horários no perfil do cliente ou agende manualmente.`);
    await guardSubmit(() => submitUnguarded(false, Object.fromEntries(platforms.map((p) => [p, new Date(next[p]![0]!)])) as Partial<Record<SocialPlatform, Date>>));
  }
  /** O YouTube recusa capa acima de 2 MB: barra já na escolha do arquivo. */
  function pickCoverFile(input: HTMLInputElement) {
    const file = input.files?.[0] ?? null;
    if (file && platforms.includes("YOUTUBE") && file.size > YT_COVER_MAX_BYTES) {
      input.value = "";
      setCoverFile(null);
      setError(`A capa tem ${(file.size / 1024 / 1024).toFixed(1).replace(".", ",")} MB e o YouTube aceita até 2 MB. Reduza a imagem e escolha de novo.`);
      return;
    }
    setError(null);
    setCoverFile(file);
  }

  async function submit(now: boolean) {
    await guardSubmit(() => submitUnguarded(now));
  }

  async function submitUnguarded(now: boolean, queue?: Partial<Record<SocialPlatform, Date>>) {
    if (busy) return;
    setError(null);
    if (!client) return setError("Escolha o cliente.");
    const mediaCountNow = resuming ? resuming.media.length : files.length;
    if (format === "FEED" && carousel && mediaCountNow < 2) return setError("Carrossel precisa de 2 a 10 arquivos.");
    if (format === "FEED" && !carousel && mediaCountNow > 1) return setError("Post leva um arquivo só. Para vários, escolha Carrossel.");
    const mediaError = quickPostMediaError({ platforms, format, files: resuming ? resuming.media.map((m) => ({ type: m.contentType })) : files });
    if (mediaError) return setError(mediaError);
    const blocking = videoProblems.find((i) => i.level === "error");
    if (blocking) return setError(blocking.text);
    if (platforms.includes("YOUTUBE") && !youtubeTitle.trim()) return setError("Dê um título para o vídeo do YouTube.");
    if (platforms.includes("TIKTOK")) {
      const ttError = tiktokFormError(tiktok, tiktokInfo, videoDuration || null);
      if (ttError) return setError(ttError);
    }
    if (platforms.includes("YOUTUBE") && coverAvailable && coverMode === "image" && coverFile && coverFile.size > YT_COVER_MAX_BYTES) return setError("A capa passa de 2 MB, o limite do YouTube. Escolha uma imagem menor.");
    if (format !== "STORY" && caption.length > CAPTION_MAX) return setError(`A legenda passa de ${CAPTION_MAX} caracteres.`);
    if (individualCaptions) {
      const tooLong = captionGroups.find((g) => captionOfGroup(g).length > CAPTION_MAX);
      if (tooLong) return setError(`A legenda de ${captionGroupLabel(tooLong, platforms)} passa de ${CAPTION_MAX} caracteres.`);
    }
    if (platforms.includes("GOOGLE_BUSINESS") && format === "STORY") return setError("O Google não aceita publicação em Stories.");
    if (platforms.includes("GOOGLE_BUSINESS") && googleCallToAction && googleCallToAction !== "CALL" && !/^https:\/\//i.test(googleCallToActionUrl)) return setError("Informe um link https:// para o botão do Google.");
    if (miniChatAvailable && miniChat.enabled) {
      if (!miniChat.keyword.trim()) return setError("Mini-chat: informe a palavra-chave.");
      if (!miniChat.responseText.trim()) return setError("Mini-chat: escreva a mensagem que vai no direct.");
      const badButton = miniChat.buttons.some((b) => (b.text.trim() || b.url.trim()) && (!b.text.trim() || !/^https?:\/\//i.test(b.url.trim())));
      if (badButton) return setError("Mini-chat: cada botão precisa de texto e de um link começando com https://.");
    }
    const byPlatform = queue ?? (Object.fromEntries(platforms.map((p) => [p, new Date(`${date}T${timeOf(p)}:00-03:00`)])) as Partial<Record<SocialPlatform, Date>>);
    const instants = platforms.map((p) => byPlatform[p]!);
    if (!now && instants.some((d) => Number.isNaN(d.getTime()))) return setError("Escolha a hora de cada rede.");
    if (!now && instants.some((d) => d.getTime() < Date.now())) return setError("Esse horário já passou. Escolha outro ou use Publicar agora.");
    // publishAt = o mais cedo; é ele que dá a data da peça e valida a criação.
    const publishAt = now ? new Date() : new Date(Math.min(...instants.map((d) => d.getTime())));
    const networks = platforms.map((p) => LABEL[p]).join(" e ");
    const question = queue
      ? `Adicionar à fila de ${client.name}? ${platforms.map((p) => `${LABEL[p]} vai para ${formatSlot(byPlatform[p]!.toISOString())}`).join("; ")}.`
      : now
      ? `Publicar agora no ${networks} de ${client.name}? Vai ao ar imediatamente.`
      : `Agendar para ${date.split("-").reverse().join("/")} — ${platforms.map((p) => `${LABEL[p]} às ${timeOf(p)}`).join(" e ")} (${client.name})?${repeating ? ` O Story repete em ${repeatDates.length} dias, até ${repeatDates.at(-1)!.split("-").reverse().slice(0, 2).join("/")}.` : ""}`;
    if (!await confirmDialog(question)) return;

    setBusy(queue ? "queue" : now ? "now" : "schedule");
    const payload = {
      platforms,
      format,
      caption: format === "STORY" ? "" : caption,
      captionByPlatform: individualCaptions ? Object.fromEntries(platforms.map((p) => [p, captionOfGroup(captionGroupOf(p))])) : undefined,
      publishAt: publishAt.toISOString(),
      publishAtByPlatform: now ? undefined : Object.fromEntries(platforms.map((p) => [p, byPlatform[p]!.toISOString()])),
      googleCallToAction: platforms.includes("GOOGLE_BUSINESS") ? googleCallToAction || null : null,
      googleCallToActionUrl: platforms.includes("GOOGLE_BUSINESS") && googleCallToAction !== "CALL" ? googleCallToActionUrl || null : null,
      youtubeTitle: platforms.includes("YOUTUBE") ? youtubeTitle.trim() : null,
      repeatDates: !now && !queue && repeating ? repeatDates.slice(1) : undefined,
    };
    let contentId: string | null = resuming?.contentId ?? null;
    let scheduled = false;
    try {
      if (!contentId) {
        setProgress("Preparando...");
        const created = await fetch("/api/social/quick-post", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, clientId: client.id, title: format === "STORY" ? "" : title }),
        });
        const createdBody = await created.json().catch(() => null);
        if (!created.ok) throw new Error(createdBody?.error ?? "Não foi possível criar a publicação.");
        contentId = createdBody.id as string;

        if (files.length > 0) {
          const media: UploadedMedia[] = [];
          for (const [index, file] of files.entries()) {
            setProgress(`Enviando arte ${index + 1} de ${files.length}...`);
            media.push(await uploadSocialMedia(contentId, file, "approved"));
          }
          const version = await fetch(`/api/content/${contentId}/versions`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ media, notes: `Enviada ${source}` }),
          });
          if (!version.ok) {
            const body = await version.json().catch(() => null);
            throw new Error(body?.error ?? "Não foi possível salvar a arte.");
          }
        }
      }

      let coverKey: string | null = resuming?.coverKey ?? null;
      if (coverAvailable && coverMode === "image" && coverFile) {
        setProgress("Enviando a capa...");
        coverKey = (await uploadSocialMedia(contentId, coverFile, "approved")).key;
        // Guarda já — se o passo final falhar, a capa não fica órfã no bucket sem registro.
        await fetch(`/api/content/${contentId}/cover`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: coverKey }) }).catch(() => null);
      }
      // Capa por momento do vídeo: o YouTube só aceita imagem, então tira o quadro aqui.
      if (coverAvailable && coverMode === "frame" && platforms.includes("YOUTUBE")) {
        const source = files.length === 1 ? files[0]! : resuming?.media[0] ? `/api/content-media/${resuming.media[0].id}` : null;
        if (source) {
          setProgress("Preparando a capa do YouTube...");
          try {
            const frame = await captureVideoFrame(source, Number(coverSeconds.replace(",", ".")) || 0);
            coverKey = (await uploadSocialMedia(contentId, frame, "approved")).key;
            await fetch(`/api/content/${contentId}/cover`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: coverKey }) }).catch(() => null);
          } catch (error) {
            // Sem a capa o post sai igual; o YouTube escolhe um quadro sozinho.
            console.warn("youtube_frame_cover_failed", error);
          }
        }
      }
      setProgress(now ? "Publicando..." : "Agendando...");
      const res = await fetch(`/api/social/quick-post/${contentId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          now,
          collaborators: collabAvailable ? collaborators : [],
          coverOffsetMs: coverAvailable && coverMode === "frame" ? Math.round((Number(coverSeconds.replace(",", ".")) || 0) * 1000) : null,
          coverKey,
          trialStrategy: platforms.includes("INSTAGRAM") && format === "REEL" ? trial || null : null,
          aiGenerated: aiLabel && (platforms.includes("INSTAGRAM") || platforms.includes("FACEBOOK")),
          firstComment: firstCommentMetaAvailable ? firstComment : "",
          firstCommentLinkedIn: firstCommentLinkedInAvailable ? firstCommentLinkedIn : "",
          extras: { ...extrasPayload(extras, { platforms, format, ...extraOptions }), ...(platforms.includes("TIKTOK") ? { tiktok: tiktokPayload(tiktok) } : {}), ...(platforms.includes("FACEBOOK") && facebookReelTooLong(videoMeta, format) ? { facebook: { asVideo: true } } : {}) },
          miniChat: miniChatAvailable && miniChat.enabled
            ? {
                enabled: true,
                keyword: miniChat.keyword,
                responseText: miniChat.responseText,
                publicReplyTexts: miniChat.publicReplies.split("\n"),
                buttons: miniChat.buttons.filter((b) => b.text.trim() || b.url.trim()),
              }
            : undefined,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok && !body && now) {
        // Resposta cortada (tempo esgotado) com o envio já em andamento no servidor: não é erro.
        scheduled = true;
        setDone({ contentId, text: "Enviado! Está demorando mais que o normal; acompanhe o status no calendário." });
        router.refresh();
        return;
      }
      if (!res.ok) throw new Error(body?.error ?? "Não foi possível agendar.");
      scheduled = true;

      if (now) {
        const outcomes = Object.values((body?.outcomes ?? {}) as Record<string, string | null>);
        if (outcomes.includes("failed")) {
          setError("Uma ou mais redes falharam. Abra o cartão da publicação para ver o motivo e tentar de novo.");
        }
        setDone({
          contentId,
          text: outcomes.includes("failed")
            ? "Enviado, mas com falha em alguma rede."
            : outcomes.includes("processing") || outcomes.includes("queued")
              ? "Enviado! A mídia está processando e sai em alguns minutos."
              : "Publicado!",
        });
      } else {
        setDone({ contentId, text: "Agendado! Vai ao ar sozinho na data e hora escolhidas." });
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha no envio.");
      // Não deixa cartão pela metade se a arte ou o agendamento não foram concluídos.
      if (contentId && !scheduled) await fetch(`/api/social/quick-post/${contentId}`, { method: "DELETE" }).catch(() => null);
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }

  if (done) {
    const failed = done.text.includes("falha");
    return (
      <div className="flex flex-col gap-4">
        <p className={`rounded-lg px-3 py-3 text-sm font-medium ${failed ? "bg-[#FEF3C7] text-[#92600A]" : "bg-[#DCFCE7] text-[#166534]"}`}>{done.text}</p>
        {error && <p className="text-sm text-[#B42318]">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Link
            href={`/conteudo/${done.contentId}`}
            className="flex h-10 items-center rounded-lg border border-[#D0D5DD] bg-white px-4 text-sm font-semibold text-[#344054] hover:bg-[#F6F7FB]"
          >
            Abrir cartão da publicação
          </Link>
          {onReset && (
            <button type="button" onClick={onReset} className="h-10 rounded-lg px-4 text-sm font-semibold text-white" style={{ backgroundColor: "#FF2B00" }}>
              Fazer outra publicação
            </button>
          )}
          {onClose && (
            <button type="button" onClick={onClose} className="h-10 rounded-lg px-4 text-sm font-semibold text-white" style={{ backgroundColor: "#FF2B00" }}>
              Fechar
            </button>
          )}
        </div>
      </div>
    );
  }

  if (clients.length === 0) {
    return (
      <p className="text-sm text-[#667085]">
        Nenhum cliente tem Instagram ou Facebook conectado ainda. Conecte no perfil do cliente, seção{" "}
        <Link href="/clientes/carteira" className="font-semibold text-[#FF2B00] hover:underline">
          Redes conectadas
        </Link>
        .
      </p>
    );
  }

  const hasVideo = files.some((f) => isVideoType(f.type));
  const canNow = instant || date === todaySP();
  const disabled = !client || platforms.length === 0;
  const repeatUntilValue = repeatUntil || addDaysYmd(date, 27);
  const repeatDates =
    !instant && format === "STORY" && repeatMode !== "none"
      ? buildRepeatDates(date, repeatMode === "daily" ? { mode: "daily", days: Number(repeatDays) || 1 } : { mode: "weekly", weekdays: repeatWeekdays, until: repeatUntilValue })
      : [date];
  const repeating = repeatDates.length > 1;

  const coverBlock = (
              <div className="rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-3">
                <p className="text-sm font-medium text-[#101828]">Capa do vídeo ({coverNetworkLabel})</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {([["auto", "Automática"], ["frame", "Momento do vídeo"], ["image", "Enviar imagem"]] as const).filter(([value]) => coverImageAllowed || value !== "image").map(([value, label]) => (
                    <button key={value} type="button" onClick={() => setCoverMode(value)} className={`rounded-lg px-3 py-1.5 text-xs font-medium ${coverMode === value ? "bg-[#101828] text-white" : "border border-[#D0D5DD] bg-white text-[#344054]"}`}>
                      {label}
                    </button>
                  ))}
                </div>
                {coverMode === "frame" && (
                  <div className="mt-2 flex flex-col gap-2">
                    {previewMedia[0]?.isVideo && (
                      // eslint-disable-next-line jsx-a11y/media-has-caption
                      <video
                        src={previewMedia[0].url}
                        muted
                        className="max-h-48 rounded-lg bg-black"
                        ref={(el) => {
                          if (el && Number.isFinite(Number(coverSeconds))) el.currentTime = Number(coverSeconds) || 0;
                        }}
                        onLoadedMetadata={(e) => setVideoDuration(e.currentTarget.duration)}
                      />
                    )}
                    <label className="flex items-center gap-2 text-xs text-[#344054]">
                      <input type="range" min={0} max={Math.max(1, Math.floor(videoDuration * 10) / 10)} step={0.1} value={Number(coverSeconds) || 0} onChange={(e) => setCoverSeconds(e.target.value)} className="flex-1 accent-[#FF2B00]" />
                      <span className="w-16 text-right">{(Number(coverSeconds) || 0).toFixed(1)} s</span>
                    </label>
                  </div>
                )}
                {coverMode === "image" && (
                  <label className="mt-2 flex flex-col gap-1 text-xs text-[#667085]">
                    <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => pickCoverFile(e.currentTarget)} className="text-xs" />
                    {resuming?.coverKey && !coverFile ? "Já tem uma capa enviada antes — escolha um arquivo só se quiser trocar." : "Imagem vertical 9:16 (1080×1920) fica melhor. Vira JPEG antes de enviar."}
                  </label>
                )}
                {coverMode === "auto" && <p className="mt-2 text-xs text-[#667085]">Cada rede escolhe a capa.</p>}
                {coverMode === "image" && platforms.includes("TIKTOK") && <p className="mt-2 text-xs text-[#667085]">O TikTok não aceita capa por imagem: lá ele escolhe um quadro do vídeo.</p>}
              </div>
  );

  return (
    <div className="grid min-w-0 gap-6 md:grid-cols-[minmax(0,1fr)_minmax(260px,320px)]">
      <fieldset disabled={busy !== null} className="flex min-w-0 flex-col gap-4 border-0 p-0">
        {draftOffer && !meaningful && (
          <div className="flex flex-col gap-2 rounded-xl border border-[#FEDF89] bg-[#FFFAEB] p-3 text-sm text-[#7A2E0E] sm:flex-row sm:items-center sm:justify-between">
            <span>
              Você tem uma publicação não terminada de {new Date(draftOffer.savedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}
              {clients.find((c) => c.id === draftOffer.clientId) ? ` (${clients.find((c) => c.id === draftOffer.clientId)!.name})` : ""}.
            </span>
            <span className="flex shrink-0 gap-2">
              <button type="button" onClick={() => restoreDraft(draftOffer)} className="h-8 rounded-lg bg-[#FF2B00] px-3 text-xs font-semibold text-white">
                Continuar de onde parei
              </button>
              <button type="button" onClick={discardDraft} className="h-8 rounded-lg border border-[#D0D5DD] bg-white px-3 text-xs font-semibold text-[#344054]">
                Descartar
              </button>
            </span>
          </div>
        )}
        {draftNote && <p className="rounded-lg bg-[#EEF4FF] px-3 py-2 text-xs text-[#2859B8]">{draftNote}</p>}
        <label className={`flex flex-col gap-1.5 ${FIELD_LABEL}`}>
          Cliente
          <select value={clientId} onChange={(e) => selectClient(e.target.value)} className={INPUT}>
            <option value="">Escolha o cliente...</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>

        {client && client.connections.length === 0 && (
          <p className="rounded-lg bg-[#FEF3C7] px-3 py-2 text-sm text-[#92600A]">
            {client.name} ainda não tem Instagram nem Facebook conectado.{" "}
            <Link href={`/clientes/${client.id}#redes`} className="font-semibold underline">
              Conectar redes
            </Link>
          </p>
        )}

        {client && client.connections.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className={FIELD_LABEL}>Redes</span>
            <div className="flex flex-wrap gap-2">
              {client.connections.map((c) => {
                const Icon = ICON[c.platform];
                const on = platforms.includes(c.platform);
                return (
                  <button
                    key={c.platform}
                    type="button"
                    disabled={!c.active}
                    onClick={() => togglePlatform(c.platform)}
                    aria-pressed={on}
                    title={c.active ? c.name : "Conexão com erro — reconecte no perfil do cliente"}
                    style={on ? { backgroundColor: platformColor(c.platform), borderColor: platformColor(c.platform) } : undefined}
                    className={`flex h-10 min-w-0 max-w-full items-center gap-2 rounded-lg border px-3 text-sm font-medium disabled:opacity-50 ${
                      on ? "text-white" : "border-[#D0D5DD] bg-white text-[#344054] hover:bg-[#F9FAFB]"
                    }`}
                  >
                    <Icon size={15} className="shrink-0" style={on ? undefined : { color: platformColor(c.platform) }} aria-hidden />
                    <span className="shrink-0">{LABEL[c.platform]}</span>
                    <span className={`min-w-0 max-w-[140px] truncate text-xs ${on ? "text-white/70" : "text-[#98A2B3]"}`}>{c.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {pendingItems.length > 0 && !resuming && (
          <div className="rounded-xl border border-[#FEDF89] bg-[#FFFAEB] p-3">
            <p className="text-sm text-[#93400A]">
              {pendingItems.length === 1 ? "Você tem 1 publicação" : `Você tem ${pendingItems.length} publicações`} com arte já enviada, sem terminar de agendar.
            </p>
            <button type="button" onClick={() => setShowPendingPicker((v) => !v)} className="mt-1 text-sm font-semibold text-[#93400A] underline">
              {showPendingPicker ? "Esconder" : "Continuar uma delas em vez de enviar de novo"}
            </button>
            {showPendingPicker && (
              <ul className="mt-2 flex flex-col gap-1.5">
                {pendingItems.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => resumePending(item)}
                      className="flex w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-[#FEDF89] bg-white px-2.5 py-2 text-left text-xs hover:bg-[#FFFAEB]"
                    >
                      <span className="min-w-0 flex-1 truncate text-[#101828]">{item.title || item.caption?.slice(0, 60) || "Sem legenda"}</span>
                      <span className="shrink-0 text-[#98A2B3]">{item.media.length} arquivo{item.media.length > 1 ? "s" : ""}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <span className={FIELD_LABEL}>Formato</span>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {FORMAT_CHOICES.map((choice) => (
              <button
                key={choice.id}
                type="button"
                onClick={() => {
                  setFormat(choice.format);
                  setCarousel(choice.id === "CAROUSEL");
                }}
                disabled={(choice.id === "STORY" && platforms.some((pl) => NO_STORY.includes(pl))) || (choice.id === "CAROUSEL" && platforms.some((pl) => NO_STORY_OR_CAROUSEL.includes(pl)))}
                title={choice.id === "STORY" && platforms.some((pl) => NO_STORY.includes(pl)) ? "LinkedIn, YouTube, TikTok e Google não têm Stories" : choice.id === "CAROUSEL" && platforms.some((pl) => NO_STORY_OR_CAROUSEL.includes(pl)) ? "YouTube e Google não aceitam carrossel" : choice.id === "CAROUSEL" && platforms.includes("LINKEDIN") ? "No LinkedIn o carrossel sai como documento PDF" : undefined}
                aria-pressed={formatChoice === choice.id}
                className={`h-9 rounded-lg text-sm font-medium ${
                  formatChoice === choice.id ? "bg-[#F2F4F7] font-semibold text-[#101828] ring-1 ring-[#101828]" : "border border-[#E4E7EC] text-[#475467] disabled:cursor-not-allowed disabled:opacity-40"
                }`}
              >
                {choice.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className={FIELD_LABEL}>Arte</span>
          {resuming ? (
            <>
              <ol className="flex flex-col gap-1.5">
                {resuming.media.map((media, index) => (
                  <li key={media.id} className="flex min-w-0 items-center gap-2 rounded-lg border border-[#EEF0F3] bg-[#F9FAFB] px-2.5 py-2 text-sm">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#F2F4F7] text-xs font-semibold text-[#475467]">{index + 1}</span>
                    {isVideoType(media.contentType) && <Film size={14} className="shrink-0 text-[#667085]" aria-hidden />}
                    <span className="min-w-0 flex-1 truncate text-[#344054]">{media.fileName}</span>
                    <span className="shrink-0 text-xs text-[#98A2B3]">{formatBytes(media.sizeBytes)}</span>
                  </li>
                ))}
              </ol>
              <p className="text-xs text-[#667085]">
                Arte já enviada antes, sem reenviar.{" "}
                <button type="button" onClick={discardResuming} className="font-semibold text-[#FF2B00] underline">
                  Enviar outra mídia
                </button>
              </p>
            </>
          ) : (
            <>
              <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-[#D0D5DD] px-4 py-5 text-center hover:border-[#FF2B00] hover:bg-[#FFF9F7]">
                <ImagePlus size={20} className="text-[#667085]" aria-hidden />
                <span className="text-sm font-semibold text-[#101828]">Escolher imagem ou vídeo</span>
                <span className="text-xs text-[#667085]">
                  {format === "REEL" ? "Um vídeo MP4 ou MOV" : format === "STORY" ? "Um arquivo" : carousel ? "De 2 a 10 imagens ou vídeos, na ordem do carrossel" : "Uma imagem ou vídeo"}
                </span>
                <input
                  type="file"
                  multiple={format === "FEED" && carousel}
                  accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime"
                  className="sr-only"
                  onChange={(e) => {
                    addFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
              {files.length > 0 && (
                <ol className="flex flex-col gap-1.5">
                  {files.map((file, index) => (
                    <li key={`${file.name}-${index}`} className="flex min-w-0 items-center gap-2 rounded-lg border border-[#EEF0F3] px-2.5 py-2 text-sm">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#F2F4F7] text-xs font-semibold text-[#475467]">{index + 1}</span>
                      {isVideoType(file.type) && <Film size={14} className="shrink-0 text-[#667085]" aria-hidden />}
                      <span className="min-w-0 flex-1 truncate text-[#344054]">{file.name}</span>
                      <span className="shrink-0 text-xs text-[#98A2B3]">{formatBytes(file.size)}</span>
                      <button
                        type="button"
                        onClick={() => setFiles(files.filter((_, i) => i !== index))}
                        aria-label={`Remover ${file.name}`}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#667085] hover:bg-[#F2F4F7]"
                      >
                        <X size={14} aria-hidden />
                      </button>
                    </li>
                  ))}
                </ol>
              )}
              {hasVideo && files.length > 1 && <p className="text-xs text-[#667085]">Carrossel com vídeo só sai no Instagram.</p>}
            </>
          )}
        </div>
        {videoProblems.length > 0 && (
          <ul className="flex flex-col gap-1.5" aria-live="polite">
            {videoProblems.map((i) => (
              <li key={i.text} className={`rounded-lg px-3 py-2 text-xs font-medium ${i.level === "error" ? "bg-[#FEF3F2] text-[#B42318]" : "bg-[#FFFAEB] text-[#B54708]"}`}>
                {i.text}
              </li>
            ))}
          </ul>
        )}

        <label className={`flex flex-col gap-1.5 ${FIELD_LABEL}`}>
          Título no cartão (opcional)
          <input
            value={format === "STORY" ? "" : title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={format === "STORY"}
            placeholder={format === "STORY" ? "Story não tem título nem legenda." : "Se ficar vazio, usa o começo da legenda"}
            className={`${INPUT} disabled:bg-[#F9FAFB]`}
          />
        </label>

        {captionGroups.length > 1 && format !== "STORY" && (
          <div className="flex flex-wrap items-center gap-2">
            <span className={FIELD_LABEL}>Legendas</span>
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
          <label htmlFor="quick-caption" className={`flex justify-between ${FIELD_LABEL}`}>
            {individualCaptions ? `Legenda: ${captionGroupLabel(captionGroups[0]!, platforms)}` : "Legenda"}
            <span className={`text-xs font-normal ${caption.length > CAPTION_MAX ? "text-[#B42318]" : "text-[#98A2B3]"}`}>
              {caption.length}/{CAPTION_MAX}
            </span>
          </label>
          <textarea
            id="quick-caption"
            value={format === "STORY" ? "" : caption}
            onChange={(e) => setCaption(e.target.value)}
            rows={5}
            disabled={format === "STORY"}
            placeholder={format === "STORY" ? "Story não tem legenda." : "Legenda com hashtags..."}
            className="w-full min-w-0 resize-y rounded-lg border border-[#D0D5DD] px-3 py-2 text-sm outline-none focus:border-[#FF2B00] disabled:bg-[#F9FAFB]"
          />
        </div>

        {individualCaptions && captionGroups.slice(1).map((group) => {
          const text = captionOfGroup(group);
          return (
            <div key={group} className="flex flex-col gap-1.5">
              <label htmlFor={`quick-caption-${group}`} className={`flex justify-between ${FIELD_LABEL}`}>
                Legenda: {captionGroupLabel(group, platforms)}
                <span className={`text-xs font-normal ${text.length > CAPTION_MAX ? "text-[#B42318]" : "text-[#98A2B3]"}`}>{text.length}/{CAPTION_MAX}</span>
              </label>
              <textarea
                id={`quick-caption-${group}`}
                value={text}
                onChange={(e) => setGroupCaptions((prev) => ({ ...prev, [group]: e.target.value }))}
                rows={4}
                placeholder="Legenda desta rede..."
                className="w-full min-w-0 resize-y rounded-lg border border-[#D0D5DD] px-3 py-2 text-sm outline-none focus:border-[#FF2B00]"
              />
            </div>
          );
        })}

        {client && format !== "STORY" && ((individualCaptions && captionGroups.length > 1) || platforms.includes("YOUTUBE")) && (
          <AiCaptionWriter
            clientId={client.id}
            mainGroup={captionGroups[0] ?? "META"}
            mainCaption={caption}
            targets={individualCaptions ? captionGroups.slice(1) : []}
            youtubeTitles={platforms.includes("YOUTUBE")}
            format={format}
            youtubeTitle={youtubeTitle}
            googleType={platforms.includes("GOOGLE_BUSINESS") ? extras.googleType : undefined}
            googleCallToAction={platforms.includes("GOOGLE_BUSINESS") ? googleCallToAction : undefined}
            firstComment={firstComment}
            onCaptions={(captions) => setGroupCaptions((prev) => ({ ...prev, ...Object.fromEntries(Object.entries(captions).filter(([g]) => g !== captionGroups[0])) }))}
            onTitle={(t) => setYoutubeTitle(t.slice(0, 100))}
            onTags={(tags) => setExtras((prev) => (prev.ytTags.trim() ? prev : { ...prev, ytTags: tags.join(", ").slice(0, 500) }))}
          />
        )}

        {(platforms.includes("INSTAGRAM") || platforms.includes("FACEBOOK")) && (
          <ChannelSection group="META" accounts={accountsFor(["INSTAGRAM", "FACEBOOK"])}>
            <PublishExtrasFields
          only="META"
              clientId={clientId || null}
              platforms={platforms}
              format={format}
              mediaCount={mediaCount}
              firstImageUrl={previewMedia.find((m) => !m.isVideo)?.url ?? null}
              value={extras}
              onChange={setExtras}
              onOptions={setExtraOptions}
            />
            {firstCommentMetaAvailable && (
              <label className="flex flex-col gap-1 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-3 text-sm font-medium text-[#101828]">
                Primeiro comentário (opcional)
                <textarea value={firstComment} onChange={(e) => setFirstComment(e.target.value)} rows={2} maxLength={2200} placeholder="#hashtags, link ou chamada" className="w-full min-w-0 resize-y rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 text-sm font-normal outline-none focus:border-[#FF2B00]" />
                <span className="text-xs font-normal text-[#667085]">Publicado pela própria conta logo depois do post, no Instagram e no Facebook. Se falhar, o post continua no ar e abre um alerta.</span>
              </label>
            )}
            {collabAvailable && (
              <div className="rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-3">
                <label className="flex flex-col gap-1 text-sm font-medium text-[#101828]">
                  Collab no Instagram (opcional)
                  <input value={collabText} onChange={(e) => setCollabText(e.target.value)} placeholder="@perfil1, @perfil2" className={INPUT} />
                  <span className="text-xs font-normal text-[#667085]">Até 3 perfis, separados por vírgula. Cada um recebe o convite no Instagram e precisa aceitar para o post aparecer no perfil dele.</span>
                </label>
                {client && client.collabHandles.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {client.collabHandles.map((handle) => (
                      <button
                        key={handle}
                        type="button"
                        onClick={() => {
                          if (collaborators.some((c) => c.toLowerCase() === handle.toLowerCase())) return;
                          setCollabText((prev) => [...collaborators, handle].join(", "));
                        }}
                        disabled={collaborators.length >= 3 || collaborators.some((c) => c.toLowerCase() === handle.toLowerCase())}
                        className="rounded-full border border-[#D0D5DD] bg-white px-2.5 py-1 text-xs font-medium text-[#344054] hover:bg-[#F2F4F7] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        @{handle}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {platforms.includes("INSTAGRAM") && format === "REEL" && <TrialReelPicker value={trial} onChange={setTrial} />}
            {(platforms.includes("INSTAGRAM") || platforms.includes("FACEBOOK")) && <AiLabelToggle value={aiLabel} onChange={setAiLabel} />}
            {coverHost === "INSTAGRAM" && coverBlock}
            {miniChatAvailable && (
              <div className="rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-3">
                <label className="flex cursor-pointer items-start gap-2">
                  <input type="checkbox" checked={miniChat.enabled} onChange={(e) => setMiniChat((m) => ({ ...m, enabled: e.target.checked }))} className="mt-0.5 h-4 w-4 accent-[#FF2B00]" />
                  <span>
                    <span className="flex items-center gap-1.5 text-sm font-medium text-[#101828]">
                      <MessageCircle size={15} aria-hidden className="text-[#FF2B00]" /> Mini-chat: palavra-chave nos comentários
                    </span>
                    <span className="block text-xs text-[#667085]">Quem comentar a palavra neste post recebe uma resposta no comentário e uma mensagem no direct. Liga sozinho quando o post for publicado no Instagram.</span>
                  </span>
                </label>
                {miniChat.enabled && (
                  <div className="mt-3 flex flex-col gap-3">
                    <label className={`flex flex-col gap-1 ${FIELD_LABEL}`}>
                      Palavra-chave
                      <input value={miniChat.keyword} onChange={(e) => setMiniChat((m) => ({ ...m, keyword: e.target.value }))} placeholder='Ex.: QUERO' className={INPUT} />
                      <span className="text-xs font-normal text-[#98A2B3]">Vale se o comentário contiver a palavra, sem diferenciar maiúscula de minúscula.</span>
                    </label>
                    <label className={`flex flex-col gap-1 ${FIELD_LABEL}`}>
                      Mensagem no direct
                      <textarea value={miniChat.responseText} onChange={(e) => setMiniChat((m) => ({ ...m, responseText: e.target.value }))} rows={3} placeholder="Oi! Aqui está o link que você pediu..." className="w-full min-w-0 resize-y rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 text-sm outline-none focus:border-[#FF2B00]" />
                    </label>
                    <label className={`flex flex-col gap-1 ${FIELD_LABEL}`}>
                      Respostas no comentário (opcional, uma por linha, sorteada a cada vez)
                      <textarea value={miniChat.publicReplies} onChange={(e) => setMiniChat((m) => ({ ...m, publicReplies: e.target.value }))} rows={2} placeholder={"Te mandei no direct!\nOlha seu direct 😉"} className="w-full min-w-0 resize-y rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 text-sm outline-none focus:border-[#FF2B00]" />
                    </label>
                    <div className="flex flex-col gap-2">
                      <span className={FIELD_LABEL}>Botões com link no direct (opcional, até 3)</span>
                      {miniChat.buttons.map((b, i) => (
                        <div key={i} className="grid grid-cols-[1fr_2fr_auto] gap-2">
                          <input value={b.text} maxLength={20} onChange={(e) => setMiniChat((m) => ({ ...m, buttons: m.buttons.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) }))} placeholder="Texto" className={INPUT} />
                          <input value={b.url} onChange={(e) => setMiniChat((m) => ({ ...m, buttons: m.buttons.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)) }))} placeholder="https://..." className={INPUT} />
                          <button type="button" aria-label="Remover botão" onClick={() => setMiniChat((m) => ({ ...m, buttons: m.buttons.length > 1 ? m.buttons.filter((_, j) => j !== i) : [{ text: "", url: "" }] }))} className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#D0D5DD] bg-white text-[#667085] hover:text-[#B42318]">
                            <X size={15} aria-hidden />
                          </button>
                        </div>
                      ))}
                      {miniChat.buttons.length < 3 && (
                        <button type="button" onClick={() => setMiniChat((m) => ({ ...m, buttons: [...m.buttons, { text: "", url: "" }] }))} className="self-start text-xs font-semibold text-[#FF2B00]">
                          + Adicionar botão
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-[#667085]">Para sequência com atraso, perguntas ou etiquetas, edite depois em Automações → Instagram.</p>
                  </div>
                )}
              </div>
            )}
          </ChannelSection>
        )}

        {platforms.includes("GOOGLE_BUSINESS") && (
          <ChannelSection group="GOOGLE" accounts={accountsFor(["GOOGLE_BUSINESS"])}>
            <div className="rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-3"><div className="flex items-center gap-2"><MapPin size={16} className="text-[#FF2B00]" /><p className="text-sm font-semibold text-[#101828]">Botão no Google (opcional)</p></div><div className="mt-3 grid gap-2 sm:grid-cols-2"><select value={googleCallToAction} onChange={(event) => setGoogleCallToAction(event.target.value)} className={INPUT}><option value="">Sem botão</option><option value="LEARN_MORE">Saiba mais</option><option value="SIGN_UP">Inscrever-se</option><option value="BOOK">Reservar</option><option value="ORDER">Pedir</option><option value="SHOP">Comprar</option><option value="CALL">Ligar</option></select>{googleCallToAction && googleCallToAction !== "CALL" && <input value={googleCallToActionUrl} onChange={(event) => setGoogleCallToActionUrl(event.target.value)} placeholder="https://seusite.com.br/pagina" className={INPUT} />}</div><p className="mt-2 text-xs text-[#667085]">O Google exibirá o texto, até uma foto ou vídeo (máx. 30s, ~75MB) e este botão no perfil da empresa.</p></div>
            <PublishExtrasFields
          only="GOOGLE"
              clientId={clientId || null}
              platforms={platforms}
              format={format}
              mediaCount={mediaCount}
              firstImageUrl={previewMedia.find((m) => !m.isVideo)?.url ?? null}
              value={extras}
              onChange={setExtras}
              onOptions={setExtraOptions}
            />
          </ChannelSection>
        )}

        {platforms.includes("TIKTOK") && (
          <ChannelSection group="TIKTOK">
            {coverHost === "TIKTOK" && coverBlock}
            {coverHost && coverHost !== "TIKTOK" && <p className="text-xs text-[#667085]">A capa do vídeo é a mesma escolhida na seção {coverHost === "INSTAGRAM" ? "Instagram e Facebook" : "YouTube"}.</p>}
            <TikTokPostFields photos={mediaCount > 0 && !mediaIsVideo} clientId={clientId || null} value={tiktok} onChange={setTiktok} onInfo={setTiktokInfo} videoDurationSec={videoDuration || null} />
          </ChannelSection>
        )}

        {platforms.includes("YOUTUBE") && (
          <ChannelSection group="YOUTUBE" accounts={accountsFor(["YOUTUBE"])}>
            <label className="flex flex-col gap-1.5">
              <span className={`flex justify-between ${FIELD_LABEL}`}>Título no YouTube (obrigatório)<span className="text-xs font-normal text-[#98A2B3]">{youtubeTitle.length}/100</span></span>
              <input value={youtubeTitle} onChange={(e) => setYoutubeTitle(e.target.value.slice(0, 100))} placeholder="Título do vídeo no YouTube" className={INPUT} />
            </label>
            {coverHost === "YOUTUBE" && coverBlock}
            {!coverAvailable && format !== "STORY" && !(mediaCount === 1 && mediaIsVideo) && <p className="text-xs text-[#667085]">A escolha da capa aparece aqui depois de anexar o vídeo.</p>}
            {coverHost === "INSTAGRAM" && <p className="text-xs text-[#667085]">A capa do vídeo é a mesma escolhida na seção Instagram e Facebook.</p>}
            <PublishExtrasFields
          only="YOUTUBE"
          ytChannelCategoryId={client?.connections.find((c) => c.platform === "YOUTUBE")?.youtubeCategoryId ?? null}
              clientId={clientId || null}
              platforms={platforms}
              format={format}
              mediaCount={mediaCount}
              firstImageUrl={previewMedia.find((m) => !m.isVideo)?.url ?? null}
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
              clientId={clientId || null}
              platforms={platforms}
              format={format}
              mediaCount={mediaCount}
              firstImageUrl={previewMedia.find((m) => !m.isVideo)?.url ?? null}
              value={extras}
              onChange={setExtras}
              onOptions={setExtraOptions}
            />
            {firstCommentLinkedInAvailable && (
              <label className="flex flex-col gap-1 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-3 text-sm font-medium text-[#101828]">
                Primeiro comentário (opcional)
                <textarea value={firstCommentLinkedIn} onChange={(e) => setFirstCommentLinkedIn(e.target.value)} rows={2} maxLength={2200} placeholder="#hashtags, link ou chamada" className="w-full min-w-0 resize-y rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 text-sm font-normal outline-none focus:border-[#FF2B00]" />
                <span className="text-xs font-normal text-[#667085]">Publicado pela própria conta logo depois do post, no LinkedIn. Se falhar, o post continua no ar e abre um alerta.</span>
              </label>
            )}
          </ChannelSection>
        )}

        {!instant && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className={`flex min-w-0 flex-col gap-1 ${FIELD_LABEL}`}>
              Data
              <input
                type="date"
                value={date}
                min={todaySP()}
                onChange={(e) => {
                  setDate(e.target.value);
                  setTime(defaultTimeFor(e.target.value, client));
                  setOverrides({});
                }}
                className={INPUT}
              />
            </label>
            {platforms.length === 0 ? (
              <label className={`flex min-w-0 flex-col gap-1 ${FIELD_LABEL}`}>
                Hora (Brasília)
                <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={INPUT} />
              </label>
            ) : (
              <PlatformTimeFields
                clientId={clientId}
                platforms={platforms}
                date={date}
                times={Object.fromEntries(platforms.map((p) => [p, timeOf(p)]))}
                onChange={(p, value) => setOverrides((prev) => ({ ...prev, [p]: value }))}
                labelClass={FIELD_LABEL}
              />
            )}
          </div>
        )}

        {!instant && format === "STORY" && (
          <div className="rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-3">
            <span className={FIELD_LABEL}>Repetir este Story</span>
            <div className="mt-2 flex flex-wrap gap-2">
              {([["none", "Não repetir"], ["daily", "Todos os dias"], ["weekly", "Dias fixos da semana"]] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={repeatMode === value}
                  onClick={() => setRepeatMode(value)}
                  className={`h-9 rounded-lg border px-3 text-sm font-medium ${repeatMode === value ? "border-[#FF2B00] bg-[#FFF1EC] text-[#C2410C]" : "border-[#D0D5DD] bg-white text-[#344054] hover:bg-[#F2F4F7]"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {repeatMode === "daily" && (
              <label className="mt-3 flex items-center gap-2 text-sm text-[#344054]">
                Por
                <input type="number" min={2} max={STORY_REPEAT_MAX} value={repeatDays} onChange={(e) => setRepeatDays(e.target.value)} className="h-9 w-20 rounded-lg border border-[#D0D5DD] bg-white px-2 text-sm outline-none focus:border-[#FF2B00]" />
                dias seguidos, a partir da data escolhida
              </label>
            )}
            {repeatMode === "weekly" && (
              <div className="mt-3 flex flex-col gap-2">
                <div className="flex flex-wrap gap-1">
                  {["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"].map((label, i) => {
                    const on = repeatWeekdays.includes(i);
                    return (
                      <button key={i} type="button" aria-pressed={on} onClick={() => setRepeatWeekdays((prev) => (on ? prev.filter((d) => d !== i) : [...prev, i]))} className={`h-8 rounded-md border px-2 text-xs font-medium ${on ? "border-[#FF2B00] bg-[#FF2B00] text-white" : "border-[#D0D5DD] bg-white text-[#344054]"}`}>
                        {label}
                      </button>
                    );
                  })}
                </div>
                <label className="flex items-center gap-2 text-sm text-[#344054]">
                  Até
                  <input type="date" value={repeatUntilValue} min={date} max={addDaysYmd(date, STORY_REPEAT_MAX_DAYS)} onChange={(e) => setRepeatUntil(e.target.value)} className="h-9 rounded-lg border border-[#D0D5DD] bg-white px-2 text-sm outline-none focus:border-[#FF2B00]" />
                </label>
              </div>
            )}
            {repeatMode !== "none" && (
              <p className="mt-2 text-xs text-[#667085]">
                {repeating
                  ? `${repeatDates.length} publicações, no mesmo horário de cada rede: ${repeatDates.map((d) => d.split("-").reverse().slice(0, 2).join("/")).join(", ")}.`
                  : repeatMode === "weekly" ? "Escolha os dias da semana." : "Informe 2 dias ou mais."}
                {" "}Máximo de {STORY_REPEAT_MAX} publicações em até {STORY_REPEAT_MAX_DAYS} dias.
              </p>
            )}
          </div>
        )}

        {progress && <p className="text-sm text-[#667085]">{progress}</p>}
        {error && <p className="rounded-lg bg-[#FEE4E2] px-3 py-2 text-sm text-[#B42318]">{error}</p>}

        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          {canNow && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => void submit(true)}
              className={`flex h-11 flex-1 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold disabled:opacity-60 ${
                instant ? "text-white" : "border border-[#D0D5DD] bg-white text-[#344054] hover:bg-[#F6F7FB]"
              }`}
              style={instant ? { backgroundColor: "#FF2B00" } : undefined}
            >
              <Zap size={16} aria-hidden />
              {busy === "now" ? "Publicando..." : "Publicar agora"}
            </button>
          )}
          {queueAvailable && (
            <button
              type="button"
              disabled={disabled || !!busy}
              onClick={() => void addToQueue()}
              title={platforms.map((p) => `${LABEL[p]}: ${queueNext![p]![0] ? formatSlot(queueNext![p]![0]!) : "sem horário livre"}`).join(" · ")}
              className="flex h-11 flex-1 items-center justify-center gap-2 rounded-lg border border-[#D0D5DD] bg-white px-4 text-sm font-semibold text-[#344054] hover:bg-[#F6F7FB] disabled:opacity-60"
            >
              <ListPlus size={16} aria-hidden />
              {busy === "queue" ? "Agendando..." : "Adicionar à fila"}
            </button>
          )}
          {!instant && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => void submit(false)}
              className="flex h-11 flex-1 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-60"
              style={{ backgroundColor: "#FF2B00" }}
            >
              <CalendarClock size={16} aria-hidden />
              {busy === "schedule" ? "Agendando..." : platforms.length === 0 ? "Agendar" : `Agendar para ${[...new Set(platforms.map(timeOf))].join(" / ")}`}
            </button>
          )}
        </div>
        {queueAvailable && (
          <p className={`text-xs ${queueFull && queueFull.length ? "text-[#B42318]" : "text-[#667085]"}`}>
            Fila: {platforms.map((p) => `${LABEL[p]} ${queueNext![p]![0] ? formatSlot(queueNext![p]![0]!) : "sem horário livre nos próximos 30 dias"}`).join(" · ")}
          </p>
        )}
      </fieldset>
      <aside className="min-w-0 md:sticky md:top-0 md:self-start">
        <PostPreview
          tiktokTitle={tiktok.title}
          igCover={coverAvailable ? coverPreview : null}
          platforms={platforms}
          format={format}
          media={previewMedia}
          caption={caption}
          captionByPlatform={individualCaptions ? Object.fromEntries(platforms.map((p) => [p, captionOfGroup(captionGroupOf(p))])) : undefined}
          firstComment={firstCommentMetaAvailable ? firstComment : firstCommentLinkedInAvailable ? firstCommentLinkedIn : ""}
          youtubeTitle={youtubeTitle}
          profiles={previewProfiles}
          whenLabel={instant ? "Publicando agora" : `Agendado para ${date.split("-").reverse().slice(0, 2).join("/")} às ${timeOf("FACEBOOK")}`}
        />
      </aside>
    </div>
  );
}
