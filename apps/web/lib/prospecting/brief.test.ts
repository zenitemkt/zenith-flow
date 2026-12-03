import { describe, expect, it } from "vitest";
import { buildSystemPrompt } from "@/lib/assistant/prompt";
import { mergeAssistantConfig } from "@/lib/assistant/config";
import { prospectBrief } from "./brief";
import { DEFAULT_WHATSAPP_SECOND, DEFAULT_WHATSAPP_THIRD, PROSPECT_GOODBYE, PROSPECT_OBJECTION_REPLIES, renderProspectReply } from "./copy";
import { PROSPECTING_NOTE } from "./outreach";
import { classifyReplyByRules, inBusinessHours, nextBusinessMoment, parseReplyLabel, refusesContact, scriptSendAt } from "./script";
import { buildFunnel } from "./funnel";
import { thirdMessageFor } from "./templates";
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

  it("resposta à pergunta final (regra de reserva): recusa, parar, objeção por motivo e interesse", () => {
    const kind = (text: string) => {
      const v = classifyReplyByRules(text);
      return v.kind === "objection" ? v.objection : v.kind;
    };
    for (const no of ["Não", "não, obrigado", "Não tenho interesse", "Não quero", "dispenso", "Não tenho interesse no momento"]) expect(kind(no)).toBe("refusal");
    for (const stop of ["Para de me mandar mensagem", "me tira da sua lista", "vou bloquear"]) expect(kind(stop)).toBe("stop");
    expect(kind("Já tenho uma empresa da família que faz")).toBe("provider");
    expect(kind("Já tenho agência")).toBe("provider");
    expect(kind("já temos quem faça")).toBe("provider");
    expect(kind("meu sobrinho que cuida")).toBe("provider");
    expect(kind("eu mesma cuido das redes")).toBe("self");
    expect(kind("tá apertado, sem verba agora")).toBe("budget");
    expect(kind("aqui é tudo por indicação")).toBe("referral");
    for (const later of ["Agora não", "no momento não", "Não é o momento", "mais pra frente"]) expect(kind(later)).toBe("timing");
    for (const open of ["Sim", "pode explicar", "Quero saber como funciona", "Quanto custa?", "Sou eu mesma", "Não conheço, me explica"]) expect(kind(open)).toBe("engaged");
    for (const yes of ["Tenho interesse", "quero sim, vamos conversar", "Pode me ligar amanhã", "manda a proposta"]) expect(kind(yes)).toBe("positive");
  });

  it("lê o rótulo do Claude sem confundir OBJ_OUTRA com outro rótulo", () => {
    expect(parseReplyLabel("OBJ_FORNECEDOR")).toEqual({ kind: "objection", objection: "provider" });
    expect(parseReplyLabel(" recusa ")).toEqual({ kind: "refusal" });
    expect(parseReplyLabel("POSITIVO.")).toEqual({ kind: "positive" });
    expect(parseReplyLabel("CONVERSA")).toEqual({ kind: "engaged" });
    expect(parseReplyLabel("talvez")).toBeNull();
  });

  it("despedida e contorno: nome do dono quando é com ele, oportunidade só do que o cadastro mostra", () => {
    const [first, second] = renderProspectReply(PROSPECT_OBJECTION_REPLIES.provider, padaria, null);
    expect(first).toBe("Que legal! Ter alguém de confiança cuidando disso faz toda a diferença 😊");
    expect(second).toContain("Quando pesquisei a Padaria Pão Quente no Google");
    expect(second).toContain("principalmente um site pra aparecer pra quem procura padaria em Americana");
    const withSite = renderProspectReply(PROSPECT_OBJECTION_REPLIES.provider, { ...padaria, website: "https://pao.com.br" }, "CARLOS SOUZA");
    expect(withSite[0]).toContain("Que legal, Carlos!");
    expect(withSite[1]).not.toContain("principalmente");
    expect(renderProspectReply(PROSPECT_GOODBYE, padaria, null)).toEqual(["Tudo bem, obrigada pelo retorno e pela atenção! Fico à disposição para uma próxima oportunidade 😊"]);
    for (const text of Object.values(PROSPECT_OBJECTION_REPLIES)) {
      expect(text).not.toMatch(/[—–]/);
      expect(renderProspectReply(text, padaria, null)).toHaveLength(2);
    }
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
    const antigo = toTemplateData({ ...padrao, subject: null, followUpSubject: null, followUpBody: null, secondBody: null, thirdBody: null, thirdSocialBody: null, thirdGeneralBody: null, receptionBody: null, imageKey: null, imageMode: null, attachments: [] });
    expect(antigo.secondBody).toBe(DEFAULT_WHATSAPP_SECOND);
    expect(antigo.thirdBody).toBe(DEFAULT_WHATSAPP_THIRD);
    expect(toTemplateData({ ...padrao, subject: null, followUpSubject: null, followUpBody: null, secondBody: "Oi", thirdBody: "", thirdSocialBody: null, thirdGeneralBody: null, receptionBody: null, imageKey: null, imageMode: null, attachments: [] }).thirdBody).toBe("");
  });

  it("roteiro sai de 40 a 90 s depois no horário comercial; à noite, só às 8h", () => {
    const tarde = new Date("2026-12-01T17:00:00Z"); // 14h em Brasília
    expect(scriptSendAt(tarde, () => 0).getTime() - tarde.getTime()).toBe(40_000);
    expect(scriptSendAt(tarde, () => 1).getTime() - tarde.getTime()).toBe(90_000);
    const noite = new Date("2026-12-02T01:30:00Z"); // 22h30 de 01/12 em Brasília
    expect(scriptSendAt(noite, () => 0).toISOString()).toBe("2026-12-02T11:00:00.000Z"); // 8h de 02/12
    const madrugada = new Date("2026-12-02T08:00:00Z"); // 5h de 02/12
    expect(nextBusinessMoment(madrugada).toISOString()).toBe("2026-12-02T11:00:00.000Z");
    expect(scriptSendAt(madrugada, () => 1).toISOString()).toBe("2026-12-02T11:30:00.000Z");
    expect(inBusinessHours(new Date("2026-12-01T22:59:00Z"))).toBe(true); // 19h59
    expect(inBusinessHours(new Date("2026-12-01T23:00:00Z"))).toBe(false); // 20h
  });

  it("mensagem 3 certa pra cada dor", () => {
    const t = defaultTemplate("whatsapp");
    expect(thirdMessageFor(t, "site")).toBe(t.thirdBody);
    expect(thirdMessageFor(t, "social")).toBe(t.thirdSocialBody);
    expect(thirdMessageFor(t, "general")).toBe(t.thirdGeneralBody);
    expect(thirdMessageFor(t, "reception")).toBe(t.receptionBody);
  });

  it("funil agrupa por dor, nicho e modelo", () => {
    const o = (segment: string, templateId: string | null, pain: string | null, r: boolean, w: boolean, d = false, c = false) => ({ segment, templateId, pain, replied: r, warm: w, disqualified: d, client: c });
    const funnel = buildFunnel(
      [o("academia", "a", "site", true, true), o("academia", "a", "social", true, false, true), o("padaria", null, null, false, false), o("padaria", "b", "site", true, true, false, true)],
      (id) => (id ? `Modelo ${id}` : "Sem registro"),
    );
    expect(funnel.total).toEqual({ label: "Total", sent: 4, replied: 3, warm: 2, disqualified: 1, clients: 1 });
    expect(funnel.byPain.find((r) => r.label === "Sem site")).toMatchObject({ sent: 2, warm: 2 });
    expect(funnel.byPain.find((r) => r.label === "Sem registro")).toMatchObject({ sent: 1 });
    expect(funnel.byNiche.map((r) => r.label)).toEqual(["academia", "padaria"]);
    expect(funnel.byTemplate.find((r) => r.label === "Modelo a")).toMatchObject({ sent: 2, replied: 2 });
  });
});
