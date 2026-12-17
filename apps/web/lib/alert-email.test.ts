import { describe, expect, it } from "vitest";
import { renderAlertEmail } from "./alert-email";

const base = { title: "Site fora do ar", detail: "A home respondeu 503 <script>", link: "https://portal.hubzenite.com.br/alertas", when: new Date("2026-12-17T13:05:00Z") };

describe("renderAlertEmail", () => {
  it("marca crítico no assunto e escapa o detalhe", () => {
    const mail = renderAlertEmail({ ...base, severity: "CRITICAL", categoryLabel: "Site", typeLabel: "Páginas fora do ar", typeDescription: "Home e sitemap." });
    expect(mail.subject).toBe("[Crítico] Site fora do ar");
    expect(mail.html).toContain("&lt;script&gt;");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("Site · Páginas fora do ar");
    expect(mail.text).toContain("17/12/2026 às 10:05");
  });
  it("aviso comum sem prefixo e sem bloco de descrição", () => {
    const mail = renderAlertEmail({ ...base, severity: "WARNING" });
    expect(mail.subject).toBe("Site fora do ar");
    expect(mail.html).not.toContain("Sobre este alerta");
  });
});
