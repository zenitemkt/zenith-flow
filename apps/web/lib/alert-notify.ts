import { prisma } from "@zenite-mkt/db";

/** Padrão quando a agência ainda não configurou: só o que derruba venda, lead ou cobrança. */
export const DEFAULT_NOTIFY_TYPES = ["site-down", "meta-leads", "assistant", "assistant-whatsapp", "social-connection", "service-credit", "asaas-webhook"];

export interface NotifyAlertTypes {
  whatsapp: Set<string>;
  email: Set<string>;
}

export async function getNotifyAlertTypes(agencyId: string): Promise<NotifyAlertTypes> {
  try {
    const settings = await prisma.systemAlertSettings.findUnique({ where: { agencyId }, select: { notifyTypes: true, notifyEmailTypes: true } });
    return { whatsapp: new Set(settings ? settings.notifyTypes : DEFAULT_NOTIFY_TYPES), email: new Set(settings ? settings.notifyEmailTypes : DEFAULT_NOTIFY_TYPES) };
  } catch {
    return { whatsapp: new Set(DEFAULT_NOTIFY_TYPES), email: new Set(DEFAULT_NOTIFY_TYPES) };
  }
}

/**
 * Avisa fora do portal quando um alerta classificado como "avisar" abre: WhatsApp dos sócios
 * (mesmo canal da Milena: grupo ou privado, com modelo fora da janela de 24 h) e e-mail dos
 * administradores da agência. Nunca lança erro.
 */
export async function notifyAlertOutside(input: { agencyId: string; title: string; detail: string; href?: string | null; whatsapp: boolean; email: boolean }): Promise<void> {
  const base = (process.env.NEXT_PUBLIC_APP_URL || "https://portal.hubzenite.com.br").replace(/\/$/, "");
  const link = `${base}${input.href && input.href.startsWith("/") ? input.href : "/alertas"}`;
  const detail = input.detail.length > 600 ? `${input.detail.slice(0, 600)}…` : input.detail;
  const text = `🚨 Alerta no portal: ${input.title}\n${detail}\n${link}`;

  const tasks: Promise<unknown>[] = [];

  if (input.whatsapp) tasks.push(
    (async () => {
      const [{ mergeAssistantConfig }, { notifyPartners }] = await Promise.all([import("./assistant/config"), import("./assistant/notify")]);
      const settings = await prisma.assistantSettings.findUnique({ where: { agencyId: input.agencyId }, select: { config: true } });
      const config = mergeAssistantConfig(settings?.config);
      if (!config.notifications.groupId && !config.notifications.partnerPhones.length) return;
      await notifyPartners(config, text);
    })().catch((error) => console.error("alert_notify_whatsapp_failed", error)),
  );

  if (input.email) tasks.push(
    (async () => {
      const { isEmailConfigured, sendEmail } = await import("./email");
      if (!isEmailConfigured()) return;
      const settings = await prisma.systemAlertSettings.findUnique({ where: { agencyId: input.agencyId }, select: { alertEmails: true } });
      const custom = settings?.alertEmails ?? [];
      const admins = custom.length ? [] : await prisma.membership.findMany({
        where: { agencyId: input.agencyId, status: "ACTIVE", role: { in: ["SUPER_ADMIN", "AGENCY_ADMIN"] }, user: { isNot: null } },
        select: { user: { select: { email: true } } },
      });
      const to = custom.length ? custom : Array.from(new Set(admins.map((m) => m.user?.email).filter((e): e is string => !!e)));
      if (!to.length) return;
      const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      await sendEmail({
        to: to[0] as string,
        bcc: to.slice(1),
        subject: `Alerta no portal: ${input.title}`.slice(0, 180),
        text,
        html: `<p><strong>${esc(input.title)}</strong></p><p style="white-space:pre-line">${esc(detail)}</p><p><a href="${esc(link)}">Abrir no portal</a></p><p style="color:#667085;font-size:12px">Você recebe este aviso porque está na lista de e-mails dos alertas (Alertas → Tipos de alerta).</p>`,
      });
    })().catch((error) => console.error("alert_notify_email_failed", error)),
  );

  await Promise.all(tasks);
}
