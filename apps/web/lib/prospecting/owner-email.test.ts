import { describe, expect, it } from "vitest";
import { fillName, firstName, renderCopy } from "./copy";
import { emailHtmlToText, renderEmailHtml, sanitizeEmailHtml, wrapProspectEmail } from "./email-html";
import { formatCnpj, normalizeBrPhone, parseOwnerInput } from "./owner";
import { DEFAULT_TEMPLATE_ID, defaultTemplate, parseTemplateInput, pickTemplate } from "./templates";

const escola = { name: "Escola <Arco-íris>", segment: "escola infantil", city: "Americana, SP", website: null, rating: 4.8, reviewCount: 40 };

describe("variável {nome}", () => {
  it("usa só o primeiro nome, com inicial maiúscula", () => {
    expect(firstName("CARLOS EDUARDO DA SILVA")).toBe("Carlos");
    expect(renderCopy("Olá, {nome}, tudo bem?", escola, "", "MARIA SOUZA")).toBe("Olá, Maria, tudo bem?");
  });

  it("sem nome, some junto com a vírgula", () => {
    expect(fillName("Olá, {nome}, tudo bem?", "")).toBe("Olá, tudo bem?");
    expect(fillName("Oi {nome}!", "")).toBe("Oi!");
    expect(fillName("{nome}, tudo bem?", "")).toBe("tudo bem?");
    expect(fillName("<p>Olá, {nome}, tudo bem?</p>", "")).toBe("<p>Olá, tudo bem?</p>");
  });
});

describe("HTML do e-mail", () => {
  it("mantém formatação simples e tira script, estilos, eventos e links perigosos", () => {
    const dirty =
      '<p style="color:red" onclick="x()">Oi <b>forte</b> <i>it</i> <u>sub</u></p><script>alert(1)</script><a href="javascript:alert(1)">x</a><a href="https://zenite.com" onmouseover="y()">site</a><img src="x" onerror="z()"><img src="https://cdn.com/a.png"><span>ok</span><!-- c -->';
    const clean = sanitizeEmailHtml(dirty);
    expect(clean).not.toMatch(/script|onclick|onerror|onmouseover|javascript|color:red/i);
    expect(clean).toContain("<p>Oi <b>forte</b> <i>it</i> <u>sub</u></p>");
    expect(clean).toContain('<a href="https://zenite.com" target="_blank" rel="noopener noreferrer">site</a>');
    expect(clean).toContain('<img src="https://cdn.com/a.png"');
    expect(clean).not.toContain('src="x"');
    expect(clean).toContain("ok");
  });

  it("aceita a imagem subida pelo editor (caminho do sistema) e torna absoluta no envio", () => {
    const clean = sanitizeEmailHtml('<p>Veja</p><img src="/api/public/prospect-media?k=abc/prospecting/x.png">');
    expect(clean).toContain('src="/api/public/prospect-media?k=abc/prospecting/x.png"');
    expect(wrapProspectEmail(clean, "https://app/sair", "https://app.zenite.com")).toContain('src="https://app.zenite.com/api/public/prospect-media');
  });

  it("guarda a largura escolhida da imagem, dentro do limite", () => {
    const ok = sanitizeEmailHtml('<img src="https://cdn.com/a.png" width="320" style="width: 320px; height: auto;">');
    expect(ok).toContain('width="320" style="width:320px;max-width:100%;height:auto"');
    expect(sanitizeEmailHtml('<img src="https://cdn.com/a.png" width="99999">')).not.toContain("width=");
    expect(sanitizeEmailHtml('<img src="https://cdn.com/a.png" width="50%">')).not.toContain("width=");
  });

  it("escapa os dados da empresa ao trocar as variáveis", () => {
    const html = renderEmailHtml("<p>Olá, {nome}! Vi a {empresa}.</p>", escola, "", "JOÃO");
    expect(html).toBe("<p>Olá, João! Vi a Escola &lt;Arco-íris&gt;.</p>");
  });

  it("gera a versão em texto", () => {
    expect(emailHtmlToText('<p>Oi <b>João</b></p><p>Veja <a href="https://z.com">o site</a></p><ul><li>um</li></ul>')).toBe("Oi João\n\nVeja o site (https://z.com)\n\n- um");
  });
});

describe("dados do proprietário", () => {
  it("normaliza telefone e CNPJ", () => {
    expect(normalizeBrPhone("(19) 99876-5432")).toBe("5519998765432");
    expect(normalizeBrPhone("+55 19 3461-2000")).toBe("551934612000");
    expect(normalizeBrPhone("123")).toBeNull();
    expect(formatCnpj("12345678000190")).toBe("12.345.678/0001-90");
  });

  it("recusa dado inválido e aceita campos vazios", () => {
    expect(parseOwnerInput({ cnpj: "123" })).toEqual({ error: expect.stringContaining("CNPJ") });
    expect(parseOwnerInput({ ownerEmail: "sem-arroba" })).toEqual({ error: expect.stringContaining("E-mail") });
    expect(parseOwnerInput({ ownerName: " Ana ", ownerEmail: "ANA@Escola.com" })).toEqual({ data: { cnpj: null, ownerName: "Ana", ownerPhone: null, ownerEmail: "ana@escola.com" } });
  });
});

describe("modelos salvos", () => {
  it("valida o modelo de e-mail, higieniza o HTML e só aceita anexos da agência", () => {
    const parsed = parseTemplateInput(
      "email",
      {
        name: "Escolinhas",
        subject: "Oi",
        body: "<p>Olá<script>x</script></p>",
        attachments: [
          { key: "ag1/prospecting/aaa-f.pdf", fileName: "f.pdf", contentType: "application/pdf", sizeBytes: 10 },
          { key: "outra/prospecting/bbb-g.pdf", fileName: "g.pdf", sizeBytes: 10 },
        ],
      },
      "ag1",
    );
    expect("data" in parsed && parsed.data.body).toBe("<p>Olá</p>");
    expect("data" in parsed && parsed.data.attachments.map((a) => a.fileName)).toEqual(["f.pdf"]);
    expect(parseTemplateInput("email", { name: "x", subject: "", body: "<p>a</p>" }, "ag1")).toEqual({ error: expect.any(String) });
    expect(parseTemplateInput("whatsapp", { name: "", body: "oi" }, "ag1")).toEqual({ error: expect.any(String) });
  });

  it("escolhe o modelo do nicho, senão o primeiro salvo, senão o padrão", () => {
    const padrao = defaultTemplate("whatsapp");
    const a = { ...padrao, id: "a", name: "A", segment: "academia" };
    const b = { ...padrao, id: "b", name: "B", segment: "escola infantil" };
    expect(pickTemplate([a, b, padrao], "escola infantil")?.id).toBe("b");
    expect(pickTemplate([a, b, padrao], "pet shop")?.id).toBe("a");
    expect(pickTemplate([padrao], null)?.id).toBe(DEFAULT_TEMPLATE_ID);
  });
});
