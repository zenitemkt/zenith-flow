import { getCache } from "@vercel/functions";
import { prisma } from "@zenite-mkt/db";
import { raiseSystemAlert, resolveSystemAlert } from "@/lib/system-alerts";
import { SERVICES } from "./catalog";

/** Abaixo disso (US$) o saldo pré-pago vira alerta (pedido do Gabriel, 2026-12-17). */
export const LOW_CREDIT_USD = 1;

function dayBrt(date: Date): Date {
  return new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(date)}T00:00:00.000Z`);
}

export interface CreditStatus {
  /** Gasto do mês: informado à mão + medido depois (null = nada informado). */
  informedMonthUsd: number | null;
  balanceUsd: number | null;
}

/**
 * Saldo e gasto a partir do que foi informado à mão, somando o consumo medido
 * pelo portal desde o dia da informação (o próprio dia entra: pode contar
 * a mais, nunca a menos, o que é o lado seguro para alerta de saldo).
 */
export function creditStatus(
  setting: { creditBalanceUsd: number | null; creditUpdatedAt: Date | null; spentInformedUsd: number | null; spentInformedAt: Date | null } | undefined,
  usage: Array<{ service: string; day: Date; costUsd: number }>,
  meteredService: string | undefined,
  monthStart: Date,
): CreditStatus {
  const spentSince = (from: Date) => usage.filter((u) => u.service === meteredService && u.day >= dayBrt(from)).reduce((s, r) => s + r.costUsd, 0);
  const balanceUsd = setting?.creditBalanceUsd != null && setting.creditUpdatedAt ? setting.creditBalanceUsd - spentSince(setting.creditUpdatedAt) : null;
  const informedMonthUsd =
    setting?.spentInformedUsd != null && setting.spentInformedAt && setting.spentInformedAt >= monthStart ? setting.spentInformedUsd + spentSince(setting.spentInformedAt) : null;
  return { informedMonthUsd, balanceUsd };
}

/** Abre/fecha o alerta de saldo baixo dos serviços pré-pagos. No máximo uma vez por hora (fora do salvar). */
export async function checkCreditAlerts(force = false): Promise<void> {
  try {
    const cache = getCache({ namespace: "zenite" });
    if (!force && (await cache.get("service-health:credit-check").catch(() => null))) return;
    await cache.set("service-health:credit-check", Date.now(), { ttl: 3600, name: "service-health-credit-check" }).catch(() => undefined);
    const agencyId = process.env.ASSISTANT_AGENCY_ID ?? process.env.SITE_LEADS_AGENCY_ID ?? (await prisma.agency.findFirst({ select: { id: true }, orderBy: { createdAt: "asc" } }))?.id;
    if (!agencyId) return;
    const prepaid = SERVICES.filter((s) => s.prepaid);
    const [settings, usage] = await Promise.all([
      prisma.serviceAccountSetting.findMany({ where: { service: { in: prepaid.map((s) => s.id) } } }),
      prisma.serviceUsageDaily.findMany({ where: { service: { in: prepaid.map((s) => s.metered!).filter(Boolean) }, day: { gte: new Date(Date.now() - 120 * 86_400_000) } }, select: { service: true, day: true, costUsd: true } }),
    ]);
    for (const service of prepaid) {
      const setting = settings.find((s) => s.service === service.id);
      const { balanceUsd } = creditStatus(setting, usage, service.metered, new Date(0));
      const key = `service-credit:${service.id}`;
      if (balanceUsd !== null && balanceUsd < LOW_CREDIT_USD) {
        await raiseSystemAlert({
          agencyId,
          key,
          category: "INTEGRATION",
          severity: "CRITICAL",
          title: `Saldo baixo: ${service.name}`,
          detail: `Saldo estimado de US$ ${balanceUsd.toFixed(2)}, abaixo de US$ ${LOW_CREDIT_USD}. Recarregue no painel do fornecedor e atualize o saldo em Saúde do sistema, senão ${service.usedFor.toLowerCase()} param.`,
          href: "/saude",
        });
      } else {
        await resolveSystemAlert(agencyId, key);
      }
    }
  } catch (error) {
    console.error("service_credit_check_failed", error);
  }
}
