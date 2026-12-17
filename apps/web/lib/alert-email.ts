/**
 * E-mail de aviso da Central de alertas. Um modelo só para todos os tipos: a gravidade define a cor,
 * e o tipo (rótulo + descrição do catálogo de alertas) explica do que se trata. HTML em tabela com
 * estilo inline, que é o que Gmail e Outlook renderizam igual.
 */
export type AlertEmailSeverity = "CRITICAL" | "WARNING" | "INFO";

export interface AlertEmailInput {
  title: string;
  detail: string;
  link: string;
  severity: AlertEmailSeverity;
  categoryLabel?: string | null;
  typeLabel?: string | null;
  typeDescription?: string | null;
  when: Date;
}

const BRAND = "#F84C12";
const SEVERITY: Record<AlertEmailSeverity, { label: string; color: string; bg: string }> = {
  CRITICAL: { label: "Crítico", color: "#B42318", bg: "#FEF3F2" },
  WARNING: { label: "Atenção", color: "#B54708", bg: "#FFFAEB" },
  INFO: { label: "Informativo", color: "#175CD3", bg: "#EFF8FF" },
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function formatAlertWhen(date: Date): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(date).replace(",", " às");
}

export function renderAlertEmail(input: AlertEmailInput): { subject: string; html: string; text: string } {
  const sev = SEVERITY[input.severity] ?? SEVERITY.WARNING;
  const when = formatAlertWhen(input.when);
  const subject = `${input.severity === "CRITICAL" ? "[Crítico] " : ""}${input.title}`.slice(0, 180);
  const meta = [input.categoryLabel, input.typeLabel].filter(Boolean).join(" · ");
  const font = "font-family:Manrope,'Segoe UI',Arial,Helvetica,sans-serif";

  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#F2F4F7;${font}">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(input.detail.slice(0, 140))}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F2F4F7;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#FFFFFF;border-radius:12px;overflow:hidden;border:1px solid #E4E7EC">
<tr><td style="background:#101828;padding:18px 24px;border-bottom:3px solid ${BRAND}">
<span style="font-family:Poppins,'Segoe UI',Arial,sans-serif;font-size:16px;font-weight:700;color:#FFFFFF;letter-spacing:.2px">Zenith Flow</span>
<span style="font-size:13px;color:#98A2B3">&nbsp;·&nbsp;Central de alertas</span>
</td></tr>
<tr><td style="padding:24px 24px 8px">
<span style="display:inline-block;padding:4px 10px;border-radius:999px;background:${sev.bg};color:${sev.color};font-size:12px;font-weight:700">${sev.label}</span>
${meta ? `<span style="font-size:12px;color:#667085">&nbsp;&nbsp;${esc(meta)}</span>` : ""}
<h1 style="margin:14px 0 6px;font-family:Poppins,'Segoe UI',Arial,sans-serif;font-size:20px;line-height:1.3;color:#101828">${esc(input.title)}</h1>
<p style="margin:0;font-size:13px;color:#667085">Detectado em ${esc(when)} (horário de Brasília)</p>
</td></tr>
<tr><td style="padding:12px 24px">
<div style="border-left:3px solid ${sev.color};background:#F9FAFB;padding:12px 14px;border-radius:0 8px 8px 0;font-size:14px;line-height:1.55;color:#344054;white-space:pre-line">${esc(input.detail)}</div>
</td></tr>
${input.typeDescription ? `<tr><td style="padding:4px 24px 8px"><p style="margin:0;font-size:13px;line-height:1.5;color:#475467"><strong style="color:#101828">Sobre este alerta:</strong> ${esc(input.typeDescription)}</p></td></tr>` : ""}
<tr><td style="padding:16px 24px 24px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-radius:8px;background:${BRAND}">
<a href="${esc(input.link)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 20px;font-size:14px;font-weight:700;color:#FFFFFF;text-decoration:none">Abrir no portal</a>
</td></tr></table>
<p style="margin:12px 0 0;font-size:12px;color:#98A2B3">O alerta fecha sozinho quando o problema é resolvido. Você não recebe outro e-mail enquanto ele continuar aberto.</p>
</td></tr>
<tr><td style="padding:14px 24px;background:#F9FAFB;border-top:1px solid #EEF0F3;font-size:11px;line-height:1.5;color:#98A2B3">
Você recebe este aviso porque está na lista de e-mails dos alertas. Para mudar quem recebe ou quais tipos avisam por e-mail: Alertas → Tipos de alerta.
</td></tr>
</table>
</td></tr></table>
</body></html>`;

  const text = [
    `${sev.label}${meta ? ` · ${meta}` : ""}`,
    input.title,
    `Detectado em ${when} (horário de Brasília)`,
    "",
    input.detail,
    ...(input.typeDescription ? ["", `Sobre este alerta: ${input.typeDescription}`] : []),
    "",
    `Abrir no portal: ${input.link}`,
    "",
    "Para mudar quem recebe ou quais tipos avisam por e-mail: Alertas → Tipos de alerta.",
  ].join("\n");

  return { subject, html, text };
}
