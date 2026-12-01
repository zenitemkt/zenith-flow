"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardCopy, Download, FlaskConical, Mail, Paperclip, Send, X } from "lucide-react";
import { alertDialog, confirmDialog } from "@/lib/dialogs";
import type { ProspectingConfig } from "@/lib/prospecting/config";
import { MAX_ATTACHMENTS, MAX_ATTACHMENTS_BYTES, pickTemplate, type ProspectTemplateData } from "@/lib/prospecting/templates";
import { RichEmailEditor } from "./RichEmailEditor";
import { TemplateHeader } from "./TemplateHeader";
import { uploadProspectFile, useTemplateEditor } from "./useTemplateEditor";
import { BTN, BTN_PRIMARY, CARD, FIELD, LABEL, postJson } from "./shared";

type Target = "owner" | "company";
export interface EmailCounts {
  first: Record<Target, number>;
  reminders: Record<Target, number>;
}

const kb = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

function EmailTemplateEditor({ editor, templates, niches }: { editor: ReturnType<typeof useTemplateEditor>; templates: ProspectTemplateData[]; niches: string[] }) {
  const { draft, update, version } = editor;
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const total = draft.attachments.reduce((sum, a) => sum + a.sizeBytes, 0);

  async function attach(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    try {
      const added = [...draft.attachments];
      for (const file of Array.from(files)) {
        if (added.length >= MAX_ATTACHMENTS) throw new Error(`No máximo ${MAX_ATTACHMENTS} anexos.`);
        const up = await uploadProspectFile(file, { shrinkImage: false });
        added.push({ key: up.key, fileName: up.fileName, contentType: up.contentType, sizeBytes: up.sizeBytes });
      }
      if (added.reduce((s, a) => s + a.sizeBytes, 0) > MAX_ATTACHMENTS_BYTES) throw new Error("Os anexos passam de 10MB. Use um link pro arquivo grande.");
      update({ attachments: added });
    } catch (e) {
      await alertDialog(e instanceof Error ? e.message : "Não foi possível anexar.", { title: "Anexo não enviado" });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <section className={`${CARD} flex flex-col gap-4`}>
      <div>
        <h2 className="text-sm font-semibold text-[#101828]">Modelo de e-mail</h2>
        <p className="text-xs text-[#667085]">Um modelo pro proprietário e outro pra empresa, por nicho. {"{nome}"} vira o primeiro nome do proprietário; sem nome, some junto com a vírgula.</p>
      </div>
      <TemplateHeader editor={editor} templates={templates} niches={niches} />
      <label className={LABEL}>
        Assunto
        <input value={draft.subject} onChange={(e) => update({ subject: e.target.value })} className={FIELD} />
      </label>
      <div className={LABEL}>
        <span>Texto</span>
        <RichEmailEditor value={draft.body} onChange={(body) => update({ body })} resetKey={`${draft.id}-${version}-body`} />
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={uploading} onClick={() => fileRef.current?.click()} className={BTN}>
            <Paperclip size={13} aria-hidden /> {uploading ? "Anexando..." : "Anexar arquivo"}
          </button>
          <span className="text-[11px] text-[#98A2B3]">PDF, imagem ou Office, até 4MB cada e 10MB no total. Vai só no primeiro e-mail.</span>
          <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => void attach(e.target.files)} />
        </div>
        {draft.attachments.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {draft.attachments.map((a) => (
              <li key={a.key} className="inline-flex items-center gap-1.5 rounded-md border border-[#EAECF0] bg-[#F9FAFB] px-2 py-1 text-[11px] text-[#344054]">
                <Paperclip size={11} aria-hidden /> {a.fileName} <span className="text-[#98A2B3]">{kb(a.sizeBytes)}</span>
                <button type="button" aria-label={`Tirar ${a.fileName}`} onClick={() => update({ attachments: draft.attachments.filter((x) => x.key !== a.key) })} className="text-[#98A2B3] hover:text-[#B42318]">
                  <X size={12} />
                </button>
              </li>
            ))}
            <li className="self-center text-[11px] text-[#98A2B3]">{kb(total)} no total</li>
          </ul>
        )}
      </div>
      <details className="rounded-lg border border-[#EAECF0] p-3">
        <summary className="cursor-pointer text-xs font-semibold text-[#344054]">Lembrete (3 dias depois, se não respondeu)</summary>
        <div className="mt-3 flex flex-col gap-3">
          <label className={LABEL}>
            Assunto do lembrete
            <input value={draft.followUpSubject} onChange={(e) => update({ followUpSubject: e.target.value })} placeholder={`Vazio = "Re: ${draft.subject}"`} className={FIELD} />
          </label>
          <div className={LABEL}>
            <span>Texto do lembrete</span>
            <RichEmailEditor value={draft.followUpBody} onChange={(followUpBody) => update({ followUpBody })} resetKey={`${draft.id}-${version}-fu`} minHeight={110} />
          </div>
        </div>
      </details>
    </section>
  );
}

