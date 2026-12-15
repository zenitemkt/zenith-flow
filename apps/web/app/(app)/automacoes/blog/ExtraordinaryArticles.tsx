"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@zenite-mkt/ui";
import { BLOG_AUTHORS } from "@/lib/blog-validation";

export interface ArticleRequestSummary {
  id: string;
  author: string;
  brief: string;
  referenceLinks: string[];
  publishAt: string | null;
  status: string;
  error: string | null;
  draftTitle: string | null;
  draftSlug: string | null;
  createdAt: string;
}

const fmt = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

function statusLabel(item: ArticleRequestSummary): { text: string; tone: string } {
  const scheduled = item.publishAt && new Date(item.publishAt).getTime() > Date.now();
  switch (item.status) {
    case "queued":
      return { text: "Na fila da rotina", tone: "bg-[#FFF4ED] text-[#C4320A]" };
    case "writing":
      return { text: "Pesquisando e escrevendo", tone: "bg-[#FFF4ED] text-[#C4320A]" };
    case "drafted":
      return scheduled ? { text: `Agendado para ${fmt(item.publishAt!)}`, tone: "bg-[#EFF8FF] text-[#175CD3]" } : { text: "Publicando", tone: "bg-[#FFF4ED] text-[#C4320A]" };
    case "published":
      return { text: "Publicado", tone: "bg-[#ECFDF3] text-[#067647]" };
    case "failed":
      return { text: "Falhou", tone: "bg-[#FEF3F2] text-[#B42318]" };
    default:
      return { text: "Cancelado", tone: "bg-[#F2F4F7] text-[#475467]" };
  }
}

