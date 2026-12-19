import { describe, expect, it } from "vitest";
import { checkCaptionResult, parseCaptionResult } from "./caption-ai";

describe("conferência das legendas da rotina", () => {
  it("aceita texto dentro das regras", () => {
    const r = parseCaptionResult({ captions: { LINKEDIN: "Abrimos a agenda de dezembro.\n\nVeja os horários no site.\n\n#marketing #negocios #americana", GOOGLE_BUSINESS: "Agenda de dezembro aberta em Americana. Reserve pelo botão." }, youtubeTitles: ["Como aparecer no Google Maps em 2027", "3 erros que tiram sua loja do Maps", "Vale a pena pagar anúncio no Google?"], youtubeTags: ["google maps", "google meu negócio", "perfil da empresa no google", "seo local", "marketing local", "americana", "loja no google", "avaliações no google"] });
    expect(checkCaptionResult({ targets: ["LINKEDIN", "GOOGLE_BUSINESS"], youtubeTitles: true }, r)).toEqual([]);
  });
  it("recusa vícios, hashtags demais, telefone no Google e títulos errados", () => {
    const r = parseCaptionResult({ captions: { LINKEDIN: "Isso não é sorte, é método — #a #b #c #d #e #f", GOOGLE_BUSINESS: "Ligue (19) 99999-1234 #promo" }, youtubeTitles: ["CURTO", "#dica de ouro para lojas"] });
    const issues = checkCaptionResult({ targets: ["LINKEDIN", "GOOGLE_BUSINESS"], youtubeTitles: true }, r).join(" | ");
    expect(issues).toContain("travessão");
    expect(issues).toContain('"não é X, é Y"');
    expect(issues).toContain("6 hashtags");
    expect(issues).toContain("telefone");
    expect(issues).toContain("exatamente 3");
    expect(issues).toContain("Título 2: sem hashtag");
  });
  it("legenda que faltou", () => {
    expect(checkCaptionResult({ targets: ["YOUTUBE"], youtubeTitles: false }, parseCaptionResult({ captions: {} }))).toEqual(["YOUTUBE: legenda vazia."]);
  });
});

describe("frases proibidas com acento", () => {
  it("pega é importante", () => {
    const r = parseCaptionResult({ captions: { LINKEDIN: "Hoje é importante revisar a agenda." } });
    expect(checkCaptionResult({ targets: ["LINKEDIN"], youtubeTitles: false }, r)).toEqual(['LINKEDIN: "é importante".']);
  });
  it("cobra as tags do YouTube junto com os títulos", () => {
    const r = parseCaptionResult({ captions: {}, youtubeTitles: ["Como aparecer no Google Maps em 2027", "3 erros que tiram sua loja do Maps", "Vale a pena pagar anúncio no Google?"], youtubeTags: ["#seo", "seo"] });
    const issues = checkCaptionResult({ targets: [], youtubeTitles: true }, r);
    expect(issues.some((i) => i.includes("de 8 a 15"))).toBe(true);
    expect(issues.some((i) => i.includes("sem #"))).toBe(true);
  });
});
