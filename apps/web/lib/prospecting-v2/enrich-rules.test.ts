import { describe, expect, it } from "vitest";
import { buildDiagnosis, diagnosisText, findAboutLink, findCnpj, findInstagram, htmlToText, isValidCnpj, pickPartner, titleCaseName } from "./enrich-rules";

describe("htmlToText", () => {
  it("tira script/style, troca entidades e quebra por bloco", () => {
    const html = "<head><title>x</title></head><script>var a=1</script><p>Escola &amp; Berçário</p><div>Diretora: Ana</div>";
    expect(htmlToText(html)).toBe("Escola & Berçário\nDiretora: Ana");
    expect(htmlToText("<p>abcdef</p>", 3)).toBe("abc");
  });
});

describe("CNPJ", () => {
  it("valida dígitos e acha o primeiro válido no texto", () => {
    expect(isValidCnpj("11222333000181")).toBe(true);
    expect(isValidCnpj("11222333000182")).toBe(false);
    expect(isValidCnpj("00000000000000")).toBe(false);
    expect(findCnpj("CNPJ 11.222.333/0001-82 errado; certo: 11.222.333/0001-81")).toBe("11222333000181");
    expect(findCnpj("sem cnpj aqui")).toBeNull();
  });
});

describe("links do site", () => {
  it("Instagram: perfil sim, post/reel não", () => {
    expect(findInstagram('<a href="https://instagram.com/p/abc">post</a><a href="https://www.instagram.com/Escola.Arco/">ig</a>')).toBe("escola.arco");
    expect(findInstagram("<p>nada</p>")).toBeNull();
  });

  it("página sobre no mesmo domínio, absoluta", () => {
    const html = '<a href="https://facebook.com/sobre">fb</a><a href="/quem-somos">Quem Somos</a>';
    expect(findAboutLink(html, "https://escola.com.br/")).toBe("https://escola.com.br/quem-somos");
    expect(findAboutLink('<a href="/contato">Contato</a>', "https://escola.com.br/")).toBeNull();
  });
});

describe("sócios", () => {
  it("prefere administrador e formata o nome", () => {
    expect(pickPartner([{ name: "A", role: "Sócio" }, { name: "B", role: "Sócio-Administrador" }])?.name).toBe("B");
    expect(pickPartner([])).toBeNull();
    expect(titleCaseName("PATRICIA DE SOUZA  LIMA")).toBe("Patricia de Souza Lima");
  });
});

describe("mini-diagnóstico", () => {
  it("monta itens verificáveis e o texto só com o que melhorar", () => {
    const d = buildDiagnosis({
      rating: 4.8,
      reviewCount: 120,
      website: "https://escola.com.br",
      site: { ok: true, ms: 5000, https: true, mobile: false },
      instagram: { handle: "escola", followers: 1500, daysSinceLastPost: 45 },
      instagramChecked: true,
    });
    expect(d.items.map((i) => i.status)).toEqual(["good", "warn", "bad"]);
    expect(diagnosisText(d)).toBe("• Site não adaptado ao celular, lento para abrir\n• Instagram @escola com 1.500 seguidores, sem post há 45 dias");
  });

  it("sem nota, sem site, Instagram não achado", () => {
    const d = buildDiagnosis({ rating: null, reviewCount: null, website: null, site: null, instagram: null, instagramChecked: true });
    expect(d.items.map((i) => i.text)).toEqual(["Sem nota no Google", "Sem site próprio", "Instagram não encontrado no site"]);
    expect(diagnosisText(null)).toBe("");
  });
});
