import { describe, expect, it } from "vitest";
import { matchesYouTubeUpload } from "./youtube-social";

const ig = { caption: "Por que uma empresa de pneus criou o guia de restaurantes mais famoso do mundo? 🛞⭐\n\nA história da Michelin...\n#marketing", timestamp: "2026-12-03T15:00:00+0000" };
describe("matchesYouTubeUpload", () => {
  it("mesmo título com #Shorts", () => expect(matchesYouTubeUpload(ig, [{ title: "Por que uma empresa de pneus criou o guia de restaurantes mais famoso do mundo? #Shorts", description: "", publishedAt: "2026-12-03T18:00:00Z" }])).toBe(true));
  it("título curto diferente, descrição com a legenda", () => expect(matchesYouTubeUpload(ig, [{ title: "Michelin", description: ig.caption, publishedAt: "2026-12-04T10:00:00Z" }])).toBe(true));
  it("outro vídeo", () => expect(matchesYouTubeUpload(ig, [{ title: "Carro de som ainda funciona na rua?", description: "", publishedAt: "2026-12-05T10:00:00Z" }])).toBe(false));
  it("data muito antes", () => expect(matchesYouTubeUpload(ig, [{ title: ig.caption.split("\n")[0]!, description: "", publishedAt: "2026-10-01T10:00:00Z" }])).toBe(false));
});
