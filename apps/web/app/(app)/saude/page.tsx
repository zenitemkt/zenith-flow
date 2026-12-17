import { redirect } from "next/navigation";
import { prisma } from "@zenite-mkt/db";
import { requireSessionAndMembership } from "@/lib/session";
import { canManageIntegrations } from "@/lib/rbac";
import { SERVICES, FEATURE_LABEL, type ServiceInfo } from "@/lib/service-usage/catalog";
import { readProviders, type Meter } from "@/lib/service-usage/providers";
import { LOW_CREDIT_USD, checkCreditAlerts, creditStatus } from "@/lib/service-usage/credit";
import { ServiceSettingForm } from "./ServiceSettingForm";
import { RefreshReadingsButton } from "./RefreshReadingsButton";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const usd = (v: number) => `US$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: v < 1 ? 4 : 2 })}`;
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const num = (v: number, unit: string) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: v < 10 ? 2 : 0 })} ${unit}`;

function monthStartBrt(): Date {
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  return new Date(`${ymd.slice(0, 7)}-01T00:00:00.000Z`);
}

/** Maior percentual de uso entre os limites do serviço (null = nenhum limite medido). */
function maxUsage(meters: Meter[], spent: number, budget: number | null): number | null {
  const ratios = meters.filter((m) => m.limit).map((m) => m.used / (m.limit as number));
  if (budget) ratios.push(spent / budget);
  return ratios.length ? Math.max(...ratios) : null;
}

function level(ratio: number | null): "ok" | "warn" | "crit" | "none" {
  if (ratio === null) return "none";
  return ratio >= 0.9 ? "crit" : ratio >= 0.75 ? "warn" : "ok";
}

const LEVEL = {
  ok: "bg-[#ECFDF3] text-[#067647] ring-[#ABEFC6]",
  warn: "bg-[#FFFAEB] text-[#B54708] ring-[#FEDF89]",
  crit: "bg-[#FEF3F2] text-[#B42318] ring-[#FECDCA]",
  none: "bg-[#F2F4F7] text-[#475467] ring-[#EAECF0]",
};

function MeterBar({ meter }: { meter: Meter }) {
  const pct = meter.limit ? Math.min(100, (meter.used / meter.limit) * 100) : null;
  const color = pct === null ? "" : pct >= 90 ? "bg-[#F04438]" : pct >= 75 ? "bg-[#F79009]" : "bg-[#12B76A]";
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between gap-2 text-xs">
        <span className="text-[#475467]">{meter.label}</span>
        <span className="font-semibold text-[#101828]">
          {meter.unit === "US$" ? usd(meter.used) : meter.unit === "R$" ? brl(meter.used) : num(meter.used, meter.unit)}
          {meter.limit ? ` de ${meter.unit === "US$" ? usd(meter.limit) : num(meter.limit, meter.unit)} (${Math.round(pct!)}%)` : ""}
        </span>
      </div>
      {pct !== null && (
        <>
          <div className="h-1.5 overflow-hidden rounded-full bg-[#F2F4F7]">
            <div className={`h-full ${color}`} style={{ width: `${Math.max(2, pct)}%` }} />
          </div>
          <span className={`text-xs ${pct >= 100 ? "font-semibold text-[#B42318]" : "text-[#667085]"}`}>
            {pct >= 100
              ? "Limite atingido"
              : `Faltam ${meter.unit === "US$" ? usd(meter.limit! - meter.used) : num(meter.limit! - meter.used, meter.unit)} (${Math.round(100 - pct)}% livre) para estourar`}
          </span>
        </>
      )}
    </div>
  );
}

export default async function SaudePage({ searchParams }: { searchParams: { atualizar?: string } }) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership) redirect("/login");
  if (!canManageIntegrations(membership.role)) redirect("/");

  const monthStart = monthStartBrt();
  void checkCreditAlerts();
  const [usage, settings, live] = await Promise.all([
    prisma.serviceUsageDaily.findMany({ where: { day: { gte: new Date(monthStart.getTime() - 62 * 86_400_000) } } }),
    prisma.serviceAccountSetting.findMany(),
    readProviders(searchParams.atualizar === "1"),
  ]);
  const settingOf = new Map(settings.map((s) => [s.service, s]));
  const monthRows = usage.filter((u) => u.day >= monthStart);

  let totalApiUsd = 0;
  let totalApiBrl = 0;
  let totalFixedBrl = 0;
  const cards = SERVICES.map((service) => {
    const reading = service.live ? live[service.live] : null;
    const rows = service.metered ? monthRows.filter((u) => u.service === service.metered) : [];
    const meteredUsd = rows.reduce((s, r) => s + r.costUsd, 0);
    const setting = settingOf.get(service.id);
    const credit = service.prepaid ? creditStatus(setting, usage, service.metered, monthStart) : { informedMonthUsd: null, balanceUsd: null };
    // Gasto: real do fornecedor > informado à mão + medido depois > só medido pelo portal.
    const spentSource: "real" | "informado" | "estimado" = reading?.ok && reading.costUsd != null ? "real" : credit.informedMonthUsd !== null ? "informado" : "estimado";
    const spentUsd = spentSource === "real" ? reading!.costUsd! : spentSource === "informado" ? credit.informedMonthUsd! : meteredUsd;
    const budget = setting?.monthlyBudgetUsd ?? null;
    const balance = credit.balanceUsd;
    const byFeature = new Map<string, { calls: number; units: number; input: number; output: number; cost: number }>();
    for (const r of rows) {
      const acc = byFeature.get(r.feature) ?? { calls: 0, units: 0, input: 0, output: 0, cost: 0 };
      acc.calls += r.calls;
      acc.units += r.units;
      acc.input += r.inputTokens;
      acc.output += r.outputTokens;
      acc.cost += r.costUsd;
      byFeature.set(r.feature, acc);
    }
    totalApiUsd += reading?.freeTier ? 0 : spentUsd;
    totalApiBrl += reading?.costBrl ?? 0;
    totalFixedBrl += setting?.monthlyCostBrl ?? 0;
    const meters = [...(reading?.meters ?? [])];
    // Resend no plano Free: cota medida pelo próprio portal (e-mails enviados).
    if (service.metered === "resend") {
      const today = new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()) + "T00:00:00.000Z");
      const sent = (from: Date) => rows.filter((r) => r.day >= from).reduce((s, r) => s + (r.units || r.calls), 0);
      meters.push({ label: "E-mails no mês", used: sent(monthStart), limit: 3000, unit: "e-mails" }, { label: "E-mails hoje", used: sent(today), limit: 100, unit: "e-mails" });
    }
    // Google Places: cota grátis mensal por tipo de consulta (nível Enterprise: 1.000 cada).
    if (service.metered === "google_places") {
      const count = (f: string) => rows.filter((r) => r.feature === f).reduce((s, r) => s + r.calls, 0);
      meters.push({ label: "Buscas de empresas no mês", used: count("busca"), limit: 1000, unit: "buscas" }, { label: "Detalhes de empresa no mês", used: count("detalhes"), limit: 1000, unit: "consultas" });
    }
    // WhatsApp: contatos iniciados pela empresa hoje (mensagens de modelo) contra o nível do número.
    if (service.metered === "whatsapp" && reading?.tierLimit) {
      const today = new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()) + "T00:00:00.000Z");
      const started = usage.filter((u) => u.service === "whatsapp" && u.feature === "modelo" && u.day >= today).reduce((s, r) => s + (r.units || r.calls), 0);
      meters.unshift({ label: "Conversas iniciadas pela empresa hoje (limite do número em 24h)", used: started, limit: reading.tierLimit, unit: "contatos" });
    }
    const ratio = maxUsage(meters, spentUsd, budget);
    const lvl = balance !== null && balance < LOW_CREDIT_USD ? "crit" : ratio === null && balance !== null ? "ok" : level(ratio);
    return { service, reading, spentUsd, spentSource, meteredUsd, setting, balance, byFeature, meters, lvl, ratio };
  });

  const groups = [...new Set(SERVICES.map((s) => s.group))];
  // Leitura mais antiga entre os fornecedores (o que o cache pode estar mostrando).
  const readTimes = Object.values(live).map((r) => r.readAt).filter(Boolean).sort();
  const lastReadAt = readTimes[0] ?? null;
  const alerts = cards.filter((c) => c.lvl === "warn" || c.lvl === "crit");

  return (
    <div className="flex flex-col gap-6 p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-[#101828]">Saúde do sistema</h1>
          <p className="text-sm text-[#475467]">Consumo, custo e limites de todos os serviços que o portal usa. Leituras dos fornecedores ficam guardadas por 30 minutos.</p>
        </div>
        <RefreshReadingsButton readAt={lastReadAt} />
      </header>

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-[#EAECF0] bg-white p-4">
          <p className="text-xs text-[#667085]">Gasto variável no mês (APIs)</p>
          <p className="text-2xl font-semibold text-[#101828]">{usd(totalApiUsd)}</p>
          {totalApiBrl > 0 && <p className="text-sm font-semibold text-[#101828]">+ {brl(totalApiBrl)} cobrados em reais</p>}
        </div>
        <div className="rounded-xl border border-[#EAECF0] bg-white p-4">
          <p className="text-xs text-[#667085]">Custos fixos informados</p>
          <p className="text-2xl font-semibold text-[#101828]">{brl(totalFixedBrl)}/mês</p>
        </div>
        <div className="rounded-xl border border-[#EAECF0] bg-white p-4">
          <p className="text-xs text-[#667085]">Serviços pedindo atenção</p>
          <p className={`text-2xl font-semibold ${alerts.length ? "text-[#B42318]" : "text-[#067647]"}`}>{alerts.length}</p>
          {alerts.length > 0 && <p className="text-xs text-[#475467]">{alerts.map((a) => a.service.name).join(", ")}</p>}
        </div>
      </section>

      {groups.map((group) => (
        <section key={group} className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-[#667085]">{group}</h2>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {cards
              .filter((c) => c.service.group === group)
              .map((c) => (
                <ServiceCard key={c.service.id} {...c} />
              ))}
          </div>
        </section>
      ))}
      <p className="text-xs text-[#667085]">
        Custos medidos pelo portal são estimativas pelo preço de lista. Quando a chave de administrador do fornecedor está configurada, o valor exibido é o gasto real da conta.
      </p>
    </div>
  );
}

function ServiceCard({
  service,
  reading,
  spentUsd,
  spentSource,
  meteredUsd,
  setting,
  balance,
  byFeature,
  meters,
  lvl,
  ratio,
}: {
  service: ServiceInfo;
  reading: Awaited<ReturnType<typeof readProviders>>[keyof Awaited<ReturnType<typeof readProviders>>] | null;
  spentUsd: number;
  spentSource: "real" | "informado" | "estimado";
  meteredUsd: number;
  setting: { planName: string | null; monthlyCostBrl: number | null; creditBalanceUsd: number | null; creditUpdatedAt: Date | null; monthlyBudgetUsd: number | null; spentInformedUsd: number | null; notes: string | null } | undefined;
  balance: number | null;
  byFeature: Map<string, { calls: number; units: number; input: number; output: number; cost: number }>;
  meters: Meter[];
  lvl: "ok" | "warn" | "crit" | "none";
  ratio: number | null;
}) {
  const paid = Boolean(service.metered || service.prepaid || service.live === "whatsapp" || service.live === "apify");
  const realCost = spentSource === "real";
  const unitLabel = service.metered === "openai" ? "min de áudio" : service.metered === "whatsapp" ? "msg" : service.metered === "resend" ? "e-mails" : service.metered === "apify" ? "buscas" : "chamadas";
  return (
    <article className="flex flex-col gap-3 rounded-xl border border-[#EAECF0] bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold text-[#101828]">{service.name}</h3>
          <p className="text-xs text-[#667085]">
            {setting?.planName || service.plan} · {service.usedFor}
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${LEVEL[lvl]}`}>
          {ratio !== null ? `${Math.round(ratio * 100)}% do limite usado` : balance !== null ? (balance < LOW_CREDIT_USD ? "Saldo baixo" : "Saldo ok") : service.quotaLabel ?? (service.noQuota ? "Grátis, sem cota" : "Sem limite medido")}
        </span>
      </div>

      {meters.map((m) => (
        <MeterBar key={m.label} meter={m} />
      ))}
      {setting?.monthlyBudgetUsd ? <MeterBar meter={{ label: "Orçamento do mês", used: spentUsd, limit: setting.monthlyBudgetUsd, unit: "US$" }} /> : null}

      {paid && (
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <span className="text-[#475467]">
            {reading?.freeTier ? (
              <>
                Gasto real: <b className="text-[#101828]">{usd(0)}</b> <span className="text-xs text-[#667085]">(plano gratuito, consumo sai do crédito grátis)</span>
              </>
            ) : reading?.costBrl != null ? (
              <>
                Gasto no mês: <b className="text-[#101828]">{brl(reading.costBrl)}</b> <span className="text-xs text-[#667085]">(real, cobrado pela Meta em reais)</span>
              </>
            ) : (
              <>
                Gasto no mês: <b className="text-[#101828]">{usd(spentUsd)}</b> <span className="text-xs text-[#667085]">{realCost ? "(real, do fornecedor)" : spentSource === "informado" ? "(informado + medido depois)" : "(estimado pelo portal)"}</span>
              </>
            )}
          </span>
          {realCost && meteredUsd > 0 && <span className="text-xs text-[#667085]">Medido pelo portal: {usd(meteredUsd)}</span>}
          {service.prepaid && (
            <span className="text-[#475467]">
              Saldo estimado:{" "}
              {balance === null ? <span className="text-xs text-[#667085]">informe o saldo atual</span> : <b className={balance < LOW_CREDIT_USD ? "text-[#B42318]" : "text-[#101828]"}>{usd(balance)}</b>}
            </span>
          )}
          {setting?.monthlyCostBrl ? <span className="text-[#475467]">Fixo: <b className="text-[#101828]">{brl(setting.monthlyCostBrl)}</b>/mês</span> : null}
        </div>
      )}
      {!paid && setting?.monthlyCostBrl ? <p className="text-sm text-[#475467]">Fixo: <b className="text-[#101828]">{brl(setting.monthlyCostBrl)}</b>/mês</p> : null}

      {byFeature.size > 0 && (
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-[#667085]">
              <th className="py-1 font-medium">Uso no mês</th>
              <th className="py-1 text-right font-medium">Quantidade</th>
              {service.metered === "anthropic" && <th className="py-1 text-right font-medium">Tokens</th>}
              <th className="py-1 text-right font-medium">Custo</th>
            </tr>
          </thead>
          <tbody>
            {[...byFeature.entries()]
              .sort((a, b) => b[1].cost - a[1].cost || b[1].calls - a[1].calls)
              .map(([feature, v]) => (
                <tr key={feature} className="border-t border-[#F2F4F7] text-[#344054]">
                  <td className="py-1">{FEATURE_LABEL[feature] ?? feature}</td>
                  <td className="py-1 text-right">
                    {service.metered === "openai" ? num(v.units / 60, unitLabel) : service.metered === "anthropic" || service.metered === "google_places" ? num(v.calls, "chamadas") : num(v.units || v.calls, unitLabel)}
                  </td>
                  {service.metered === "anthropic" && <td className="py-1 text-right">{num((v.input + v.output) / 1000, "mil")}</td>}
                  <td className="py-1 text-right">{v.cost > 0 ? usd(v.cost) : service.metered === "whatsapp" ? "ver Meta" : "grátis"}</td>
                </tr>
              ))}
          </tbody>
        </table>
      )}
      {service.metered && byFeature.size === 0 && <p className="text-xs text-[#667085]">Nenhuma chamada desde 16/12, quando a medição começou. A lista por recurso aparece na primeira chamada.</p>}

      {service.limits && <p className="text-xs text-[#667085]">Limites: {service.limits}</p>}
      {reading?.note && <p className="text-xs text-[#667085]">{reading.note}</p>}
      {reading?.error && <p className="text-xs text-[#B42318]">Leitura do fornecedor falhou: {reading.error}</p>}
      {reading?.missing?.length ? <p className="text-xs text-[#B54708]">Leitura automática desligada: falta configurar {reading.missing.join(", ")} na Vercel.</p> : null}
      {setting?.notes && <p className="text-xs text-[#475467]">Obs.: {setting.notes}</p>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <ServiceSettingForm
          service={service.id}
          prepaid={Boolean(service.prepaid)}
          initial={{
            planName: setting?.planName ?? "",
            monthlyCostBrl: setting?.monthlyCostBrl?.toString() ?? "",
            creditBalanceUsd: setting?.creditBalanceUsd?.toString() ?? "",
            monthlyBudgetUsd: setting?.monthlyBudgetUsd?.toString() ?? "",
            spentInformedUsd: setting?.spentInformedUsd?.toString() ?? "",
            notes: setting?.notes ?? "",
          }}
        />
        {service.dashboardUrl && (
          <a href={service.dashboardUrl} target="_blank" rel="noreferrer" className="text-xs font-semibold text-[#475467] underline">
            Abrir painel do fornecedor
          </a>
        )}
      </div>
    </article>
  );
}
