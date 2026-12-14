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

/** Listas padrão do cadastro; o que for digitado em "Outro" e salvo passa a aparecer junto (vem do banco). */
export const DEFAULT_CITIES = [
  "Americana/SP", "Santa Bárbara d'Oeste/SP", "Nova Odessa/SP", "Sumaré/SP", "Hortolândia/SP", "Campinas/SP", "Limeira/SP", "Piracicaba/SP",
  "Paulínia/SP", "Cosmópolis/SP", "Artur Nogueira/SP", "Monte Mor/SP", "Capivari/SP", "Valinhos/SP", "Vinhedo/SP", "Indaiatuba/SP", "Jaguariúna/SP", "Rio Claro/SP",
];
export const DEFAULT_SPECIALTIES = [
  "Editor de vídeo", "Videomaker / captação", "Fotógrafo", "Designer gráfico", "Motion designer", "Social media", "Copywriter", "Roteirista",
  "Gestor de tráfego", "Desenvolvedor web", "Web designer / UX", "Ilustrador", "Locutor / narração", "Produtor de áudio", "Piloto de drone",
  "Criador UGC / influenciador", "Modelo / ator para vídeos", "Assessor de imprensa",
];

export function mergeOptions(defaults: string[], saved: (string | null)[]): string[] {
  const seen = new Set(defaults.map((d) => d.toLowerCase()));
  const extra = saved.filter((s): s is string => Boolean(s?.trim())).map((s) => s.trim()).filter((s) => !seen.has(s.toLowerCase()) && (seen.add(s.toLowerCase()), true));
  return [...defaults, ...extra.sort((a, b) => a.localeCompare(b, "pt-BR"))];
}

export interface PortfolioLink { label: string; url: string }

/** Normaliza a lista de links de portfólio (JSON do banco ou do formulário). Descarta vazios e repetidos. */
export function parsePortfolioLinks(value: unknown): PortfolioLink[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: PortfolioLink[] = [];
  for (const item of value) {
    const url = typeof item?.url === "string" ? item.url.trim().slice(0, 300) : "";
    if (!url || seen.has(url.toLowerCase())) continue;
    seen.add(url.toLowerCase());
    const label = typeof item?.label === "string" ? item.label.trim().slice(0, 80) : "";
    out.push({ label, url });
    if (out.length >= 10) break;
  }
  return out;
}

export const portfolioHref = (url: string) => (/^https?:\/\//i.test(url) ? url : `https://${url}`);

/** Nome mostrado no botão: o rótulo, ou o domínio do link. */
export function portfolioLabel(link: PortfolioLink): string {
  if (link.label) return link.label;
  try { return new URL(portfolioHref(link.url)).hostname.replace(/^www\./, ""); } catch { return "Portfólio"; }
}
