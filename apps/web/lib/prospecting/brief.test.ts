import { describe, expect, it } from "vitest";
import { buildSystemPrompt } from "@/lib/assistant/prompt";
import { mergeAssistantConfig } from "@/lib/assistant/config";
import { prospectBrief } from "./brief";
import { DEFAULT_WHATSAPP_SECOND, DEFAULT_WHATSAPP_THIRD } from "./copy";
import { PROSPECTING_NOTE } from "./outreach";
import { negativeAnswer, refusesContact } from "./script";
import { defaultTemplate, parseTemplateInput, toTemplateData } from "./templates";

const padaria = {
  name: "Padaria Pão Quente",
  segment: "padaria",
  city: "Americana, SP",
  category: "Padaria",
  address: "Rua X, 10",
  website: null,
  rating: 4.3,
  reviewCount: 80,
  potential: "Sem site próprio, espaço para crescer online",
  ownerName: "CARLOS SOUZA",
};

describe("roteiro de prospecção da Milena", () => {
  it("resumo do cadastro só com o que existe, sem dizer que analisou o site", () => {
    const owner = prospectBrief(padaria, true);
    expect(owner).toContain("proprietário, Carlos");
    expect(owner).toContain("sem site próprio");
    expect(owner).toContain("Sem site próprio, espaço para crescer online");
    const maps = prospectBrief({ ...padaria, website: "https://pao.com.br", ownerName: null }, false);
    expect(maps).toContain("recepção");
    expect(maps).toContain("NÃO abriu nem analisou o site");
  });

  it("nota do primeiro contato avisa que o roteiro sai pelo sistema", () => {
    const note = PROSPECTING_NOTE("Carlos, proprietário(a) da Padaria Pão Quente");
    expect(note.startsWith("[sistema]")).toBe(true);
    expect(note).toContain("só uma saudação");
    expect(note).toContain("o sistema manda sozinho a sua apresentação e o gancho");
  });

  it("só recusa clara segura o roteiro", () => {
    for (const no of ["Não tenho interesse", "nao temos interesse, obrigado", "Para de me mandar mensagem", "me tira da sua lista", "Não quero"]) expect(refusesContact(no)).toBe(true);
    for (const ok of ["Oi, tudo e você?", "Quem é?", "tudo bem sim", "Agora não posso falar", "Oi! Tudo ótimo"]) expect(refusesContact(ok)).toBe(false);
  });

  it("resposta à pergunta final: negativa desqualifica, o resto é interesse (regra de reserva)", () => {
    for (const no of ["Não", "não, obrigado", "Agora não", "no momento não", "Já tenho agência", "já temos quem faça", "Não é o momento", "dispenso"]) expect(negativeAnswer(no)).toBe(true);
    for (const yes of ["Sim", "pode explicar", "Quero saber como funciona", "Quanto custa?", "nunca ouvi falar, como funciona?", "Não conheço, me explica"]) expect(negativeAnswer(yes)).toBe(false);
  });

  it("prompt ganha o roteiro só nas conversas de prospecção", () => {
    const config = mergeAssistantConfig(null);
    const base = { now: new Date("2026-12-01T12:00:00Z"), profileName: null, leadSummary: null, classification: null, upcomingBooking: null };
    expect(buildSystemPrompt(config, base)).not.toContain("Conversa de prospecção ativa");
    const withProspect = buildSystemPrompt(config, { ...base, prospect: prospectBrief(padaria, true) });
    expect(withProspect).toContain("Conversa de prospecção ativa");
    expect(withProspect).toContain("Serviço 3, sistemas, inteligência artificial e automações");
    expect(withProspect).toContain("Padaria Pão Quente");
    expect(withProspect).toContain("Quer falar com alguém da equipe?");
  });

  it("modelo de WhatsApp exige a mensagem 2; modelo antigo sem ela usa o texto padrão", () => {
    expect(parseTemplateInput("whatsapp", { name: "Padaria", body: "Olá, {nome}!" }, "ag1")).toEqual({ error: expect.any(String) });
    const ok = parseTemplateInput("whatsapp", { name: "Padaria", body: "Olá, {nome}!", secondBody: "Prazer!" }, "ag1");
    expect("data" in ok && ok.data.secondBody).toBe("Prazer!");
    const padrao = defaultTemplate("whatsapp");
    const antigo = toTemplateData({ ...padrao, subject: null, followUpSubject: null, followUpBody: null, secondBody: null, thirdBody: null, imageKey: null, imageMode: null, attachments: [] });
    expect(antigo.secondBody).toBe(DEFAULT_WHATSAPP_SECOND);
    expect(antigo.thirdBody).toBe(DEFAULT_WHATSAPP_THIRD);
    expect(toTemplateData({ ...padrao, subject: null, followUpSubject: null, followUpBody: null, secondBody: "Oi", thirdBody: "", imageKey: null, imageMode: null, attachments: [] }).thirdBody).toBe("");
  });
});
