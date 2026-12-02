import { describe, expect, it } from "vitest";
import { isMobileBr, phoneVariants } from "@/lib/assistant/form-outreach";
import { DEFAULT_EMAIL_STEPS, DEFAULT_WHATSAPP_OPENER, DEFAULT_WHATSAPP_SECOND, DEFAULT_WHATSAPP_THIRD, emailHook, renderCopy, whatsappHook } from "./copy";
import { mergeProspectingConfig } from "./config";

const clinica = { name: "Clínica Sorriso", segment: "clínica odontológica", city: "Americana, SP", website: null, rating: 4.2, reviewCount: 30 };

describe("textos da prospecção", () => {
  it("preenche as variáveis e não sobra nenhuma", () => {
    for (const text of [DEFAULT_WHATSAPP_SECOND, DEFAULT_WHATSAPP_THIRD]) expect(renderCopy(text, clinica, whatsappHook(clinica))).not.toMatch(/\{\w+\}/);
    for (const step of DEFAULT_EMAIL_STEPS) expect(renderCopy(step.body, clinica, emailHook(clinica))).not.toMatch(/\{\w+\}/);
    expect(renderCopy("{cidade}", clinica, "")).toBe("Americana");
  });

  it("textos padrão sem vícios de IA (travessão, 'é importante', 'não é X, é Y')", () => {
    const all = [DEFAULT_WHATSAPP_OPENER, DEFAULT_WHATSAPP_SECOND, DEFAULT_WHATSAPP_THIRD, ...DEFAULT_EMAIL_STEPS.flatMap((s) => [s.subject, s.body]), emailHook(clinica), whatsappHook(clinica)].join("\n");
    expect(all).not.toMatch(/[—–]/);
    expect(all.toLowerCase()).not.toContain("é importante");
    expect(all.toLowerCase()).not.toMatch(/não é .{1,40}, é /);
  });

  it("primeira mensagem é só a saudação, com ou sem o nome do proprietário", () => {
    expect(renderCopy(DEFAULT_WHATSAPP_OPENER, clinica, "", "CARLOS ALBERTO SILVA")).toBe("Olá, Carlos! Tudo bem por aí? 😊");
    expect(renderCopy(DEFAULT_WHATSAPP_OPENER, clinica, "", null)).toBe("Olá! Tudo bem por aí? 😊");
  });

  it("gancho muda conforme a empresa tem site, sem inventar ranqueamento", () => {
    expect(whatsappHook(clinica)).toBe("pesquisei aqui a Clínica Sorriso e não encontrei um site de vocês na internet.");
    expect(whatsappHook({ ...clinica, website: "https://x.com.br" })).toContain("já tem site");
  });

  it("mensagem 3: gancho com maiúscula e pergunta final com o nome; sem nome, a pergunta começa com maiúscula", () => {
    const comNome = renderCopy(DEFAULT_WHATSAPP_THIRD, clinica, whatsappHook(clinica), "CARLOS SILVA");
    expect(comNome.startsWith("Pesquisei aqui a Clínica Sorriso e não encontrei um site")).toBe(true);
    expect(comNome).toContain("pesquisar clínica odontológica em Americana");
    expect(comNome.endsWith("Carlos, você já ouviu falar sobre isso? Posso te explicar melhor como funciona e como a gente trabalha?")).toBe(true);
    expect(comNome).not.toMatch(/\{\w+\}/);
    const semNome = renderCopy(DEFAULT_WHATSAPP_THIRD, clinica, whatsappHook(clinica), null);
    expect(semNome).toContain("\n\nVocê já ouviu falar sobre isso?");
    expect(renderCopy("Olá, {nome}, tudo bem?", clinica, "", null)).toBe("Olá, tudo bem?");
  });
});

describe("telefone de prospect", () => {
  it("acha o mesmo celular com e sem o 9 extra", () => {
    expect(phoneVariants("5519998765432")).toEqual(["5519998765432", "551998765432"]);
    expect(phoneVariants("551998765432")).toEqual(["551998765432", "5519998765432"]);
    expect(phoneVariants("551934612000")).toEqual(["551934612000"]);
  });

  it("só celular pode receber WhatsApp", () => {
    expect(isMobileBr("5519998765432")).toBe(true);
    expect(isMobileBr("551934612000")).toBe(false);
  });
});

describe("configuração", () => {
  it("valida e-mails, limites e tamanho da rotina", () => {
    const config = mergeProspectingConfig({ email: { enabled: true, autoSend: true, fromEmail: "invalido", replyTo: "eu@zenite.com" }, routineSize: 500, dailyLimits: { whatsapp: 60 } });
    expect(config.email).toEqual({ fromEmail: "", replyTo: "eu@zenite.com", forwardTo: "" });
    expect(config.routineSize).toBe(100);
    expect(config.dailyLimits.whatsapp).toBe(60);
    expect(mergeProspectingConfig({}).routineSize).toBe(30);
  });
});
