import { describe, expect, it } from "vitest";
import { cleanQueue, freeSlots, queueSlots } from "./posting-queue";

// Quarta, 16/12/2026, 09:00 em Brasília.
const now = new Date("2026-12-16T12:00:00Z");
const q = { weekdays: [1, 3, 5], times: ["11:00", "18:00"] };

describe("fila por horários fixos", () => {
  it("lista os horários da semana em Brasília", () => {
    const s = queueSlots(q, now, 7).map((d) => d.toISOString());
    expect(s.slice(0, 4)).toEqual(["2026-12-16T14:00:00.000Z", "2026-12-16T21:00:00.000Z", "2026-12-18T14:00:00.000Z", "2026-12-18T21:00:00.000Z"]);
  });
  it("pula horário ocupado (post a menos de 30 min) e horário em cima da hora", () => {
    const busy = [new Date("2026-12-16T14:10:00Z")];
    expect(freeSlots(q, busy, now)[0]!.toISOString()).toBe("2026-12-16T21:00:00.000Z");
    expect(freeSlots(q, [], new Date("2026-12-16T13:55:00Z"))[0]!.toISOString()).toBe("2026-12-16T21:00:00.000Z");
  });
  it("fila vazia ou lotada não devolve horário", () => {
    expect(freeSlots({ weekdays: [], times: ["11:00"] }, [], now)).toEqual([]);
    const all = queueSlots(q, now);
    expect(freeSlots(q, all, now)).toEqual([]);
  });
  it("limpa a configuração", () => {
    expect(cleanQueue([5, 1, 1, 9, "x"], ["18:00", "7:00", "11:00", "25:00"])).toEqual({ weekdays: [1, 5], times: ["11:00", "18:00"] });
  });
});
