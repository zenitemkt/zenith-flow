import { describe, expect, it, vi } from "vitest";
vi.mock("@vercel/functions", () => ({ getCache: () => ({}) }));
vi.mock("@zenite-mkt/db", () => ({ prisma: {} }));
const { combineGrids, engagementGrid, spSlot, topSlots } = await import("./best-posting-times");

describe("best-times", () => {
  it("converte para dia/hora de Brasília", () => {
    // 2026-12-17 (quinta) 22:30 UTC = 19:30 em Brasília.
    expect(spSlot(new Date("2026-12-17T22:30:00Z"))).toEqual({ weekday: 4, hour: 19 });
    // 2026-12-18 01:00 UTC = quinta 22h em Brasília.
    expect(spSlot(new Date("2026-12-18T01:00:00Z"))).toEqual({ weekday: 4, hour: 22 });
  });
  it("engajamento médio por horário e ranking sem madrugada", () => {
    const posts = [
      { at: new Date("2026-12-17T22:00:00Z"), likes: 100, comments: 10 },
      { at: new Date("2026-12-10T22:00:00Z"), likes: 80, comments: 0 },
      { at: new Date("2026-12-16T15:00:00Z"), likes: 20, comments: 0 },
      { at: new Date("2026-12-16T06:00:00Z"), likes: 500, comments: 0 }, // 3h da manhã em Brasília
    ];
    const grid = combineGrids(null, engagementGrid(posts));
    const top = topSlots(grid, 2);
    expect(top[0]).toMatchObject({ weekday: 4, hour: 19 });
    expect(top.every((t) => t.hour >= 7)).toBe(true);
  });
});
