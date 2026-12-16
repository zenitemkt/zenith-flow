import { prisma } from "@zenite-mkt/db";

export type MeteredService = "anthropic" | "openai" | "whatsapp" | "resend" | "apify" | "google_places";

export interface UsageRecord {
  service: MeteredService;
  feature: string;
  calls?: number;
  inputTokens?: number;
  outputTokens?: number;
  units?: number;
  costUsd?: number;
}

/** Dia corrente no fuso de Brasília, como data UTC à meia-noite (coluna DATE). */
function todayBrt(): Date {
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  return new Date(`${ymd}T00:00:00.000Z`);
}

/** Soma o consumo no balde do dia. Nunca lança: medir não pode derrubar a chamada real. */
export async function recordUsage(record: UsageRecord): Promise<void> {
  try {
    const day = todayBrt();
    const inc = {
      calls: record.calls ?? 1,
      inputTokens: Math.round(record.inputTokens ?? 0),
      outputTokens: Math.round(record.outputTokens ?? 0),
      units: record.units ?? 0,
      costUsd: record.costUsd ?? 0,
    };
    await prisma.serviceUsageDaily.upsert({
      where: { service_feature_day: { service: record.service, feature: record.feature, day } },
      create: { service: record.service, feature: record.feature, day, ...inc },
      update: {
        calls: { increment: inc.calls },
        inputTokens: { increment: inc.inputTokens },
        outputTokens: { increment: inc.outputTokens },
        units: { increment: inc.units },
        costUsd: { increment: inc.costUsd },
      },
    });
  } catch (error) {
    console.error("service_usage_record_failed", record.service, record.feature, error);
  }
}
