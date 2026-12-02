import { prisma } from "@zenite-mkt/db";
import type { ProspectingConfig } from "./config";
import { textToEmailHtml } from "./email-html";
import { DEFAULT_TEMPLATE_ID, defaultTemplate, toTemplateData, type ProspectTemplateData, type TemplateChannel } from "./templates";

/** Server-only: leitura dos modelos salvos da prospecção. */

const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * Modelo "Padrão". No e-mail, aproveita os textos que a agência já tinha editado na antiga aba
 * Contato (`config.email.steps`, que continua no JSON salvo), pra ninguém perder o que escreveu.
 */
export function defaultTemplateFor(channel: TemplateChannel, config: ProspectingConfig, rawConfig: unknown): ProspectTemplateData {
  // WhatsApp: sempre os textos padrão do código (saudação curta + mensagem 2), não o texto antigo da aba Contato.
  const base = defaultTemplate(channel);
  if (channel !== "email") return base;
  const steps = Array.isArray(obj(obj(rawConfig).email).steps) ? (obj(obj(rawConfig).email).steps as unknown[]) : [];
  const [first, reminder] = [obj(steps[0]), obj(steps[1])];
  return {
    ...base,
    subject: text(first.subject) ?? base.subject,
    body: text(first.body) ? textToEmailHtml(text(first.body)!) : base.body,
    followUpSubject: text(reminder.subject) ?? base.followUpSubject,
    followUpBody: text(reminder.body) ? textToEmailHtml(text(reminder.body)!) : base.followUpBody,
  };
}

/** Modelos salvos (por nome) e, por último, o "Padrão". */
export async function listTemplates(agencyId: string, channel: TemplateChannel, config: ProspectingConfig, rawConfig: unknown): Promise<ProspectTemplateData[]> {
  const rows = await prisma.prospectTemplate.findMany({ where: { agencyId, channel }, orderBy: { name: "asc" } });
  return [...rows.map(toTemplateData), defaultTemplateFor(channel, config, rawConfig)];
}

/** Modelo pelo id; id vazio, "default" ou apagado → "Padrão". */
export async function resolveTemplate(agencyId: string, channel: TemplateChannel, id: string | null | undefined, config: ProspectingConfig, rawConfig: unknown): Promise<ProspectTemplateData> {
  if (id && id !== DEFAULT_TEMPLATE_ID) {
    const row = await prisma.prospectTemplate.findFirst({ where: { id, agencyId, channel } });
    if (row) return toTemplateData(row);
  }
  return defaultTemplateFor(channel, config, rawConfig);
}
