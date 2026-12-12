import { describe, expect, it } from "vitest";
import { linkedinMention, toLinkedInCommentary } from "./linkedin-social";

describe("toLinkedInCommentary", () => {
  it("escapa reservados e mantém menção", () => {
    const text = `Case (real) da Michelin #marketing\n\nCom ${linkedinMention("Gabriel Espi", "urn:li:person:abc123")}`;
    expect(toLinkedInCommentary(text)).toBe("Case \\(real\\) da Michelin {hashtag|\\#|marketing}\n\nCom @[Gabriel Espi](urn:li:person:abc123)");
  });
  it("escapa _ na URN da menção", () => expect(toLinkedInCommentary(linkedinMention("Gabriel Sarmento Silva", "urn:li:person:XUKe_UtTIc"))).toBe("@[Gabriel Sarmento Silva](urn:li:person:XUKe\\_UtTIc)"));
  it("escapa @ solto", () => expect(toLinkedInCommentary("fale com @zenite")).toBe("fale com \\@zenite"));
});
