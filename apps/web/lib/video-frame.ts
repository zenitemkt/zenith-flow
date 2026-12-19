/**
 * Tira um quadro do vídeo no navegador e devolve como JPEG. Usado para a capa do YouTube
 * quando a capa escolhida é um "momento do vídeo" (o YouTube só aceita imagem, até 2 MB).
 */
export async function captureVideoFrame(source: File | string, seconds: number): Promise<File> {
  const url = typeof source === "string" ? source : URL.createObjectURL(source);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.crossOrigin = "anonymous";
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("Não foi possível ler o vídeo para tirar a capa."));
      video.src = url;
    });
    const target = Math.min(Math.max(0, seconds), Math.max(0, (video.duration || 0) - 0.05));
    await new Promise<void>((resolve, reject) => {
      video.onseeked = () => resolve();
      video.onerror = () => reject(new Error("Não foi possível ler o vídeo para tirar a capa."));
      video.currentTime = target;
    });
    // Até 1920 no lado maior: fica bem abaixo dos 2 MB do YouTube.
    const scale = Math.min(1, 1920 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.8, 0.65]) {
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
      if (blob && blob.size <= 2 * 1024 * 1024) return new File([blob], "capa-youtube.jpg", { type: "image/jpeg" });
    }
    throw new Error("A capa tirada do vídeo ficou maior que 2 MB.");
  } finally {
    if (typeof source !== "string") URL.revokeObjectURL(url);
    video.removeAttribute("src");
    video.load();
  }
}
