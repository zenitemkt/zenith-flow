"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, MessageCircle, Plus, Trash2 } from "lucide-react";
import { brl, portfolioHref, portfolioLabel } from "@/lib/freelancers";
import { EMPTY_FREELANCER, FreelancerForm, Stars, type FreelancerFields, type FreelancerOptions } from "./FreelancerForm";

export interface FreelancerRow extends FreelancerFields {
  id: string;
  stats: { avgRating: number | null; ratings: number; jobs: number; paidCents: number; pendingCents: number; lastJobAt: string | null };
}

type Filter = "todos" | "ativos" | "banco" | "destaques";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "todos", label: "Todos" },
  { id: "ativos", label: "Ativos" },
  { id: "banco", label: "Banco de talentos" },
  { id: "destaques", label: "Destaques" },
];

export const waLink = (phone: string) => {
  const d = phone.replace(/\D/g, "");
  return d ? `https://wa.me/${d.length <= 11 ? `55${d}` : d}` : null;
};

export function FreelancersBoard({ freelancers, canDelete, options }: { freelancers: FreelancerRow[]; canDelete: boolean; options: FreelancerOptions }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState<Filter>("todos");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"nota" | "nome" | "recentes">("nota");

  const shown = freelancers
    .filter((f) => (filter === "ativos" ? f.active : filter === "banco" ? !f.active : filter === "destaques" ? f.favorite : true))
    .filter((f) => `${f.name} ${f.specialty} ${f.city}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => {
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
      if (sort === "nome") return a.name.localeCompare(b.name);
      if (sort === "recentes") return (b.stats.lastJobAt ?? "").localeCompare(a.stats.lastJobAt ?? "");
      return (b.stats.avgRating ?? -1) - (a.stats.avgRating ?? -1) || a.name.localeCompare(b.name);
    });

  async function quick(id: string, patch: { active?: boolean; favorite?: boolean }) {
    await fetch(`/api/freelancers/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quick: patch }) });
    router.refresh();
  }

  async function remove(f: FreelancerRow) {
    if (!window.confirm(`Excluir o cadastro de ${f.name}? O histórico de serviços e pagamentos também some.`)) return;
    await fetch(`/api/freelancers/${f.id}`, { method: "DELETE" });
    router.refresh();
  }

  const pendingTotal = freelancers.reduce((s, f) => s + f.stats.pendingCents, 0);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#101828]">Freelancers</h1>
          <p className="text-sm text-[#667085]">
            {freelancers.filter((f) => f.active).length} ativo(s) · {freelancers.filter((f) => !f.active).length} no banco de talentos
            {pendingTotal > 0 && <> · <span className="font-semibold text-[#B54708]">{brl(pendingTotal)} a pagar</span></>}
          </p>
        </div>
        <button type="button" onClick={() => setCreating(true)} className="flex h-9 items-center gap-1.5 rounded-lg bg-[#FF2B00] px-3 text-sm font-semibold text-white">
          <Plus size={15} aria-hidden /> Novo freelancer
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-[#D0D5DD] p-0.5">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" onClick={() => setFilter(f.id)} className={`h-8 rounded-md px-3 text-sm font-semibold ${filter === f.id ? "bg-[#101828] text-white" : "text-[#475467]"}`}>{f.label}</button>
          ))}
        </div>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar nome, especialidade ou cidade" className="h-9 min-w-[220px] flex-1 rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm" />
        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="h-9 rounded-lg border border-[#D0D5DD] bg-white px-2 text-sm">
          <option value="nota">Melhor nota</option>
          <option value="recentes">Serviço mais recente</option>
          <option value="nome">Nome</option>
        </select>
      </div>

      {shown.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#E4E7EC] bg-white p-10 text-center">
          <p className="text-sm text-[#667085]">{freelancers.length ? "Nenhum freelancer neste filtro." : "Nenhum freelancer cadastrado ainda."}</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((f) => (
            <div key={f.id} className={`flex flex-col gap-2 rounded-xl border bg-white p-4 ${f.favorite ? "border-[#FEC84B]" : "border-[#EEF0F3]"}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link href={`/pessoas/freelancers/${f.id}`} className="block truncate text-sm font-semibold text-[#101828] hover:text-[#FF2B00]">{f.name}</Link>
                  <p className="text-xs text-[#667085]">{f.specialty || "Sem especialidade"}{f.city ? ` · ${f.city}` : ""}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button type="button" onClick={() => void quick(f.id, { favorite: !f.favorite })} title={f.favorite ? "Tirar dos destaques" : "Marcar como destaque"} className="px-1 text-lg leading-none" style={{ color: f.favorite ? "#F79009" : "#D0D5DD" }}>★</button>
                  {canDelete && <button type="button" onClick={() => void remove(f)} title="Excluir" aria-label="Excluir" className="rounded-md p-1.5 text-[#667085] hover:text-[#B42318]"><Trash2 size={14} /></button>}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#475467]">
                <Stars value={f.stats.avgRating} />
                <span>{f.stats.avgRating ? `${f.stats.avgRating.toFixed(1).replace(".", ",")} (${f.stats.ratings})` : "Sem nota"}</span>
                <span>· {f.stats.jobs} serviço{f.stats.jobs === 1 ? "" : "s"}</span>
              </div>
              <div className="flex flex-wrap gap-x-3 text-xs text-[#344054]">
                {f.stats.paidCents > 0 && <span>Pago: {brl(f.stats.paidCents)}</span>}
                {f.stats.pendingCents > 0 && <span className="font-semibold text-[#B54708]">A pagar: {brl(f.stats.pendingCents)}</span>}
                {f.rate && <span>Valor: {f.rate}</span>}
              </div>
              {f.notes && <p className="line-clamp-2 text-xs text-[#667085]">{f.notes}</p>}
              <div className="mt-auto flex flex-wrap items-center gap-3 pt-1">
                <select value={f.active ? "ativo" : "inativo"} onChange={(e) => void quick(f.id, { active: e.target.value === "ativo" })} className={`h-7 rounded-md border px-1.5 text-xs font-semibold ${f.active ? "border-[#ABEFC6] bg-[#ECFDF3] text-[#067647]" : "border-[#D0D5DD] bg-[#F9FAFB] text-[#475467]"}`}>
                  <option value="ativo">Ativo</option>
                  <option value="inativo">Banco de talentos</option>
                </select>
                {waLink(f.phone) && <a href={waLink(f.phone)!} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-[#067647] hover:underline"><MessageCircle size={12} /> WhatsApp</a>}
                {f.portfolioLinks.map((link) => <a key={link.url} href={portfolioHref(link.url)} target="_blank" rel="noopener noreferrer" title={link.url} className="inline-flex items-center gap-1 text-xs font-semibold text-[#101828] hover:underline"><ExternalLink size={12} /> {f.portfolioLinks.length === 1 && !link.label ? "Portfólio" : portfolioLabel(link)}</a>)}
                <Link href={`/pessoas/freelancers/${f.id}`} className="ml-auto text-xs font-semibold text-[#FF2B00] hover:underline">Ver histórico</Link>
              </div>
            </div>
          ))}
        </div>
      )}

      {creating && <FreelancerForm initial={EMPTY_FREELANCER} options={options} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); router.refresh(); }} />}
    </div>
  );
}
