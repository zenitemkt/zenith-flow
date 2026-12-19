import { afterEach, describe, expect, it, vi } from "vitest";
import { effectiveCompetitorWebsite, fetchPageSpeedScore, normalizeWebsiteUrl, vitalsFrom } from "./competitor-pagespeed";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("PageSpeed dos concorrentes", () => {
  it("normaliza domínio sem protocolo e recusa protocolos estranhos", () => {
    expect(normalizeWebsiteUrl("exemplo.com.br")).toBe("https://exemplo.com.br/");
    expect(normalizeWebsiteUrl("ftp://exemplo.com.br")).toBeNull();
  });

  it("prioriza o site oficial manual e volta ao link da bio quando ele é removido", () => {
    expect(effectiveCompetitorWebsite({ website: "https://linktr.ee/perfil", websiteOverride: "empresa.com.br" })).toBe("https://empresa.com.br/");
    expect(effectiveCompetitorWebsite({ website: "https://linktr.ee/perfil", websiteOverride: null })).toBe("https://linktr.ee/perfil");
  });

  it("converte a nota decimal do Lighthouse para 0 a 100", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ lighthouseResult: { categories: { performance: { score: 0.87 } } } }) });
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchPageSpeedScore("https://exemplo.com.br")).toBe(87);
    const requestUrl = new URL(fetchMock.mock.calls[0]![0]);
    expect(requestUrl.searchParams.get("strategy")).toBe("mobile");
    expect(requestUrl.searchParams.get("category")).toBe("performance");
  });
});

describe("vitalsFrom", () => {
  it("lê laboratório, usuários reais e as maiores oportunidades", () => {
    const v = vitalsFrom({
      lighthouseResult: { audits: {
        "largest-contentful-paint": { numericValue: 4200 },
        "cumulative-layout-shift": { numericValue: 0.05 },
        "total-blocking-time": { numericValue: 300 },
        "render-blocking-resources": { title: "Elimine recursos que bloqueiam a renderização", score: 0.3, details: { type: "opportunity", overallSavingsMs: 900 } },
        "uses-webp-images": { title: "Imagens modernas", score: 0.5, details: { type: "opportunity", overallSavingsMs: 1500 } },
        "tiny": { title: "Pouco ganho", score: 0.5, details: { type: "opportunity", overallSavingsMs: 40 } },
      } },
      loadingExperience: { overall_category: "AVERAGE", metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 2800 }, CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 12 } } },
    });
    expect(v.lab).toMatchObject({ lcp: 4200, cls: 0.05, tbt: 300, fcp: null });
    expect(v.field).toMatchObject({ lcp: 2800, cls: 0.12, inp: null, category: "AVERAGE" });
    expect(v.opportunities.map((o) => o.savingsMs)).toEqual([1500, 900]);
  });
});

