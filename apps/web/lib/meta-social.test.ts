import { afterEach, describe, expect, it, vi } from "vitest";
import { MetaApiError } from "./meta-ads";
import { META_SOCIAL_SCOPES, RetryableSocialError, finishInstagramContainer, isIgMediaNotReadyError, publishFacebookReel } from "./meta-social";

const NOT_READY = {
  error: { message: "A mídia não está pronta para ser publicada. Aguarde um momento.", code: 9007, error_subcode: 2207027 },
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** Responde por endpoint: status do container sempre FINISHED; media_publish segue a fila dada. */
function mockGraph(publishResponses: Response[]) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/media_publish")) return publishResponses.shift() ?? json(500, { error: { message: "sem resposta" } });
      if (url.includes("fields=permalink")) return json(200, { permalink: "https://instagram.com/p/abc" });
      return json(200, { status_code: "FINISHED" });
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Instagram — permissões da conexão social", () => {
  it("pede a permissão adicional usada pelo Business Discovery via Business Manager", () => {
    expect(META_SOCIAL_SCOPES).toEqual(expect.arrayContaining(["instagram_basic", "pages_read_engagement", "ads_read"]));
  });
});

describe("Instagram — mídia ainda não pronta (9007)", () => {
  it("reconhece o erro pela code ou subcode", () => {
    expect(isIgMediaNotReadyError(new MetaApiError("x", 400, NOT_READY))).toBe(true);
    expect(isIgMediaNotReadyError(new MetaApiError("x", 400, { error: { code: 100 } }))).toBe(false);
    expect(isIgMediaNotReadyError(new Error("x"))).toBe(false);
  });

  it("espera e publica o MESMO container de novo", async () => {
    vi.useFakeTimers();
    const calls = mockGraph([json(400, NOT_READY), json(200, { id: "ig-post-1" })]);
    const promise = finishInstagramContainer({ igUserId: "ig1", token: "t", containerId: "c1", budgetMs: 30_000 });
    await vi.advanceTimersByTimeAsync(6_000);
    await expect(promise).resolves.toEqual({ externalPostId: "ig-post-1", permalink: "https://instagram.com/p/abc" });
    expect(calls.filter((u) => u.includes("/media_publish"))).toHaveLength(2);
  });

  it("sem tempo: devolve o container para o cron terminar, sem recriar a mídia", async () => {
    mockGraph([json(400, NOT_READY)]);
    const error = await finishInstagramContainer({ igUserId: "ig1", token: "t", containerId: "c1", budgetMs: 1_000 }).catch((e) => e);
    expect(error).toBeInstanceOf(RetryableSocialError);
    expect((error as RetryableSocialError).containerId).toBe("c1");
  });

  it("outros erros da Meta continuam subindo", async () => {
    mockGraph([json(400, { error: { message: "Formato inválido", code: 36003 } })]);
    await expect(finishInstagramContainer({ igUserId: "ig1", token: "t", containerId: "c1", budgetMs: 30_000 })).rejects.toBeInstanceOf(MetaApiError);
  });
});

describe("Facebook — Reels", () => {
  it("publica em três fases no /video_reels com a legenda e devolve o link do Reels", async () => {
    const calls: { url: string; body: string; headers: Record<string, string> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, body: String(init?.body ?? ""), headers: (init?.headers ?? {}) as Record<string, string> });
        if (url.startsWith("https://rupload.facebook.com")) return json(200, { success: true });
        if (String(init?.body).includes("upload_phase=start")) return json(200, { video_id: "v123", upload_url: "https://rupload.facebook.com/video-upload/v1/v123" });
        return json(200, { success: true, post_id: "p456" });
      }),
    );
    const result = await publishFacebookReel({ pageId: "page1", token: "tok", caption: "Olá #reels", media: [{ url: "https://cdn/x.mp4", isVideo: true }] as never });
    expect(calls[0]!.url).toContain("/page1/video_reels");
    expect(calls[1]!.headers.file_url).toBe("https://cdn/x.mp4");
    expect(calls[2]!.body).toContain("upload_phase=finish");
    expect(calls[2]!.body).toContain("video_state=PUBLISHED");
    expect(calls[2]!.body).toContain("description=Ol%C3%A1+%23reels");
    expect(result).toEqual({ externalPostId: "p456", permalink: "https://www.facebook.com/reel/v123" });
  });
  it("recusa Reels sem vídeo único", async () => {
    await expect(publishFacebookReel({ pageId: "p", token: "t", caption: "", media: [{ url: "a.jpg", isVideo: false }] as never })).rejects.toThrow("exatamente um vídeo");
  });
});
