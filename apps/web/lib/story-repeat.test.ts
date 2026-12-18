import { describe, expect, it } from "vitest";
import { buildRepeatDates, parseExtraDates, shiftToDate } from "./story-repeat";

describe("Story recorrente", () => {
  it("todos os dias por N dias", () => {
    expect(buildRepeatDates("2026-12-30", { mode: "daily", days: 4 })).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });
  it("dias fixos da semana até uma data (primeira data sempre entra)", () => {
    // 18/12/2026 é sexta. Seg (1) e qua (3) até 30/12.
    expect(buildRepeatDates("2026-12-18", { mode: "weekly", weekdays: [1, 3], until: "2026-12-30" })).toEqual(["2026-12-18", "2026-12-21", "2026-12-23", "2026-12-28", "2026-12-30"]);
  });
  it("limita a 90 dias e 60 publicações", () => {
    expect(buildRepeatDates("2026-12-18", { mode: "daily", days: 500 })).toHaveLength(60);
    const weekly = buildRepeatDates("2026-12-18", { mode: "weekly", weekdays: [1], until: "2028-01-01" });
    expect(weekly.at(-1)! <= "2027-03-18").toBe(true);
  });
  it("datas extras do servidor ignoram lixo, passado e a própria data", () => {
    expect(parseExtraDates(["2026-12-19", "2026-12-18", "2026-12-17", "x", "2026-12-19", "2027-06-01"], "2026-12-18")).toEqual(["2026-12-19"]);
  });
  it("mantém o horário em outro dia", () => {
    expect(shiftToDate(new Date("2026-12-18T21:30:00Z"), "2026-12-18", "2026-12-21").toISOString()).toBe("2026-12-21T21:30:00.000Z");
  });
});
