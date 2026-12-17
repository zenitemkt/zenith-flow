import { describe, expect, it, vi } from "vitest";
vi.mock("@zenite-mkt/db", () => ({ prisma: {} }));
const { bestHoursFromPosts, spSlot } = await import("./best-posting-times");

const post = (iso: string, likes: number, comments = 0) => ({ timestamp: new Date(iso), likeCount: likes, commentsCount: comments });

describe("best-posting-times", () => {
  it("converte para dia/hora de Brasília", () => {
    expect(spSlot(new Date("2026-12-17T22:30:00Z"))).toEqual({ weekday: 4, hour: 19 });
    expect(spSlot(new Date("2026-12-18T01:00:00Z"))).toEqual({ weekday: 4, hour: 22 });
  });
  it("melhor hora por dia só com 2+ posts no horário, pela média de curtidas + comentários", () => {
    const hours = bestHoursFromPosts([
      post("2026-12-17T22:00:00Z", 100, 10), // qui 19h
      post("2026-12-10T22:00:00Z", 80), // qui 19h
      post("2026-12-17T15:00:00Z", 30), // qui 12h
      post("2026-12-10T15:00:00Z", 20), // qui 12h
      post("2026-12-03T12:00:00Z", 999), // qui 9h, post único: ignorado
    ]);
    expect(hours[4]).toBe(19);
    expect(hours[1]).toBeNull();
  });
});
