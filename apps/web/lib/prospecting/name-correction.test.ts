import { describe, expect, it } from "vitest";
import { detectNameCorrection, swapName } from "./copy";

describe("detectNameCorrection", () => {
  it("pega o nome depois de negar", () => {
    expect(detectNameCorrection("Oiii não e a Monica / E a Laura / Quem fala", "MONICA SILVA")).toEqual({ denied: true, name: "Laura" });
  });
  it("meu nome é", () => {
    expect(detectNameCorrection("oi, meu nome é joana", "Monica")).toEqual({ denied: false, name: "Joana" });
  });
  it("não confia em 'é a X' sem negar", () => {
    expect(detectNameCorrection("sim, é a Monica mesma, e a escola está bem", "Monica")).toEqual({ denied: false, name: null });
  });
  it("número errado sem nome", () => {
    expect(detectNameCorrection("acho que é engano", "Monica")).toEqual({ denied: true, name: null });
  });
  it("ignora cargo", () => {
    expect(detectNameCorrection("não sou a Monica, sou a secretária", "Monica")).toEqual({ denied: true, name: null });
  });
});

describe("swapName", () => {
  it("troca", () => expect(swapName("Monica, posso te explicar?", "Monica", "Laura")).toBe("Laura, posso te explicar?"));
  it("tira o nome", () => expect(swapName("Monica, posso te explicar?", "Monica", null)).toBe("Posso te explicar?"));
});
