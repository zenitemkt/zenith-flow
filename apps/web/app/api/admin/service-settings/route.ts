import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { requireSessionAndMembership } from "@/lib/session";
import { canManageIntegrations } from "@/lib/rbac";
import { SERVICES } from "@/lib/service-usage/catalog";
import { checkCreditAlerts } from "@/lib/service-usage/credit";

/** Salva o que só dá pra informar à mão: plano, custo fixo, saldo de crédito, orçamento. */
export async function POST(request: Request) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership || !canManageIntegrations(membership.role)) return NextResponse.json({ error: "Não autorizado." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const service = String(body?.service ?? "");
  if (!SERVICES.some((s) => s.id === service)) return NextResponse.json({ error: "Serviço desconhecido." }, { status: 400 });
  const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 300) : null);
  const current = await prisma.serviceAccountSetting.findUnique({ where: { service } });
  const balance = num(body?.creditBalanceUsd);
  const spent = num(body?.spentInformedUsd);
  const data = {
    planName: text(body?.planName),
    monthlyCostBrl: num(body?.monthlyCostBrl),
    creditBalanceUsd: balance,
    // A data do saldo só muda quando o valor muda (o gasto é descontado a partir dela).
    creditUpdatedAt: balance === null ? null : balance !== current?.creditBalanceUsd ? new Date() : current?.creditUpdatedAt ?? new Date(),
    monthlyBudgetUsd: num(body?.monthlyBudgetUsd),
    spentInformedUsd: spent,
    spentInformedAt: spent === null ? null : spent !== current?.spentInformedUsd ? new Date() : current?.spentInformedAt ?? new Date(),
    notes: text(body?.notes),
  };
  await prisma.serviceAccountSetting.upsert({ where: { service }, create: { service, ...data }, update: data });
  await checkCreditAlerts(true);
  return NextResponse.json({ ok: true });
}
