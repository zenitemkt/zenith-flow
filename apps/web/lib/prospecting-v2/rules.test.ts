import { describe, expect, it } from "vitest";
import { MAX_CAMPAIGN_CITIES, parseCampaignInput, parseCities, placeToProspect, v1AlreadyTouched, type V1ProspectState } from "./rules";

const valid = { name: "Escolinhas · Matrículas 2027", segment: "escola infantil", cities: "Americana, SP\nNova Odessa, SP", offer: "Campanha de Matrículas 2027", maxPerSearch: 40 };

describe("parseCities", () => {
  it("aceita texto por linha ou ';', tira espaços e repetidas (sem diferenciar maiúsculas)", () => {
    expect(parseCities(" Americana, SP \n\nnova odessa, SP; Americana, sp")).toEqual(["Americana, SP", "nova odessa, SP"]);
    expect(parseCities(["Campinas", "", "Campinas"])).toEqual(["Campinas"]);
    expect(parseCities(null)).toEqual([]);
  });
});

describe("parseCampaignInput", () => {
  it("campanha completa passa", () => {
    const result = parseCampaignInput(valid);
    expect(result).toEqual({ data: { name: valid.name, segment: "escola infantil", cities: ["Americana, SP", "Nova Odessa, SP"], offer: valid.offer, maxPerSearch: 40 } });
  });

  it("exige nome, nicho, cidade e oferta na criação", () => {
    expect(parseCampaignInput({ ...valid, name: "  " })).toEqual({ error: "Dê um nome à campanha." });
    expect(parseCampaignInput({ ...valid, segment: "" })).toHaveProperty("error");
    expect(parseCampaignInput({ ...valid, cities: "" })).toEqual({ error: "Informe pelo menos uma cidade." });
    expect(parseCampaignInput({ ...valid, offer: undefined })).toHaveProperty("error");
    expect(parseCampaignInput(null)).toHaveProperty("error");
  });

  it("limita cidades e empresas por cidade", () => {
    const many = Array.from({ length: MAX_CAMPAIGN_CITIES + 1 }, (_, i) => `Cidade ${i}`);
    expect(parseCampaignInput({ ...valid, cities: many })).toHaveProperty("error");
    expect(parseCampaignInput({ ...valid, maxPerSearch: 4 })).toHaveProperty("error");
    expect(parseCampaignInput({ ...valid, maxPerSearch: 101 })).toHaveProperty("error");
    expect(parseCampaignInput({ ...valid, maxPerSearch: "abc" })).toHaveProperty("error");
  });

  it("edição parcial só valida o que veio; situação precisa ser conhecida", () => {
    expect(parseCampaignInput({ status: "paused" }, true)).toEqual({ data: { status: "paused" } });
    expect(parseCampaignInput({ status: "apagada" }, true)).toEqual({ error: "Situação inválida." });
    expect(parseCampaignInput({ name: "" }, true)).toEqual({ error: "Dê um nome à campanha." });
  });
});

describe("placeToProspect", () => {
  it("converte empresa com telefone e normaliza os campos", () => {
    const result = placeToProspect({ title: " Escola Arco-Íris ", placeId: "abc", phoneUnformatted: "+55 19 99999-1234", website: "https://arcoiris.com.br", totalScore: 4.8, reviewsCount: 120, categoryName: "Escola infantil" });
    expect(result).toMatchObject({ data: { name: "Escola Arco-Íris", phone: "5519999991234", placeId: "abc", website: "https://arcoiris.com.br", rating: 4.8, reviewCount: 120, category: "Escola infantil" } });
  });

  it("pula sem nome, fechada e sem nenhum contato", () => {
    expect(placeToProspect({ title: "", phone: "19 99999-1234" })).toEqual({ skip: "sem_nome" });
    expect(placeToProspect({ title: "X", phone: "19 99999-1234", permanentlyClosed: true })).toEqual({ skip: "fechada" });
    expect(placeToProspect({ title: "X", website: "https://x.com" })).toEqual({ skip: "sem_contato" });
  });

  it("aceita só e-mail como contato", () => {
    expect(placeToProspect({ title: "X", email: "Contato@X.com.br" })).toMatchObject({ data: { email: "contato@x.com.br", phone: null } });
  });
});

describe("v1AlreadyTouched", () => {
  const fresh: V1ProspectState = { status: "NOVO", optOut: false, whatsappSentAt: null, ownerWhatsappSentAt: null, emailStep: 0, ownerEmailStep: 0, emailExportedAt: null, ownerEmailExportedAt: null };

  it("empresa só encontrada pela V1, sem contato, pode entrar na V2", () => {
    expect(v1AlreadyTouched(fresh)).toBe(false);
  });

  it("qualquer contato, resposta, descarte ou pedido de saída na V1 bloqueia", () => {
    expect(v1AlreadyTouched({ ...fresh, optOut: true })).toBe(true);
    expect(v1AlreadyTouched({ ...fresh, status: "CONTATADO" })).toBe(true);
    expect(v1AlreadyTouched({ ...fresh, status: "DESQUALIFICADO" })).toBe(true);
    expect(v1AlreadyTouched({ ...fresh, whatsappSentAt: new Date() })).toBe(true);
    expect(v1AlreadyTouched({ ...fresh, ownerWhatsappSentAt: new Date() })).toBe(true);
    expect(v1AlreadyTouched({ ...fresh, emailStep: 1 })).toBe(true);
    expect(v1AlreadyTouched({ ...fresh, ownerEmailExportedAt: new Date() })).toBe(true);
  });
});
