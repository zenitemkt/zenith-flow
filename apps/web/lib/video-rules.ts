/**
 * Checagem do vídeo na hora de anexar: duração e formato contra o limite de cada rede,
 * para avisar antes de agendar em vez de descobrir quando a publicação falha.
 */
/** Facebook: vídeo longo demais para Reels sai como vídeo normal da Página. */
export const facebookReelTooLong = (meta: VideoMeta | null, format: string) => format === "REEL" && !!meta && meta.duration > 90;

export interface VideoMeta {
  duration: number;
  width: number;
  height: number;
}

export interface VideoIssue {
  level: "error" | "warn";
  text: string;
}

/** Lê duração e tamanho do vídeo no navegador (null se não conseguir ler). */
export function probeVideo(source: File | string): Promise<VideoMeta | null> {
  return new Promise((resolve) => {
    const url = typeof source === "string" ? source : URL.createObjectURL(source);
    const video = document.createElement("video");
    let done = false;
    const finish = (meta: VideoMeta | null) => {
      if (done) return;
      done = true;
      if (typeof source !== "string") URL.revokeObjectURL(url);
      video.removeAttribute("src");
      video.load();
      resolve(meta);
    };
    video.preload = "metadata";
    video.muted = true;
    video.onloadedmetadata = () =>
      finish(Number.isFinite(video.duration) ? { duration: video.duration, width: video.videoWidth, height: video.videoHeight } : null);
    video.onerror = () => finish(null);
    setTimeout(() => finish(null), 20_000);
    video.src = url;
  });
}

const fmt = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${Math.round(s % 60)} s` : ""}` : `${Math.round(s * 10) / 10} s`);

/** Problemas do vídeo para as redes e o formato escolhidos. "error" impede agendar. */
export function videoIssues(
  meta: VideoMeta,
  ctx: { platforms: string[]; format: string; tiktokMaxSec?: number | null },
): VideoIssue[] {
  const out: VideoIssue[] = [];
  const d = meta.duration;
  const has = (p: string) => ctx.platforms.includes(p);
  const vertical = meta.height > meta.width;
  const verticalFormat = ctx.format === "REEL" || ctx.format === "STORY";

  if (has("INSTAGRAM")) {
    if (ctx.format === "STORY" && d > 60) out.push({ level: "error", text: `Instagram: Story de vídeo vai até 60 s, e este tem ${fmt(d)}.` });
    if (ctx.format !== "STORY" && d < 3) out.push({ level: "error", text: `Instagram: o vídeo precisa ter pelo menos 3 s (este tem ${fmt(d)}).` });
    if (ctx.format !== "STORY" && d > 15 * 60) out.push({ level: "error", text: `Instagram: Reels vai até 15 min, e este tem ${fmt(d)}.` });
  }
  if (has("FACEBOOK")) {
    if (ctx.format === "REEL" && d < 3) out.push({ level: "error", text: `Facebook: Reels precisa ter pelo menos 3 s, e este tem ${fmt(d)}.` });
    if (ctx.format === "REEL" && d > 90) out.push({ level: "warn", text: `Facebook: Reels vai até 90 s, e este tem ${fmt(d)}. No Facebook ele sai como vídeo normal no feed da Página.` });
    if (ctx.format === "STORY" && d > 60) out.push({ level: "error", text: `Facebook: Story de vídeo vai até 60 s, e este tem ${fmt(d)}.` });
  }
  if (has("YOUTUBE") && ctx.format === "REEL") {
    if (d > 180) out.push({ level: "warn", text: `YouTube: Shorts vai até 3 min. Com ${fmt(d)}, sai como vídeo normal.` });
    if (!vertical && meta.width !== meta.height) out.push({ level: "warn", text: "YouTube: vídeo horizontal não vira Shorts, sai como vídeo normal." });
  }
  if (has("TIKTOK")) {
    if (ctx.tiktokMaxSec && d > ctx.tiktokMaxSec) out.push({ level: "error", text: `TikTok: esta conta aceita vídeos de até ${fmt(ctx.tiktokMaxSec)}, e este tem ${fmt(d)}.` });
    if (d < 3) out.push({ level: "error", text: `TikTok: o vídeo precisa ter pelo menos 3 s (este tem ${fmt(d)}).` });
  }
  if (has("LINKEDIN") && (d < 3 || d > 30 * 60)) out.push({ level: "error", text: `LinkedIn: o vídeo precisa ter de 3 s a 30 min, e este tem ${fmt(d)}.` });
  if (verticalFormat && !vertical && meta.width && meta.height) {
    out.push({ level: "warn", text: "O vídeo é horizontal: em Reels e Stories ele aparece com faixas pretas ou cortado. O ideal é 9:16 (1080×1920)." });
  }
  return out;
}