function SendPanel({ templates, counts, segment, defaults, sentToday, limit }: { templates: ProspectTemplateData[]; counts: EmailCounts; segment: string | null; defaults: Record<Target, string>; sentToday: number; limit: number }) {
  const router = useRouter();
  const [ids, setIds] = useState<Record<Target, string>>(defaults);
  const [busy, setBusy] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const total = (targets: Target[]) => targets.reduce((sum, t) => sum + counts.first[t] + counts.reminders[t], 0);
  const nameOf = (id: string) => templates.find((t) => t.id === id)?.name ?? "Padrão";

  async function send(targets: Target[], label: string) {
    const n = total(targets);
    const detail = targets.map((t) => `${t === "owner" ? "proprietários" : "empresas"}: ${counts.first[t]} primeiro(s) e-mail(s) + ${counts.reminders[t]} lembrete(s), modelo "${nameOf(ids[t])}"`).join("; ");
    if (!(await confirmDialog(`Enviar ${n} e-mail(s) agora? ${detail}.`, { title: label }))) return;
    setBusy(label);
    const { ok, data } = await postJson("/api/prospecting/emails/send", { targets, templateIds: ids, segment });
    setBusy(null);
    if (!ok) return void alertDialog(String(data?.error ?? "Não foi possível enviar."), { title: "Não enviou" });
    setSummary(`${data!.sent} enviado(s)${data!.failed ? `, ${data!.failed} com falha` : ""}${data!.limitReached ? ". Limite do dia atingido: o resto fica pra amanhã." : "."}`);
    router.refresh();
  }

  const button = (targets: Target[], label: string) => (
    <button type="button" disabled={Boolean(busy) || total(targets) === 0} onClick={() => void send(targets, label)} className={targets.length === 2 ? BTN_PRIMARY : `${BTN} h-9`}>
      <Send size={14} aria-hidden /> {busy === label ? "Enviando..." : `${label} (${total(targets)})`}
    </button>
  );

  return (
    <section className={`${CARD} flex flex-col gap-3`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-[#101828]">Enviar pelo sistema</h2>
        <span className="text-[11px] text-[#667085]">
          {sentToday} de {limit} e-mails hoje
        </span>
      </div>
      <p className="text-xs text-[#667085]">Primeiro e-mail pras empresas da rotina de hoje e lembretes vencidos. Nada sai sozinho: só quando você clica.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {(["owner", "company"] as Target[]).map((t) => (
          <label key={t} className={LABEL}>
            {t === "owner" ? "Modelo para proprietários" : "Modelo para empresas (e-mail do Google)"}
            <select value={ids[t]} onChange={(e) => setIds({ ...ids, [t]: e.target.value })} className={FIELD}>
              {templates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name}
                  {tpl.segment ? ` · ${tpl.segment}` : ""}
                </option>
              ))}
            </select>
            <span className="font-normal text-[#98A2B3]">
              {counts.first[t]} primeiro(s) · {counts.reminders[t]} lembrete(s)
            </span>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {button(["owner"], "Só proprietários")}
        {button(["company"], "Só empresas")}
        {button(["owner", "company"], "Enviar os dois")}
      </div>
      <p className="text-[11px] text-[#98A2B3]">Salve o modelo antes de enviar: o envio usa a versão salva. Se o e-mail da empresa for igual ao do proprietário, ele recebe só o do proprietário.</p>
      {summary && <p className="text-xs font-medium text-[#027A48]">{summary}</p>}
    </section>
  );
}

function ExportPanel({ counts, segment }: { counts: EmailCounts; segment: string | null }) {
  const router = useRouter();
  const [targets, setTargets] = useState<Record<Target, boolean>>({ owner: true, company: false });
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<string | null>(null);
  const chosen = (Object.keys(targets) as Target[]).filter((t) => targets[t]);
  const n = chosen.reduce((sum, t) => sum + counts.first[t], 0);

  async function run(mode: "copy" | "download") {
    if (!(await confirmDialog(`As empresas da lista ficam marcadas como contatadas por e-mail (o sistema não manda a sequência pra elas). Exportar ${n} e-mail(s)?`, { title: "Exportar lista?" }))) return;
    setBusy(true);
    const { ok, data } = await postJson("/api/prospecting/emails/export", { targets: chosen, segment });
    setBusy(false);
    if (!ok) return void alertDialog(String(data?.error ?? "Não foi possível exportar."), { title: "Não exportou" });
    const emails = (data!.emails as string[]).join(", ");
    setList(emails);
    if (mode === "copy") await navigator.clipboard.writeText(emails).catch(() => null);
    else {
      const url = URL.createObjectURL(new Blob([(data!.emails as string[]).join("\n")], { type: "text/plain;charset=utf-8" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: `emails-prospeccao-${new Date().toISOString().slice(0, 10)}.txt` });
      a.click();
      URL.revokeObjectURL(url);
    }
    router.refresh();
  }

  return (
    <section className={`${CARD} flex flex-col gap-3`}>
      <div>
        <h2 className="text-sm font-semibold text-[#101828]">Exportar lista pro CCO</h2>
        <p className="text-xs text-[#667085]">E-mails da rotina de hoje, pra colar no campo CCO (cópia oculta) de um e-mail escrito por você.</p>
      </div>
      <div className="flex flex-wrap gap-4 text-xs text-[#344054]">
        {(["owner", "company"] as Target[]).map((t) => (
          <label key={t} className="flex items-center gap-2">
            <input type="checkbox" checked={targets[t]} onChange={(e) => setTargets({ ...targets, [t]: e.target.checked })} />
            {t === "owner" ? "Proprietários" : "Empresas (e-mail do Google)"} ({counts.first[t]})
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || n === 0} onClick={() => void run("copy")} className={BTN}>
          <ClipboardCopy size={13} aria-hidden /> Copiar lista
        </button>
        <button type="button" disabled={busy || n === 0} onClick={() => void run("download")} className={BTN}>
          <Download size={13} aria-hidden /> Baixar .txt
        </button>
      </div>
      {list !== null && (
        <div className="flex flex-col gap-1">
          <p className="text-[11px] font-medium text-[#027A48]">Lista copiada/baixada. Se precisar de novo, está aqui:</p>
          <textarea readOnly rows={3} value={list} onFocus={(e) => e.target.select()} className={`${FIELD} text-xs`} />
        </div>
      )}
    </section>
  );
}

function TestPanel({ draft }: { draft: ProspectTemplateData }) {
  const [to, setTo] = useState("");
  const [target, setTarget] = useState<Target>("owner");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  async function send() {
    setBusy(true);
    setResult(null);
    const { ok, data } = await postJson("/api/prospecting/emails/test", { to, target, template: draft });
    setBusy(false);
    if (!ok) return void alertDialog(String(data?.error ?? "Não foi possível enviar o teste."), { title: "Teste não enviado" });
    setResult(`Enviado pra ${to}: "${data!.subject}". Confira a caixa de entrada (e o spam).`);
  }

  return (
    <section className={`${CARD} flex flex-col gap-3`}>
      <div>
        <h2 className="text-sm font-semibold text-[#101828]">E-mail de teste</h2>
        <p className="text-xs text-[#667085]">Manda o modelo que está no editor (mesmo sem salvar) só pra este endereço, com os dados da 1ª empresa da rotina. Não conta no limite.</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-[2fr_1fr_auto] sm:items-end">
        <label className={LABEL}>
          Enviar para
          <input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="seu@email.com" className={FIELD} />
        </label>
        <label className={LABEL}>
          Como
          <select value={target} onChange={(e) => setTarget(e.target.value as Target)} className={FIELD}>
            <option value="owner">Proprietário (com {"{nome}"})</option>
            <option value="company">Empresa (sem nome)</option>
          </select>
        </label>
        <button type="button" disabled={busy || !to.trim()} onClick={() => void send()} className={`${BTN} h-9`}>
          <FlaskConical size={14} aria-hidden /> {busy ? "Enviando..." : "Enviar teste"}
        </button>
      </div>
      {result && <p className="text-xs font-medium text-[#027A48]">{result}</p>}
    </section>
  );
}

function SenderSettings({ config }: { config: ProspectingConfig }) {
  const router = useRouter();
  const [email, setEmail] = useState(config.email);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const { ok, data } = await postJson("/api/prospecting/settings", { config: { ...config, email } }, "PUT");
    setBusy(false);
    if (!ok) return void alertDialog(String(data?.error ?? "Não foi possível salvar."), { title: "Não salvou" });
    router.refresh();
  }
  return (
    <details className={CARD}>
      <summary className="cursor-pointer text-sm font-semibold text-[#101828]">
        <Mail size={14} className="mr-1 inline" aria-hidden /> Remetente e respostas
      </summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className={LABEL}>
          Remetente
          <input value={email.fromEmail} onChange={(e) => setEmail({ ...email, fromEmail: e.target.value })} placeholder="Vazio = remetente padrão do sistema" className={FIELD} />
          <span className="font-normal text-[#98A2B3]">Ideal: um subdomínio só pra prospecção, verificado no Resend.</span>
        </label>
        <label className={LABEL}>
          Respostas vão para
          <input value={email.replyTo} onChange={(e) => setEmail({ ...email, replyTo: e.target.value })} placeholder="respostas@prospeccao.hubzenite.com.br" className={FIELD} />
          <span className="font-normal text-[#98A2B3]">Endereço de recebimento do Resend: o sistema lê a resposta, para o lembrete e vira lead.</span>
        </label>
        <label className={LABEL}>
          Encaminhar respostas para
          <input value={email.forwardTo} onChange={(e) => setEmail({ ...email, forwardTo: e.target.value })} placeholder="seu@email.com" className={FIELD} />
          <span className="font-normal text-[#98A2B3]">Sua caixa: cada resposta chega aqui, com link pro lead.</span>
        </label>
      </div>
      <div className="mt-3 flex justify-end">
        <button type="button" disabled={busy} onClick={() => void save()} className={BTN_PRIMARY}>
          {busy ? "Salvando..." : "Salvar"}
        </button>
      </div>
    </details>
  );
}

/** Aba E-mail: modelo (editor estilo Gmail), envio por botão, lista pro CCO e e-mail de teste. */
export function EmailWorkspace({
  templates,
  niches,
  segment,
  counts,
  config,
  sentToday,
}: {
  templates: ProspectTemplateData[];
  niches: string[];
  segment: string | null;
  counts: EmailCounts;
  config: ProspectingConfig;
  sentToday: number;
}) {
  const initial = pickTemplate(templates, segment)!;
  const editor = useTemplateEditor("email", templates, initial.id);
  return (
    <div className="flex flex-col gap-4">
      <EmailTemplateEditor editor={editor} templates={templates} niches={niches} />
      <div className="grid gap-4 lg:grid-cols-2">
        <SendPanel templates={templates} counts={counts} segment={segment} defaults={{ owner: initial.id, company: initial.id }} sentToday={sentToday} limit={config.dailyLimits.email} />
        <div className="flex flex-col gap-4">
          <ExportPanel counts={counts} segment={segment} />
          <TestPanel draft={editor.draft} />
        </div>
      </div>
      <SenderSettings config={config} />
    </div>
  );
}
