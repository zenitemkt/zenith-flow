import { describe, expect, it } from "vitest";
import { isMobileBr, phoneVariants } from "@/lib/assistant/form-outreach";
import {
  DEFAULT_EMAIL_STEPS,
  DEFAULT_WHATSAPP_OPENER,
  DEFAULT_WHATSAPP_RECEPTION,
  DEFAULT_WHATSAPP_SECOND,
  DEFAULT_WHATSAPP_THIRD,
  DEFAULT_WHATSAPP_THIRD_GENERAL,
  DEFAULT_WHATSAPP_THIRD_SOCIAL,
  emailHook,
  pickVariant,
  prospectPain,
  renderCopy,
  splitVariants,
  whatsappHook,
} from "./copy";
import { mergeProspectingConfig } from "./config";

const clinica = { name: "Clínica Sorriso", segment: "clínica odontológica", city: "Americana, SP", website: null, rating: 4.2, reviewCount: 30 };
const WHATSAPP = [DEFAULT_WHATSAPP_OPENER, DEFAULT_WHATSAPP_SECOND, DEFAULT_WHATSAPP_THIRD, DEFAULT_WHATSAPP_THIRD_SOCIAL, DEFAULT_WHATSAPP_THIRD_GENERAL, DEFAULT_WHATSAPP_RECEPTION];

describe("textos da prospecção", () => {
  it("preenche as variáveis e não sobra nenhuma", () => {
    for (const text of WHATSAPP) expect(renderCopy(text, clinica, whatsappHook(clinica), "CARLOS")).not.toMatch(/\{\w+\}/);
    for (const step of DEFAULT_EMAIL_STEPS) expect(renderCopy(step.body, clinica, emailHook(clinica))).not.toMatch(/\{\w+\}/);
    expect(renderCopy("{cidade}", clinica, "")).toBe("Americana");
  });

  it("textos padrão sem vícios de IA (travessão, 'é importante', 'não é X, é Y')", () => {
    const all = [...WHATSAPP, ...DEFAULT_EMAIL_STEPS.flatMap((s) => [s.subject, s.body]), emailHook(clinica), whatsappHook(clinica)].join("\n");
    expect(all).not.toMatch(/[—–]/);
    expect(all.toLowerCase()).not.toContain("é importante");
    expect(all.toLowerCase()).not.toMatch(/não é .{1,40}, é /);
  });

  it("saudação: 3 variações, sempre a mesma pra mesma empresa, com ou sem o nome", () => {
    const variants = splitVariants(DEFAULT_WHATSAPP_OPENER);
    expect(variants).toHaveLength(3);
    expect(variants.every((v) => v.endsWith("😊"))).toBe(true);
    expect(pickVariant(DEFAULT_WHATSAPP_OPENER, "abc")).toBe(pickVariant(DEFAULT_WHATSAPP_OPENER, "abc"));
    const seen = new Set(Array.from({ length: 30 }, (_, i) => pickVariant(DEFAULT_WHATSAPP_OPENER, `prospect-${i}`)));
    expect(seen.size).toBe(3);
    expect(renderCopy(variants[0]!, clinica, "", "CARLOS ALBERTO SILVA")).toBe("Olá, Carlos! Tudo bem por aí? 😊");
    expect(renderCopy(variants[0]!, clinica, "", null)).toBe("Olá! Tudo bem por aí? 😊");
    expect(renderCopy(variants[1]!, clinica, "", null)).toBe("Oi, tudo certo? 😊");
    // Modelo antigo sem "---" continua inteiro (inclusive com parágrafos).
    expect(pickVariant("Oi!\n\nTudo bem?", "x")).toBe("Oi!\n\nTudo bem?");
  });

  it("dor: sem site → site; site sem Instagram (marcado) → rede social; resto → geral", () => {
    expect(prospectPain({ website: null, hasInstagram: false })).toBe("site");
    expect(prospectPain({ website: "https://x.com.br", hasInstagram: false })).toBe("social");
    expect(prospectPain({ website: "https://x.com.br", hasInstagram: true })).toBe("general");
    expect(prospectPain({ website: "https://x.com.br", hasInstagram: null })).toBe("general");
    expect(whatsappHook(clinica)).toBe("pesquisei aqui a Clínica Sorriso e não encontrei um site de vocês na internet.");
    expect(whatsappHook({ ...clinica, website: "https://x.com.br", hasInstagram: false })).toContain("não encontrei o Instagram");
  });

  it("mensagens 3: dor, prova de vários segmentos e pergunta de sim fácil, sem falar de nicho no portfólio", () => {
    const site = renderCopy(DEFAULT_WHATSAPP_THIRD, clinica, whatsappHook(clinica), "CARLOS SILVA");
    expect(site.startsWith("Pesquisei a Clínica Sorriso no Google e não encontrei um site de vocês.")).toBe(true);
    expect(site).toContain("procura clínica odontológica em Americana");
    expect(site).toContain("vários segmentos");
    expect(site.endsWith("Carlos, posso te mostrar alguns sites que a gente fez?")).toBe(true);
    expect(renderCopy(DEFAULT_WHATSAPP_THIRD_SOCIAL, clinica, "", null).endsWith("Posso te mostrar alguns trabalhos que a gente fez?")).toBe(true);
    // Geral cobre "Instagram não verificado": não pode afirmar que a empresa tem Instagram.
    expect(DEFAULT_WHATSAPP_THIRD_GENERAL).not.toMatch(/tem (site e )?instagram/i);
    expect(renderCopy(DEFAULT_WHATSAPP_RECEPTION, clinica, "", null)).toContain("consegue me passar o contato");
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
    expect(mergeProspectingConfig({ email: { fromEmail: '"Milena da Zenite Hub" <contato@prospeccao.hubzenite.com.br>' } }).email.fromEmail).toBe('"Milena da Zenite Hub" <contato@prospeccao.hubzenite.com.br>');
    expect(mergeProspectingConfig({ email: { fromEmail: "Milena <contato@x.com.br>" } }).email.fromEmail).toBe('"Milena" <contato@x.com.br>');
    expect(mergeProspectingConfig({ email: { fromEmail: "Milena <invalido>" } }).email.fromEmail).toBe("");
    expect(config.routineSize).toBe(100);
    expect(config.dailyLimits.whatsapp).toBe(60);
    expect(mergeProspectingConfig({}).routineSize).toBe(30);
  });
});
