export const JOB_STATUS_LABEL: Record<string, string> = { contratado: "Em andamento", entregue: "Entregue", cancelado: "Cancelado" };
export const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Resumo do freelancer: nota média, serviços, total pago e o que falta pagar. */
export function freelancerStats(jobs: { status: string; rating: number | null; amountCents: number | null; date: Date }[], payments: { amountCents: number }[]) {
  const rated = jobs.filter((j) => j.rating);
  const valid = jobs.filter((j) => j.status !== "cancelado");
  const owed = valid.reduce((s, j) => s + (j.amountCents ?? 0), 0);
  const paid = payments.reduce((s, p) => s + p.amountCents, 0);
  return {
    avgRating: rated.length ? rated.reduce((s, j) => s + (j.rating ?? 0), 0) / rated.length : null,
    ratings: rated.length,
    jobs: valid.length,
    paidCents: paid,
    pendingCents: Math.max(0, owed - paid),
    lastJobAt: jobs.length ? new Date(Math.max(...jobs.map((j) => j.date.getTime()))).toISOString() : null,
  };
}
