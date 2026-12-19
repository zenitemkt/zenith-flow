import { describe, expect, it } from "vitest";
import { tagsFromHashtags } from "./youtube-categories";

describe("tagsFromHashtags", () => {
  it("tira o # e não repete", () => {
    expect(tagsFromHashtags("Texto #ZeniteHub #Natal2026 e #ZeniteHub de novo #Empreendedorismo")).toEqual(["ZeniteHub", "Natal2026", "Empreendedorismo"]);
  });
  it("aceita acento", () => {
    expect(tagsFromHashtags("#Empresários #Esperança")).toEqual(["Empresários", "Esperança"]);
  });
});