export function ExtraordinaryArticles({ canManage, requests }: { canManage: boolean; requests: ArticleRequestSummary[] }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [author, setAuthor] = useState<string>(BLOG_AUTHORS[0]);
  const [brief, setBrief] = useState("");
  const [links, setLinks] = useState<string[]>([""]);
  const [mode, setMode] = useState<"now" | "scheduled">("now");
  const [publishAt, setPublishAt] = useState("");

  // Enquanto algum pedido anda (pesquisa/escrita/publicação), atualiza a tela sozinha.
  const working = requests.some((r) => r.status === "queued" || r.status === "writing" || (r.status === "drafted" && !(r.publishAt && new Date(r.publishAt).getTime() > Date.now())));
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => router.refresh(), 15_000);
    return () => clearInterval(timer);
  }, [working, router]);

  if (!canManage) return null;

  async function submit() {
    if (brief.trim().length < 20) return toast.error("Descreva o tema do artigo (mínimo 20 caracteres).");
    if (mode === "scheduled" && !publishAt) return toast.error("Escolha a data e a hora da publicação.");
    setBusy(true);
    try {
      const response = await fetch("/api/admin/blog-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          author,
          brief,
          referenceLinks: links.map((l) => l.trim()).filter(Boolean),
          publishAt: mode === "scheduled" ? new Date(publishAt).toISOString() : null,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return toast.error(data?.error ?? "Não foi possível criar o pedido.");
      if (data?.warning) toast.error(data.warning);
      else toast.success(mode === "now" ? "Pedido enviado para a rotina de escrita." : "Pedido enviado. O artigo sai no horário agendado.");
      setOpen(false);
      setBrief("");
      setLinks([""]);
      setMode("now");
      setPublishAt("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function act(id: string, action: "retry" | "cancel") {
    if (action === "cancel" && !window.confirm("Cancelar este artigo? Ele não será publicado.")) return;
    const response = await fetch(`/api/admin/blog-requests/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return toast.error(data?.error ?? "Não foi possível concluir.");
    toast.success(action === "retry" ? "Tentando de novo." : "Pedido cancelado.");
    router.refresh();
  }

  return (
    <section className="rounded-xl border border-[#E4E7EC] bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#101828]">Artigos extraordinários</h2>
          <p className="text-xs text-[#667085]">
            Para novidades e temas fora da fila diária. A rotina de escrita (na assinatura do Claude) pesquisa fontes, escreve no padrão do blog e valida. O portal publica na hora ou no horário escolhido, e dá para revisar o texto em Pendentes antes.
          </p>
        </div>
        <button type="button" onClick={() => setOpen((v) => !v)} className="h-9 rounded-lg bg-[#FF2B00] px-4 text-sm font-semibold text-white">
          {open ? "Fechar" : "Novo artigo extraordinário"}
        </button>
      </div>

      {open && (
        <div className="mt-4 flex flex-col gap-3 border-t border-[#EEF0F3] pt-4">
          <label className="flex flex-col gap-1 text-xs font-medium text-[#344054]">
            Autor
            <select value={author} onChange={(e) => setAuthor(e.target.value)} className="h-9 rounded-lg border border-[#D0D5DD] px-3 text-sm">
              {BLOG_AUTHORS.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-[#344054]">
            Tema e orientação
            <textarea
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              rows={5}
              placeholder="Ex.: Artigo sobre o novo imposto que deixa o Google Ads mais caro em 2027. Explicar o reajuste do Google e a CBS, com a conta de quanto R$ 1.000 em mídia vai custar."
              className="rounded-lg border border-[#D0D5DD] px-3 py-2 text-sm"
            />
          </label>
          <div className="flex flex-col gap-1 text-xs font-medium text-[#344054]">
            Links de referência (opcional)
            {links.map((link, index) => (
              <div key={index} className="flex gap-2">
                <input
                  value={link}
                  onChange={(e) => setLinks((prev) => prev.map((l, i) => (i === index ? e.target.value : l)))}
                  placeholder="https://..."
                  className="h-9 flex-1 rounded-lg border border-[#D0D5DD] px-3 text-sm"
                />
                {links.length > 1 && (
                  <button type="button" onClick={() => setLinks((prev) => prev.filter((_, i) => i !== index))} className="h-9 rounded-lg border border-[#D0D5DD] px-3 text-sm text-[#475467]">
                    Remover
                  </button>
                )}
              </div>
            ))}
            {links.length < 10 && (
              <button type="button" onClick={() => setLinks((prev) => [...prev, ""])} className="self-start text-xs font-semibold text-[#FF2B00] hover:underline">
                + Adicionar link
              </button>
            )}
          </div>
          <div className="flex flex-col gap-2 text-xs font-medium text-[#344054]">
            Publicação
            <div className="flex flex-wrap gap-4 text-sm font-normal">
              <label className="flex items-center gap-2">
                <input type="radio" checked={mode === "now"} onChange={() => setMode("now")} /> Publicar assim que ficar pronto
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" checked={mode === "scheduled"} onChange={() => setMode("scheduled")} /> Agendar
              </label>
            </div>
            {mode === "scheduled" && (
              <input type="datetime-local" value={publishAt} onChange={(e) => setPublishAt(e.target.value)} className="h-9 w-fit rounded-lg border border-[#D0D5DD] px-3 text-sm" />
            )}
          </div>
          <p className="text-xs text-[#667085]">A pesquisa e a escrita levam alguns minutos. Pode fechar a página, o andamento aparece na lista abaixo.</p>
          <button type="button" disabled={busy} onClick={submit} className="h-9 self-start rounded-lg bg-[#FF2B00] px-4 text-sm font-semibold text-white disabled:opacity-60">
            {busy ? "Enviando..." : "Criar artigo"}
          </button>
        </div>
      )}

      {requests.length > 0 && (
        <div className="mt-4 flex flex-col gap-2 border-t border-[#EEF0F3] pt-4">
          {requests.map((item) => {
            const label = statusLabel(item);
            return (
              <div key={item.id} className="rounded-lg border border-[#EEF0F3] p-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className={`rounded-full px-2 py-0.5 font-semibold ${label.tone}`}>{label.text}</span>
                  <span className="text-[#667085]">{item.author} · pedido em {fmt(item.createdAt)}</span>
                </div>
                <p className="mt-1.5 text-sm font-semibold text-[#101828]">{item.draftTitle ?? item.brief.slice(0, 140)}</p>
                {item.draftSlug && <p className="text-xs text-[#667085]">/{item.draftSlug}</p>}
                {item.status === "failed" && item.error && <p className="mt-1 text-xs text-[#B42318]">{item.error}</p>}
                <div className="mt-2 flex gap-3 text-xs font-semibold">
                  {item.status === "published" && item.draftSlug && (
                    <a href={`https://hubzenite.com.br/blog/${item.draftSlug}/`} target="_blank" rel="noopener noreferrer" className="text-[#FF2B00] hover:underline">
                      Ver no site
                    </a>
                  )}
                  {item.status === "failed" && (
                    <button type="button" onClick={() => act(item.id, "retry")} className="text-[#FF2B00] hover:underline">Tentar de novo</button>
                  )}
                  {!["published", "canceled"].includes(item.status) && (
                    <button type="button" onClick={() => act(item.id, "cancel")} className="text-[#475467] hover:underline">Cancelar</button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
