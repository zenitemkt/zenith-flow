"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ExternalLink, MessageCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { JOB_STATUS_LABEL, brl, portfolioHref, portfolioLabel } from "@/lib/freelancers";
import { FreelancerForm, Stars, type FreelancerFields, type FreelancerOptions } from "../FreelancerForm";
import { waLink } from "../FreelancersBoard";

interface Job { id: string; title: string; clientName: string; date: string; dueDate: string; amountCents: number | null; status: string; rating: number | null; review: string }
interface Payment { id: string; amountCents: number; paidAt: string; method: string; notes: string; jobId: string | null }
interface Stats { avgRating: number | null; ratings: number; jobs: number; paidCents: number; pendingCents: number; lastJobAt: string | null }

const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const fmtDay = (d: string) => (d ? d.split("-").reverse().join("/") : "");
const STATUS_CLS: Record<string, string> = { contratado: "bg-[#EFF8FF] text-[#175CD3]", entregue: "bg-[#ECFDF3] text-[#067647]", cancelado: "bg-[#F2F4F7] text-[#475467]" };
const input = "mt-1 h-9 w-full rounded-lg border border-[#D0D5DD] px-3 text-sm font-normal";

export function FreelancerDetail({ id, fields, createdAt, options, stats, jobs, payments }: { id: string; fields: FreelancerFields; createdAt: string; options: FreelancerOptions; stats: Stats; jobs: Job[]; payments: Payment[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [job, setJob] = useState<(Omit<Job, "amountCents" | "id"> & { id?: string; amount: string }) | null>(null);
  const [payment, setPayment] = useState<{ amount: string; paidAt: string; method: string; notes: string; jobId: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(method: string, body: unknown, query = "") {
    setBusy(true); setError(null);
    const res = await fetch(`/api/freelancers/${id}/history${query}`, { method, headers: { "Content-Type": "application/json" }, body: method === "DELETE" ? undefined : JSON.stringify(body) });
    const out = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setError(out.error ?? "Não foi possível salvar."); return false; }
    router.refresh();
    return true;
  }

  async function saveJob() {
    if (!job) return;
    const ok = await send(job.id ? "PATCH" : "POST", { kind: "job", itemId: job.id, ...job });
    if (ok) setJob(null);
  }
  async function savePayment() {
    if (!payment) return;
    const ok = await send("POST", { kind: "payment", ...payment });
    if (ok) setPayment(null);
  }
  async function quickRate(j: Job, rating: number) {
    await send("PATCH", { itemId: j.id, ...j, amount: j.amountCents !== null ? j.amountCents / 100 : null, rating });
  }

  const paidFor = (jobId: string) => payments.filter((p) => p.jobId === jobId).reduce((s, p) => s + p.amountCents, 0);

  return (
    <div className="flex flex-col gap-5">
      <Link href="/pessoas/freelancers" className="inline-flex items-center gap-1 text-xs font-semibold text-[#475467] hover:underline"><ArrowLeft size={12} /> Freelancers</Link>

      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-[#EEF0F3] bg-white p-5">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-lg font-semibold text-[#101828]">{fields.favorite && <span className="text-[#F79009]">★ </span>}{fields.name}</h1>
          <p className="text-sm text-[#667085]">{fields.specialty || "Sem especialidade"}{fields.city ? ` · ${fields.city}` : ""} · {fields.active ? "Ativo" : "Banco de talentos"}</p>
          <div className="flex flex-wrap items-center gap-2 text-sm text-[#475467]">
            <Stars value={stats.avgRating} size={16} />
            {stats.avgRating ? `${stats.avgRating.toFixed(1).replace(".", ",")} de 5 (${stats.ratings} avaliação${stats.ratings === 1 ? "" : "ões"})` : "Sem nota ainda"}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#344054]">
            {fields.rate && <span><b>Valor:</b> {fields.rate}</span>}
            {fields.pixKey && <span><b>Pix:</b> {fields.pixKey}</span>}
            {fields.document && <span><b>CPF/CNPJ:</b> {fields.document}</span>}
            {fields.email && <span>{fields.email}</span>}
            {fields.source && <span><b>Origem:</b> {fields.source}</span>}
            <span>Cadastrado em {fmtDay(createdAt)}</span>
          </div>
          {fields.notes && <p className="mt-2 whitespace-pre-line text-sm text-[#475467]">{fields.notes}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {waLink(fields.phone) && <a href={waLink(fields.phone)!} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#ABEFC6] px-3 text-sm font-semibold text-[#067647]"><MessageCircle size={14} /> WhatsApp</a>}
          {fields.portfolioLinks.map((link) => <a key={link.url} href={portfolioHref(link.url)} target="_blank" rel="noopener noreferrer" title={link.url} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D0D5DD] px-3 text-sm font-semibold text-[#101828]"><ExternalLink size={14} /> {fields.portfolioLinks.length === 1 && !link.label ? "Portfólio" : portfolioLabel(link)}</a>)}
          <button type="button" onClick={() => setEditing(true)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D0D5DD] px-3 text-sm font-semibold text-[#344054]"><Pencil size={14} /> Editar</button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        {[
          ["Serviços", String(stats.jobs)],
          ["Total pago", brl(stats.paidCents)],
          ["A pagar", brl(stats.pendingCents)],
          ["Último serviço", stats.lastJobAt ? new Date(stats.lastJobAt).toLocaleDateString("pt-BR") : "-"],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-[#EEF0F3] bg-white p-4">
            <p className="text-xs text-[#667085]">{label}</p>
            <p className={`text-lg font-semibold ${label === "A pagar" && stats.pendingCents > 0 ? "text-[#B54708]" : "text-[#101828]"}`}>{value}</p>
          </div>
        ))}
      </div>

      {error && <p className="rounded-lg bg-[#FEE4E2] px-3 py-2 text-sm text-[#B42318]">{error}</p>}

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#101828]">Serviços contratados</h2>
          <button type="button" onClick={() => setJob({ title: "", clientName: "", date: today(), dueDate: "", amount: "", status: "contratado", rating: null, review: "" })} className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#FF2B00] px-3 text-xs font-semibold text-white"><Plus size={13} /> Novo serviço</button>
        </div>
        {jobs.length === 0 ? <p className="rounded-xl border border-dashed border-[#E4E7EC] bg-white p-6 text-center text-sm text-[#667085]">Nenhum serviço registrado.</p> : (
          <ul className="flex flex-col divide-y divide-[#EEF0F3] rounded-xl border border-[#E4E7EC] bg-white">
            {jobs.map((j) => (
              <li key={j.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-[#101828]">{j.title}</p>
                  <p className="text-xs text-[#667085]">{fmtDay(j.date)}{j.clientName ? ` · ${j.clientName}` : ""}{j.dueDate ? ` · entrega ${fmtDay(j.dueDate)}` : ""}{j.amountCents !== null ? ` · ${brl(j.amountCents)}` : ""}{j.amountCents ? ` · pago ${brl(paidFor(j.id))}` : ""}</p>
                  <div className="mt-1 flex items-center gap-2 text-xs text-[#475467]"><Stars value={j.rating} onChange={(n) => void quickRate(j, n)} />{!j.rating && <span>Dar nota</span>}</div>
                  {j.review && <p className="mt-1 whitespace-pre-line text-xs text-[#475467]">{j.review}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_CLS[j.status] ?? ""}`}>{JOB_STATUS_LABEL[j.status] ?? j.status}</span>
                  <button type="button" onClick={() => setJob({ ...j, amount: j.amountCents !== null ? (j.amountCents / 100).toFixed(2).replace(".", ",") : "" })} title="Editar" aria-label="Editar" className="rounded-md p-1.5 text-[#667085] hover:bg-[#F2F4F7]"><Pencil size={13} /></button>
                  <button type="button" onClick={() => window.confirm("Apagar este serviço?") && void send("DELETE", null, `?kind=job&itemId=${j.id}`)} title="Apagar" aria-label="Apagar" className="rounded-md p-1.5 text-[#667085] hover:text-[#B42318]"><Trash2 size={13} /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#101828]">Pagamentos</h2>
          <button type="button" onClick={() => setPayment({ amount: "", paidAt: today(), method: "Pix", notes: "", jobId: "" })} className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#FF2B00] px-3 text-xs font-semibold text-white"><Plus size={13} /> Registrar pagamento</button>
        </div>
        {payments.length === 0 ? <p className="rounded-xl border border-dashed border-[#E4E7EC] bg-white p-6 text-center text-sm text-[#667085]">Nenhum pagamento registrado.</p> : (
          <ul className="flex flex-col divide-y divide-[#EEF0F3] rounded-xl border border-[#E4E7EC] bg-white">
            {payments.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#101828]">{brl(p.amountCents)} <span className="font-normal text-[#667085]">· {fmtDay(p.paidAt)}{p.method ? ` · ${p.method}` : ""}</span></p>
                  <p className="text-xs text-[#667085]">{p.jobId ? jobs.find((j) => j.id === p.jobId)?.title ?? "" : "Sem serviço ligado"}{p.notes ? ` · ${p.notes}` : ""}</p>
                </div>
                <button type="button" onClick={() => window.confirm("Apagar este pagamento?") && void send("DELETE", null, `?kind=payment&itemId=${p.id}`)} title="Apagar" aria-label="Apagar" className="rounded-md p-1.5 text-[#667085] hover:text-[#B42318]"><Trash2 size={13} /></button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {job && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setJob(null)}>
          <div className="flex max-h-[90vh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-xl bg-white p-5" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-base font-semibold text-[#101828]">{job.id ? "Editar serviço" : "Novo serviço"}</h2>
            <label className="text-xs font-semibold text-[#344054]">Serviço<input value={job.title} onChange={(e) => setJob({ ...job, title: e.target.value })} placeholder="Ex.: edição de 4 Reels" className={input} /></label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-[#344054]">Cliente / projeto<input value={job.clientName} onChange={(e) => setJob({ ...job, clientName: e.target.value })} placeholder="Opcional" className={input} /></label>
              <label className="text-xs font-semibold text-[#344054]">Valor combinado<input value={job.amount} onChange={(e) => setJob({ ...job, amount: e.target.value })} placeholder="Ex.: 320,00" className={input} /></label>
              <label className="text-xs font-semibold text-[#344054]">Data da contratação<input type="date" value={job.date} onChange={(e) => setJob({ ...job, date: e.target.value })} className={input} /></label>
              <label className="text-xs font-semibold text-[#344054]">Prazo de entrega<input type="date" value={job.dueDate} onChange={(e) => setJob({ ...job, dueDate: e.target.value })} className={input} /></label>
            </div>
            <label className="text-xs font-semibold text-[#344054]">Situação
              <select value={job.status} onChange={(e) => setJob({ ...job, status: e.target.value })} className={input}>
                {Object.entries(JOB_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <div className="text-xs font-semibold text-[#344054]">Nota do serviço <div className="mt-1"><Stars value={job.rating} size={20} onChange={(n) => setJob({ ...job, rating: n })} /></div></div>
            <label className="text-xs font-semibold text-[#344054]">Avaliação (qualidade, prazo, comunicação)<textarea value={job.review} onChange={(e) => setJob({ ...job, review: e.target.value })} rows={3} className="mt-1 w-full rounded-lg border border-[#D0D5DD] p-3 text-sm font-normal" /></label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setJob(null)} className="h-9 rounded-lg border border-[#D0D5DD] px-3 text-sm font-semibold text-[#344054]">Cancelar</button>
              <button type="button" disabled={busy} onClick={() => void saveJob()} className="h-9 rounded-lg bg-[#FF2B00] px-3 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Salvando..." : "Salvar"}</button>
            </div>
          </div>
        </div>
      )}

      {payment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setPayment(null)}>
          <div className="flex w-full max-w-lg flex-col gap-3 rounded-xl bg-white p-5" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-base font-semibold text-[#101828]">Registrar pagamento</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-[#344054]">Valor pago<input value={payment.amount} onChange={(e) => setPayment({ ...payment, amount: e.target.value })} placeholder="Ex.: 320,00" className={input} /></label>
              <label className="text-xs font-semibold text-[#344054]">Data<input type="date" value={payment.paidAt} onChange={(e) => setPayment({ ...payment, paidAt: e.target.value })} className={input} /></label>
              <label className="text-xs font-semibold text-[#344054]">Forma<input value={payment.method} onChange={(e) => setPayment({ ...payment, method: e.target.value })} placeholder="Pix, transferência..." className={input} /></label>
              <label className="text-xs font-semibold text-[#344054]">Serviço
                <select value={payment.jobId} onChange={(e) => setPayment({ ...payment, jobId: e.target.value })} className={input}>
                  <option value="">Nenhum</option>
                  {jobs.filter((j) => j.status !== "cancelado").map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
                </select>
              </label>
            </div>
            <label className="text-xs font-semibold text-[#344054]">Observação<input value={payment.notes} onChange={(e) => setPayment({ ...payment, notes: e.target.value })} placeholder="Opcional" className={input} /></label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPayment(null)} className="h-9 rounded-lg border border-[#D0D5DD] px-3 text-sm font-semibold text-[#344054]">Cancelar</button>
              <button type="button" disabled={busy} onClick={() => void savePayment()} className="h-9 rounded-lg bg-[#FF2B00] px-3 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Salvando..." : "Salvar"}</button>
            </div>
          </div>
        </div>
      )}

      {editing && <FreelancerForm id={id} initial={fields} options={options} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); router.refresh(); }} />}
    </div>
  );
}
