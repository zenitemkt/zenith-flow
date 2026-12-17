import { describe, expect, it } from "vitest";
import { previewWarnings } from "./PostPreview";

const img = { url: "x", isVideo: false };

describe("previewWarnings", () => {
  it("avisa legenda longa e hashtags demais no Instagram", () => {
    const caption = `${"a".repeat(2200)} ${Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ")}`;
    const w = previewWarnings({ platform: "INSTAGRAM", format: "FEED", caption, media: [img] });
    expect(w.some((x) => x.includes("aceita até 2200"))).toBe(true);
    expect(w.some((x) => x.includes("31 hashtags"))).toBe(true);
  });
  it("YouTube sem título e LinkedIn com carrossel", () => {
    expect(previewWarnings({ platform: "YOUTUBE", format: "FEED", caption: "", media: [], title: "" })).toContain("Falta o título do vídeo no YouTube.");
    expect(previewWarnings({ platform: "LINKEDIN", format: "FEED", caption: "oi", media: [img, img] })[0]).toContain("carrossel em PDF");
    expect(previewWarnings({ platform: "LINKEDIN", format: "FEED", caption: "oi", media: [img, { url: "v", isVideo: true }] })).toContain("O carrossel do LinkedIn vira PDF e não aceita vídeo.");
  });
  it("legenda curta no Facebook não gera aviso", () => {
    expect(previewWarnings({ platform: "FACEBOOK", format: "FEED", caption: "Olá", media: [img] })).toEqual([]);
  });
});
