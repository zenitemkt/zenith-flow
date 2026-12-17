import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@zenite-mkt/db", () => ({ prisma: {}, Prisma: { DbNull: null } }));
const { ExtrasError, extrasFor, parseExtras, spParts } = await import("./social-post-extras");
const { publishGoogleBusinessLocalPost } = await import("./google-business");
const { publishToInstagram } = await import("./meta-social");

afterEach(() => vi.unstubAllGlobals());
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("parseExtras", () => {
  it("limpa marcação, local e mantém Reels no feed ligado por padrão", () => {
    const e = parseExtras({ instagram: { userTags: [{ username: "@ana.silva", x: 2, y: 0.3 }, { username: "inválido!" }], locationId: "123456789", locationName: "Clínica" } });
    expect(e.instagram).toEqual({ userTags: [{ username: "ana.silva", x: 1, y: 0.3 }], locationId: "123456789", locationName: "Clínica", shareToFeed: true });
  });
  it("oferta do Google exige título e datas em ordem", () => {
    expect(() => parseExtras({ google: { type: "OFFER", title: "", startAt: "2026-12-20T12:00:00Z", endAt: "2026-12-21T12:00:00Z" } })).toThrow(ExtrasError);
    expect(() => parseExtras({ google: { type: "EVENT", title: "Palestra", startAt: "2026-12-21T12:00:00Z", endAt: "2026-12-20T12:00:00Z" } })).toThrow("depois do início");
    expect(parseExtras({ google: { type: "STANDARD" } }).google).toBeUndefined();
  });
  it("enquete do LinkedIn precisa de pergunta e 2 a 4 opções", () => {
    expect(() => parseExtras({ linkedin: { poll: { question: "Qual?", options: ["Só uma"] } } })).toThrow("2 a 4");
    const e = parseExtras({ linkedin: { poll: { question: "Qual?", options: ["A", "B", "", "C", "D", "E"], duration: "THREE_DAYS" } } });
    expect(e.linkedin?.poll).toEqual({ question: "Qual?", options: ["A", "B", "C", "D"], duration: "THREE_DAYS" });
  });
  it("cada rede recebe só a própria parte", () => {
    const e = parseExtras({ youtube: { playlistId: "PLabcdefghij12" }, instagram: {} });
    expect(extrasFor("YOUTUBE", e)).toEqual({ youtube: { playlistId: "PLabcdefghij12" } });
    expect(extrasFor("FACEBOOK", e)).toBeNull();
  });
  it("converte para data/hora de Brasília", () => {
    expect(spParts("2026-12-20T13:30:00Z")).toEqual({ date: { year: 2026, month: 12, day: 20 }, time: { hours: 10, minutes: 30, seconds: 0, nanos: 0 } });
  });
});

describe("envio para as redes", () => {
  it("Google: oferta vai com topicType OFFER, evento e cupom, sem o CTA", async () => {
    let sent: Record<string, unknown> = {};
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => ((sent = JSON.parse(String(init?.body))), json({ name: "p1" }))));
    await publishGoogleBusinessLocalPost("tok", {
      parent: "accounts/1/locations/2",
      summary: "Promo",
      callToAction: "LEARN_MORE",
      callToActionUrl: "https://x.com",
      special: { type: "OFFER", title: "20% off", start: spParts("2026-12-20T13:00:00Z"), end: spParts("2026-12-27T13:00:00Z"), couponCode: "NATAL20" },
    });
    expect(sent.topicType).toBe("OFFER");
    expect((sent.event as { title: string }).title).toBe("20% off");
    expect(sent.offer).toEqual({ couponCode: "NATAL20" });
    expect(sent.callToAction).toBeUndefined();
  });
  it("Instagram: foto leva user_tags com posição e location_id", async () => {
    const bodies: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
      bodies.push(String(init?.body ?? u));
      if (String(u).includes("/media_publish")) return json({ id: "m1" });
      if (String(u).includes("fields=permalink")) return json({ permalink: "https://instagram.com/p/x" });
      if (String(u).includes("status_code")) return json({ status_code: "FINISHED" });
      return json({ id: "c1" });
    }));
    await publishToInstagram({ igUserId: "ig1", token: "t", caption: "oi", media: [{ url: "https://x/a.jpg", isVideo: false }] as never, format: "FEED", budgetMs: 5000, extras: { userTags: [{ username: "ana", x: 0.25, y: 0.5 }], locationId: "999888777" } });
    const create = decodeURIComponent(bodies[0]!);
    expect(create).toContain('user_tags=[{"username":"ana","x":0.25,"y":0.5}]');
    expect(create).toContain("location_id=999888777");
  });
});
