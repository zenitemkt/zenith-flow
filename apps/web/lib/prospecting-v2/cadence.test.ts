import { describe, expect, it } from "vitest";
import { DAILY_START_HARD_CAP, DAILY_START_LIMIT, DEFAULT_TEXTS, addDays, startRoom, cadenceFinished, dayKey, emailDue, manualStepDue, outreachBrief, parseInstagram, parseTextsInput, renderText, returnDays, textFor, type CadenceState } from "./cadence";

// 10h de Brasília em cada dia.
const at = (day: string) => new Date(`${day}T13:00:00.000Z`);
const base: CadenceState = { phone: "5519999991234", email: "contato@escola.com.br", whatsappAt: null, whatsappSkipped: false, directAt: null, directSkipped: false, emailAt: null, emailSkipped: false, lastTouchAt: null, lastTouchSkipped: false };

describe("quantas entram na cadência por dia", () => {
  it("25 é o planejado: além disso só confirmando, até o teto de segurança", () => {
    expect(DAILY_START_LIMIT).toBe(25);
    expect(startRoom(20, false)).toBe(5);
    expect(startRoom(25, false)).toBe(0);
    expect(startRoom(25, true)).toBe(DAILY_START_HARD_CAP - 25);
    expect(startRoom(DAILY_START_HARD_CAP, true)).toBe(0);
    expect(startRoom(130, true)).toBe(0);
  });
});

describe("dias", () => {
  it("dia de Brasília e soma de dias atravessando o mês", () => {
    expect(dayKey(new Date("2026-12-07T02:30:00.000Z"))).toBe("2026-12-06"); // 23h30 em Brasília
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });
});

describe("manualStepDue", () => {
  it("D0: WhatsApp vence no dia em que entrou e fica atrasado depois", () => {
    expect(manualStepDue(base, "2026-12-07", "2026-12-07")).toEqual({ step: "whatsapp", dueDay: "2026-12-07", late: false });
    expect(manualStepDue(base, "2026-12-07", "2026-12-09")).toMatchObject({ step: "whatsapp", late: true });
  });

  it("D1: Direct só no dia seguinte ao WhatsApp resolvido (mesmo se o D0 atrasou)", () => {
    const sentLate = { ...base, whatsappAt: at("2026-12-09") };
    expect(manualStepDue(sentLate, "2026-12-07", "2026-12-09")).toBeNull();
    expect(manualStepDue(sentLate, "2026-12-07", "2026-12-10")).toEqual({ step: "direct", dueDay: "2026-12-10", late: false });
  });

  it("D7: último toque só se o WhatsApp saiu de verdade", () => {
    const done = { ...base, whatsappAt: at("2026-12-07"), directAt: at("2026-12-08") };
    expect(manualStepDue(done, "2026-12-07", "2026-12-13")).toBeNull();
    expect(manualStepDue(done, "2026-12-07", "2026-12-14")).toMatchObject({ step: "last_touch", dueDay: "2026-12-14" });
    expect(manualStepDue({ ...done, whatsappSkipped: true }, "2026-12-07", "2026-12-20")).toBeNull();
  });
});

describe("emailDue e cadenceFinished", () => {
  const afterD1 = { ...base, whatsappAt: at("2026-12-07"), directAt: at("2026-12-08") };

  it("e-mail vence 3 dias depois do WhatsApp, só com e-mail cadastrado", () => {
    expect(emailDue(afterD1, "2026-12-09")).toBe(false);
    expect(emailDue(afterD1, "2026-12-10")).toBe(true);
    expect(emailDue({ ...afterD1, email: null }, "2026-12-10")).toBe(false);
    expect(emailDue({ ...base }, "2026-12-30")).toBe(false); // D0 ainda na fila
  });

  it("termina quando todas as etapas que se aplicam estão resolvidas", () => {
    expect(cadenceFinished(afterD1)).toBe(false);
    expect(cadenceFinished({ ...afterD1, emailAt: at("2026-12-10") })).toBe(false); // falta o D7
    expect(cadenceFinished({ ...afterD1, emailAt: at("2026-12-10"), lastTouchAt: at("2026-12-14") })).toBe(true);
    // Sem WhatsApp e sem e-mail: Direct resolvido basta.
    expect(cadenceFinished({ ...base, phone: null, email: null, whatsappAt: at("2026-12-07"), whatsappSkipped: true, directAt: at("2026-12-08") })).toBe(true);
  });
});

