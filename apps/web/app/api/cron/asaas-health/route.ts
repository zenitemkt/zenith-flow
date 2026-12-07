import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { isAsaasConfigured, listWebhooks, resumeWebhook } from "@/lib/asaas";
import { assistantAgencyId } from "@/lib/assistant/calendar";
import { raiseSystemAlert, resolveSystemAlert } from "@/lib/system-alerts";

export const dynamic = "force-dynamic";

const ALERT_KEY = "asaas:webhook";

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const a = Buffer.from(request.headers.get("authorization") ?? "");
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Checagem diária do webhook do Asaas (vercel.json: 08:15 de Brasília). Se o Asaas pausou o webhook (falhas seguidas de
 * entrega), nenhum pagamento é registrado no Financeiro: tenta retomar (o Asaas reenvia a fila) e acende o alerta no sino.
 */
export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  const agencyId = assistantAgencyId();
  if (!agencyId || !isAsaasConfigured()) return NextResponse.json({ ok: true, skipped: true });

  try {
    const hooks = await listWebhooks();
    const ours = hooks.find((h) => h.url.endsWith("/api/assistant/asaas"));
    if (!ours) {
      await raiseSystemAlert({ agencyId, key: ALERT_KEY, category: "AUTOMATION", severity: "CRITICAL", title: "Asaas: webhook não cadastrado", detail: "Não há webhook do Zenith Flow no Asaas: pagamentos, vencimentos e estornos não chegam ao Financeiro.", href: "/financeiro/receber" });
      return NextResponse.json({ ok: false, reason: "missing" });
    }
    if (ours.interrupted || !ours.enabled) {
      const resumed = await resumeWebhook(ours.id).then(() => true).catch(() => false);
      await raiseSystemAlert({
        agencyId,
        key: ALERT_KEY,
        category: "AUTOMATION",
        severity: resumed ? "WARNING" : "CRITICAL",
        title: resumed ? "Asaas: webhook estava pausado e foi retomado" : "Asaas: webhook pausado",
        detail: resumed
          ? "O Asaas tinha pausado os avisos por falhas de entrega. Foi retomado e ele reenvia a fila; confiram em Contas a receber se os pagamentos dos últimos dias entraram."
          : "O Asaas pausou os avisos por falhas de entrega e não foi possível retomar. Pagamentos não estão chegando ao Financeiro: reativem em Integrações > Webhooks no Asaas.",
        href: "/financeiro/receber",
      });
      return NextResponse.json({ ok: resumed, reason: "interrupted", resumed });
    }
    await resolveSystemAlert(agencyId, ALERT_KEY);
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await raiseSystemAlert({ agencyId, key: ALERT_KEY, category: "AUTOMATION", severity: "WARNING", title: "Asaas: checagem do webhook falhou", detail: `Não foi possível consultar o Asaas: ${message}. Se a chave de API foi trocada, atualizem ASAAS_API_KEY na Vercel.`, href: "/financeiro/receber" }).catch(() => null);
    return NextResponse.json({ ok: false, error: message });
  }
}
