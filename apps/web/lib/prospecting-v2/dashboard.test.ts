import { describe, expect, it } from "vitest";
import { rate, summarize, type DashboardRow } from "./dashboard";

const d = new Date("2026-12-07T13:00:00.000Z");
const row = (over: Partial<DashboardRow>): DashboardRow => ({
  id: "p",
  campaignId: "c",
  stage: "novo",
  enrichedAt: null,
  decisionMaker: null,
  cadenceStartedAt: null,
  whatsappAt: null,
  whatsappSkipped: false,
  directAt: null,
  directSkipped: false,
  emailAt: null,
  emailSkipped: false,
  lastTouchAt: null,
  lastTouchSkipped: false,
  repliedAt: null,
  replyChannel: null,
  returnAt: null,
  leadId: null,
  ...over,
});

describe("painel", () => {
  it("soma o funil: pulado não conta como enviado; reunião e fechamento vêm de fora", () => {
    const rows = [
      row({ id: "a", enrichedAt: d, decisionMaker: "Ana", cadenceStartedAt: d, whatsappAt: d, directAt: d, directSkipped: true, repliedAt: d, replyChannel: "whatsapp", stage: "respondeu", leadId: "L1" }),
      row({ id: "b", cadenceStartedAt: d, whatsappAt: d, emailAt: d, stage: "sem_resposta" }),
      row({ id: "c", cadenceStartedAt: d, repliedAt: d, replyChannel: "email", stage: "agora_nao" }),
      row({ id: "d", stage: "saiu" }),
    ];
    const f = summarize(rows, new Set(["a"]), new Set(["L1"]));
    expect(f).toMatchObject({ found: 4, enriched: 1, withDecisionMaker: 1, inCadence: 3, whatsapp: 2, direct: 0, email: 1, replied: 2, meetings: 1, closed: 1, notNow: 1, optOut: 1, noReply: 1 });
    expect(f.repliedBy).toEqual({ whatsapp: 1, email: 1 });
  });

  it("percentual sem base vira traço", () => {
    expect(rate(1, 3)).toBe("33%");
    expect(rate(0, 0)).toBe("—");
  });
});