describe("textos", () => {
  const ctx = { company: "Escola Arco-Íris", city: "Americana, SP", segment: "escola infantil", offer: "uma campanha de matrículas 2027.", agency: "Zenite", personName: null };

  it("sem nome some o {nome}; troca empresa, cidade, oferta (sem ponto final) e agência", () => {
    const text = renderText(DEFAULT_TEXTS.whatsappBody, ctx);
    expect(text.startsWith("Olá! Tudo bem?")).toBe(true);
    expect(text).toContain("Aqui é da Zenite");
    expect(text).toContain("Pensei numa ideia para a Escola Arco-Íris: uma campanha de matrículas 2027.");
    expect(text).not.toMatch(/\{\w+\}/);
    expect(renderText("{cidade}", ctx)).toBe("Americana");
  });

  it("com nome usa só o primeiro, capitalizado", () => {
    expect(renderText("Olá, {nome}!", { ...ctx, personName: "PATRICIA SOUZA" })).toBe("Olá, Patricia!");
  });

  it("{gancho} some com a linha e {diagnostico} com o parágrafo quando vazios", () => {
    const empty = renderText(DEFAULT_TEXTS.emailBody, ctx);
    expect(empty).not.toContain("Olhando a presença");
    expect(empty).not.toMatch(/\n{3,}/);
    expect(renderText(DEFAULT_TEXTS.whatsappBody, ctx)).not.toContain("\n\n");
    const full = { ...ctx, hook: "Vi que vocês abriram turma de berçário.", diagnosis: "• Sem site próprio" };
    expect(renderText(DEFAULT_TEXTS.whatsappBody, full)).toContain("região.\nVi que vocês abriram turma de berçário.\nPensei");
    expect(renderText(DEFAULT_TEXTS.emailBody, full)).toContain("melhorar rápido:\n• Sem site próprio\n\nSe fizer sentido");
  });

  it("texto da campanha ou o padrão; entrada validada", () => {
    expect(textFor({ directBody: "  " }, "directBody")).toBe(DEFAULT_TEXTS.directBody);
    expect(textFor({ directBody: "Oi" }, "directBody")).toBe("Oi");
    expect(parseTextsInput({ whatsappBody: "", emailSubject: " Oi " })).toEqual({ data: { whatsappBody: null, emailSubject: "Oi" } });
    expect(parseTextsInput({ emailSubject: "x".repeat(151) })).toHaveProperty("error");
    expect(parseTextsInput({ directBody: 3 })).toHaveProperty("error");
  });
});

describe("agora não e contexto da Milena", () => {
  it("prazo de retorno fica entre 60 e 90 dias (75 sem prazo)", () => {
    expect(returnDays(undefined)).toBe(75);
    expect(returnDays(30)).toBe(60);
    expect(returnDays("120")).toBe(90);
    expect(returnDays(70.4)).toBe(70);
  });

  it("resumo só com o que sabemos", () => {
    const base = { company: "Escola Arco-Íris", city: "Americana, SP", segment: "escola infantil", campaign: "Matrículas 2027", offer: "uma campanha de matrículas.", decisionMaker: null, decisionMakerRole: null, talkingTo: "o número da empresa", diagnosis: "", hook: null, sentSteps: [] };
    const empty = outreachBrief(base);
    expect(empty).toContain("Escola Arco-Íris (escola infantil em Americana)");
    expect(empty).toContain("Oferta que levamos: uma campanha de matrículas.");
    expect(empty).toContain("Não sabemos o nome de quem decide");
    expect(empty).toContain("Não temos diagnóstico");
    expect(empty).not.toContain("Contatos que já fizemos");
    const full = outreachBrief({ ...base, decisionMaker: "Patricia Souza", decisionMakerRole: "diretora", diagnosis: "• Sem site próprio", sentSteps: ["WhatsApp", "e-mail"] });
    expect(full).toContain("Quem decide (fonte pública): Patricia Souza, diretora.");
    expect(full).toContain("• Sem site próprio");
    expect(full).toContain("Contatos que já fizemos: WhatsApp, e-mail.");
  });
});

describe("parseInstagram", () => {
  it("aceita @, link e nome; recusa lixo", () => {
    expect(parseInstagram("@Escola.ArcoIris")).toBe("escola.arcoiris");
    expect(parseInstagram("https://www.instagram.com/escola_arcoiris/?hl=pt")).toBe("escola_arcoiris");
    expect(parseInstagram("escola arco iris")).toBeNull();
    expect(parseInstagram(42)).toBeNull();
  });
});
