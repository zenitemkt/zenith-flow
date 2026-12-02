"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bold, Check, Copy, ExternalLink, ImagePlus, Italic, Strikethrough, Trash2 } from "lucide-react";
import { alertDialog } from "@/lib/dialogs";
import { PAIN_LABEL, pickVariant, prospectPain, renderCopy, splitVariants, whatsappHook, type ProspectPain } from "@/lib/prospecting/copy";
import type { FunnelRow, WhatsappFunnel } from "@/lib/prospecting/funnel";
import { prospectMediaPath, thirdMessageFor, type ImageMode, type ProspectTemplateData } from "@/lib/prospecting/templates";
import { TemplateHeader } from "./TemplateHeader";
import { uploadProspectFile, useTemplateEditor } from "./useTemplateEditor";
import { BTN, CARD, FIELD, LABEL, dateShort, formatPhone, isMobile, postJson, tempOf, type ClientProspect } from "./shared";
import { buildWhatsappLink } from "@/lib/whatsapp";

type Target = "owner" | "maps";
type Step = "first" | "followup";
const VARIABLES = ["{nome}", "{empresa}", "{nicho}", "{cidade}", "{gancho}"];

/** Negrito/itálico/tachado do WhatsApp em volta da seleção do textarea. */
function wrapSelection(el: HTMLTextAreaElement | null, value: string, marker: string, onChange: (v: string) => void) {
  if (!el) return;
  const { selectionStart: a, selectionEnd: b } = el;
  const selected = value.slice(a, b) || "texto";
  onChange(value.slice(0, a) + marker + selected + marker + value.slice(b));
  requestAnimationFrame(() => {
    el.focus();
    el.setSelectionRange(a + marker.length, a + marker.length + selected.length);
  });
}

function insertAtCursor(el: HTMLTextAreaElement | null, value: string, text: string, onChange: (v: string) => void) {
  const at = el?.selectionStart ?? value.length;
  onChange(value.slice(0, at) + text + value.slice(el?.selectionEnd ?? at));
}

/** Prévia com a formatação do WhatsApp (*negrito*, _itálico_, ~tachado~). */
function WhatsappPreview({ text }: { text: string }) {
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = escaped
    .replace(/\*([^*\n]+)\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])_([^_\n]+)_/g, "$1<em>$2</em>")
    .replace(/~([^~\n]+)~/g, "<s>$1</s>")
    .replace(/\n/g, "<br>");
  return <div className="rounded-lg rounded-tl-none bg-[#DCF8C6] px-3 py-2 text-[13px] leading-snug text-[#111B21] shadow-sm" dangerouslySetInnerHTML={{ __html: html }} />;
}

function MessageField({ label, value, onChange, rows }: { label: string; value: string; onChange: (v: string) => void; rows: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const tool = "rounded p-1.5 text-[#475467] hover:bg-[#F2F4F7]";
  return (
    <div className={LABEL}>
      <span>{label}</span>
      <div className="rounded-lg border border-[#D0D5DD] bg-white focus-within:border-[#FF2B00]">
        <div className="flex flex-wrap items-center gap-0.5 border-b border-[#EAECF0] px-1.5 py-1">
          <button type="button" title="Negrito (*texto*)" aria-label="Negrito" onClick={() => wrapSelection(ref.current, value, "*", onChange)} className={tool}>
            <Bold size={14} />
          </button>
          <button type="button" title="Itálico (_texto_)" aria-label="Itálico" onClick={() => wrapSelection(ref.current, value, "_", onChange)} className={tool}>
            <Italic size={14} />
          </button>
          <button type="button" title="Tachado (~texto~)" aria-label="Tachado" onClick={() => wrapSelection(ref.current, value, "~", onChange)} className={tool}>
            <Strikethrough size={14} />
          </button>
          <span className="mx-1 h-4 w-px bg-[#EAECF0]" />
          {VARIABLES.map((v) => (
            <button key={v} type="button" onClick={() => insertAtCursor(ref.current, value, v, onChange)} className="rounded px-1.5 py-1 text-[11px] font-medium text-[#475467] hover:bg-[#F2F4F7]">
              {v}
            </button>
          ))}
        </div>
        <textarea ref={ref} rows={rows} value={value} onChange={(e) => onChange(e.target.value)} className="w-full resize-y rounded-b-lg px-3 py-2 text-sm font-normal text-[#101828] outline-none" />
      </div>
    </div>
  );
}

function WhatsappTemplateEditor({ editor, templates, niches, sample }: { editor: ReturnType<typeof useTemplateEditor>; templates: ProspectTemplateData[]; niches: string[]; sample: ClientProspect | null }) {
  const { draft, update } = editor;
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [third, setThird] = useState<ProspectPain | "reception">(sample ? prospectPain(sample) : "site");
  const ownerName = third === "reception" ? null : (sample?.ownerName ?? "Carlos");
  const render = (text: string) => (sample ? renderCopy(text, sample, whatsappHook(sample), ownerName) : text);
  const greetings = splitVariants(draft.body);

  async function pickImage(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const uploaded = await uploadProspectFile(file);
      update({ imageKey: uploaded.key });
    } catch (e) {
      await alertDialog(e instanceof Error ? e.message : "Não foi possível enviar a imagem.", { title: "Imagem não enviada" });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <section className={`${CARD} flex flex-col gap-4`}>
      <div>
        <h2 className="text-sm font-semibold text-[#101828]">Mensagem</h2>
        <p className="text-xs text-[#667085]">
          Escolha o modelo do nicho ou escreva um novo e salve no disquete. {"{nome}"} vira o primeiro nome do proprietário (some na mensagem da recepção). Você manda só a primeira mensagem; as mensagens 2 e 3 saem sozinhas quando a pessoa responder, com a 3 escolhida pela dor da empresa.
        </p>
      </div>
      <TemplateHeader editor={editor} templates={templates} niches={niches} />
      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <div className="flex flex-col gap-3">
          <MessageField
            label={`Primeira mensagem (você envia pelo botão). Variações separadas por uma linha só com --- (${greetings.length} ${greetings.length === 1 ? "variação" : "variações"}; cada empresa recebe uma)`}
            value={draft.body}
            onChange={(body) => update({ body })}
            rows={5}
          />
          <MessageField label="Mensagem 2: apresentação (sai sozinha assim que a pessoa responder)" value={draft.secondBody} onChange={(secondBody) => update({ secondBody })} rows={2} />
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Mensagem 3 por dor">
              <span className="mr-1 text-xs font-medium text-[#344054]">Mensagem 3 (uns 12 s depois da 2):</span>
              {THIRD_TABS.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={third === key}
                  onClick={() => setThird(key)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${third === key ? "bg-[#FF2B00] text-white" : "bg-[#F2F4F7] text-[#475467] hover:bg-[#EAECF0]"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <MessageField label={THIRD_HELP[third]} value={thirdMessageFor(draft, third)} onChange={(v) => update({ [THIRD_FIELD[third]]: v })} rows={7} />
          </div>
          <MessageField label="Follow-up (3 dias depois, se não respondeu)" value={draft.followUpBody} onChange={(followUpBody) => update({ followUpBody })} rows={3} />
        </div>
        <div className="flex flex-col gap-3">
          <div className={LABEL}>
            <span>Imagem (opcional)</span>
            {draft.imageKey ? (
              <div className="flex items-start gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={prospectMediaPath(draft.imageKey)} alt="Imagem da mensagem" className="h-24 w-24 rounded-lg border border-[#EAECF0] object-cover" />
                <button type="button" onClick={() => update({ imageKey: null })} className={`${BTN} text-[#B42318]`}>
                  <Trash2 size={13} aria-hidden /> Tirar
                </button>
              </div>
            ) : (
              <button type="button" disabled={uploading} onClick={() => fileRef.current?.click()} className={`${BTN} w-fit`}>
                <ImagePlus size={14} aria-hidden /> {uploading ? "Enviando..." : "Adicionar imagem"}
              </button>
            )}
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => void pickImage(e.target.files?.[0])} />
          </div>
          {draft.imageKey && (
            <fieldset className="flex flex-col gap-1.5 text-xs text-[#344054]">
              <legend className="mb-1 font-medium">Como enviar</legend>
              {(
                [
                  ["caption", "Imagem com o texto como legenda"],
                  ["separate", "Imagem e depois o texto, em outra mensagem"],
                ] as [ImageMode, string][]
              ).map(([mode, text]) => (
                <label key={mode} className="flex items-center gap-2">
                  <input type="radio" name="imageMode" checked={draft.imageMode === mode} onChange={() => update({ imageMode: mode })} /> {text}
                </label>
              ))}
            </fieldset>
          )}
          <div className={LABEL}>
            <span>Prévia{sample ? ` (${sample.name})` : ""}</span>
            <div className="flex flex-col gap-2 rounded-lg bg-[#EFEAE2] p-3">
              <WhatsappPreview text={render(sample ? pickVariant(draft.body, sample.id) : (greetings[0] ?? ""))} />
              <p className="text-center text-[10px] text-[#667085]">a pessoa responde, e uns 40 a 90 s depois (fora do horário comercial, às 8h) o sistema manda:</p>
              <WhatsappPreview text={render(draft.secondBody)} />
              {thirdMessageFor(draft, third).trim() && <WhatsappPreview text={render(thirdMessageFor(draft, third))} />}
              <p className="text-center text-[10px] text-[#667085]">resposta com interesse: Milena pausa e vocês assumem (tag Lead aquecido). Resposta negativa: desqualifica.</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Converte a imagem pra PNG (único formato que o navegador aceita copiar) e põe na área de transferência. */
async function copyImage(key: string) {
  const blob = await fetch(prospectMediaPath(key)).then((r) => (r.ok ? r.blob() : Promise.reject(new Error("Imagem não encontrada."))));
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Não deu pra converter a imagem."))), "image/png"));
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

function SendLine({ prospect, target, step, template }: { prospect: ClientProspect; target: Target; step: Step; template: ProspectTemplateData }) {
  const router = useRouter();
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<"text" | "image" | null>(null);
  const owner = target === "owner";
  const phone = owner ? prospect.ownerPhone : prospect.phone;
  const sentAt = owner ? (step === "first" ? prospect.ownerWhatsappSentAt : prospect.ownerWhatsappFollowUpAt) : step === "first" ? prospect.whatsappSentAt : prospect.whatsappFollowUpAt;
  const label = owner ? `Proprietário${prospect.ownerName ? ` · ${prospect.ownerName}` : ""}` : "Maps (recepção)";

  if (!phone || !isMobile(phone)) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-xs text-[#98A2B3]">
        <span>{label}</span>
        <span>{phone ? `${formatPhone(phone)} é fixo, sem WhatsApp` : owner ? "Sem WhatsApp do proprietário" : "Sem telefone"}</span>
      </div>
    );
  }

  const body = step === "followup" ? template.followUpBody || template.body : template.body;
  const text = renderCopy(pickVariant(body, prospect.id), prospect, whatsappHook(prospect), owner ? prospect.ownerName : null);
  const withImage = step === "first" && Boolean(template.imageKey);
  // "Imagem e depois o texto": abre a conversa vazia (o texto colado junto da imagem viraria legenda).
  const url = buildWhatsappLink(phone, withImage && template.imageMode === "separate" ? undefined : text);

  async function copy(kind: "text" | "image") {
    try {
      if (kind === "text") await navigator.clipboard.writeText(text);
      else await copyImage(template.imageKey!);
      setCopied(kind);
      setTimeout(() => setCopied(null), 2500);
    } catch (e) {
      await alertDialog(e instanceof Error ? e.message : "Não foi possível copiar.", { title: "Não copiou" });
    }
  }

  async function done() {
    setBusy(true);
    const { ok, data } = await postJson(`/api/prospecting/${prospect.id}/whatsapp`, { target, step, templateId: template.id, text });
    setBusy(false);
    if (!ok) return void alertDialog(String(data?.error ?? "Não foi possível registrar."), { title: "Não registrou" });
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-1.5">
      <span className="text-xs text-[#344054]">
        <span className="font-medium">{label}</span> <span className="text-[#667085]">{formatPhone(phone)}</span>
      </span>
      {sentAt ? (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#027A48]">
          <Check size={13} aria-hidden /> Enviado {dateShort(sentAt)}
        </span>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {withImage && (
            <button type="button" onClick={() => void copy("image")} className={BTN} title="Copia a imagem; cole no WhatsApp com Ctrl+V">
              <Copy size={13} aria-hidden /> {copied === "image" ? "Imagem copiada" : "Copiar imagem"}
            </button>
          )}
          <a href={url} target="_blank" rel="noopener noreferrer" onClick={() => setOpened(true)} className={`${BTN} border-[#12B76A] text-[#027A48]`}>
            <ExternalLink size={13} aria-hidden /> Abrir WhatsApp
          </a>
          <button type="button" onClick={() => void copy("text")} className={BTN}>
            <Copy size={13} aria-hidden /> {copied === "text" ? "Texto copiado" : "Copiar texto"}
          </button>
          <button type="button" disabled={busy} onClick={() => void done()} className={`${BTN} ${opened ? "border-[#12B76A] bg-[#12B76A] text-white hover:bg-[#0E9F5D]" : ""}`}>
            {busy ? "Salvando..." : "Já enviei"}
          </button>
        </div>
      )}
    </div>
  );
}

function ProspectBlock({ prospect, step, template, targets }: { prospect: ClientProspect; step: Step; template: ProspectTemplateData; targets: Target[] }) {
  const t = tempOf(prospect.temperature);
  return (
    <li className="border-b border-[#F2F4F7] py-3 last:border-0">
      <p className="text-sm font-medium text-[#101828]">
        {prospect.name} <span className={`ml-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${t.className}`}>{prospect.score.toLocaleString("pt-BR")} · {t.label}</span>
      </p>
      <p className="text-xs text-[#667085]">
        {prospect.segment} · {prospect.city}
        {step === "followup" && " · follow-up"}
      </p>
      {step === "first" && <PainLine prospect={prospect} />}
      <div className="mt-1 divide-y divide-dashed divide-[#EAECF0]">
        {targets.map((target) => (
          <SendLine key={target} prospect={prospect} target={target} step={step} template={template} />
        ))}
      </div>
    </li>
  );
}

const THIRD_TABS: [ProspectPain | "reception", string][] = [
  ["site", "Sem site"],
  ["social", "Sem Instagram"],
  ["general", "Geral"],
  ["reception", "Recepção"],
];
const THIRD_FIELD = { site: "thirdBody", social: "thirdSocialBody", general: "thirdGeneralBody", reception: "receptionBody" } as const;
const THIRD_HELP: Record<ProspectPain | "reception", string> = {
  site: "Empresa sem site no Google Maps (proprietário)",
  social: "Tem site, mas você marcou que não tem Instagram (proprietário)",
  general: "Tem site e Instagram, ou Instagram não verificado (proprietário)",
  reception: "Número do Google Maps (recepção): pede o contato de quem decide",
};

/** Qual mensagem 3 o proprietário vai receber e o "Tem Instagram?", que decide entre rede social e geral. */
function PainLine({ prospect }: { prospect: ClientProspect }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const pain = prospectPain(prospect);
  async function setInstagram(value: boolean | null) {
    setBusy(true);
    const { ok, data } = await postJson(`/api/prospecting/${prospect.id}`, { action: "instagram", value }, "PATCH");
    setBusy(false);
    if (!ok) return void alertDialog(String(data?.error ?? "Não foi possível salvar."), { title: "Não salvou" });
    router.refresh();
  }
  const opt = (value: boolean | null, label: string) => (
    <button
      type="button"
      disabled={busy}
      onClick={() => void setInstagram(value)}
      className={`rounded px-1.5 py-0.5 ${prospect.hasInstagram === value ? "bg-[#344054] text-white" : "text-[#475467] hover:bg-[#F2F4F7]"}`}
    >
      {label}
    </button>
  );
  const instagramSearch = `https://www.google.com/search?q=${encodeURIComponent(`${prospect.name} ${prospect.city.split(",")[0]} instagram`)}`;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#667085]">
      <span>
        Mensagem 3 pro dono: <span className="font-semibold text-[#344054]">{PAIN_LABEL[pain]}</span>
      </span>
      {prospect.website && (
        <span className="inline-flex items-center gap-1">
          <a href={instagramSearch} target="_blank" rel="noopener noreferrer" className="hover:underline">
            Tem Instagram?
          </a>
          {opt(true, "Sim")}
          {opt(false, "Não")}
          {opt(null, "Não sei")}
        </span>
      )}
    </div>
  );
}

const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "-");

/** Funil do WhatsApp: qual nicho, modelo e dor trazem resposta e lead aquecido. */
function FunnelPanel({ funnel }: { funnel: WhatsappFunnel }) {
  const [by, setBy] = useState<"byNiche" | "byTemplate" | "byPain">("byPain");
  const rows: FunnelRow[] = funnel[by];
  return (
    <section className={CARD}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-[#101828]">Funil do WhatsApp</h2>
        <div className="flex gap-1 text-[11px]">
          {(
            [
              ["byPain", "Por dor"],
              ["byNiche", "Por nicho"],
              ["byTemplate", "Por modelo"],
            ] as const
          ).map(([key, label]) => (
            <button key={key} type="button" onClick={() => setBy(key)} className={`rounded-full px-2.5 py-1 font-medium ${by === key ? "bg-[#344054] text-white" : "bg-[#F2F4F7] text-[#475467]"}`}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {funnel.total.sent === 0 ? (
        <p className="py-2 text-sm text-[#667085]">Ainda sem primeiros contatos registrados.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[11px] text-[#667085]">
              <tr>
                <th className="py-1.5 pr-3 font-medium"> </th>
                <th className="py-1.5 pr-3 font-medium">Saudações</th>
                <th className="py-1.5 pr-3 font-medium">Responderam</th>
                <th className="py-1.5 pr-3 font-medium">Aquecidos</th>
                <th className="py-1.5 pr-3 font-medium">Desqualificados</th>
                <th className="py-1.5 font-medium">Clientes</th>
              </tr>
            </thead>
            <tbody className="text-[#344054]">
              {[...rows, funnel.total].map((row, i) => (
                <tr key={`${row.label}-${i}`} className={i === rows.length ? "border-t border-[#EAECF0] font-semibold" : "border-t border-[#F2F4F7]"}>
                  <td className="py-1.5 pr-3">{row.label}</td>
                  <td className="py-1.5 pr-3">{row.sent}</td>
                  <td className="py-1.5 pr-3">
                    {row.replied} <span className="text-[#98A2B3]">{pct(row.replied, row.sent)}</span>
                  </td>
                  <td className="py-1.5 pr-3">
                    {row.warm} <span className="text-[#98A2B3]">{pct(row.warm, row.sent)}</span>
                  </td>
                  <td className="py-1.5 pr-3">{row.disqualified}</td>
                  <td className="py-1.5">{row.clients}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-[#98A2B3]">Porcentagens sobre as saudações enviadas. Envios anteriores a esta versão aparecem como &quot;Sem registro&quot; em dor e modelo.</p>
        </div>
      )}
    </section>
  );
}

const imageHelp: Record<ImageMode, string> = {
  caption: "Com imagem: clique em Copiar imagem, depois em Abrir WhatsApp e cole (Ctrl+V) na conversa; o texto que já está escrito vai como legenda. Se não for, use Copiar texto e cole na legenda.",
  separate: "Com imagem: clique em Copiar imagem, Abrir WhatsApp, cole (Ctrl+V) e envie. Depois clique em Copiar texto, cole e envie.",
};

/** Aba WhatsApp: modelo de mensagem + envio manual por empresa, pro proprietário e/ou pra recepção (Maps). */
export function WhatsappWorkspace({
  funnel,
  routine,
  followUps,
  templates,
  initialTemplateId,
  niches,
  sentToday,
  limit,
}: {
  funnel: WhatsappFunnel;
  routine: ClientProspect[];
  followUps: ClientProspect[];
  templates: ProspectTemplateData[];
  initialTemplateId: string;
  niches: string[];
  sentToday: number;
  limit: number;
}) {
  const editor = useTemplateEditor("whatsapp", templates, initialTemplateId);
  const template = editor.draft;
  const dueFollowUps = (p: ClientProspect): Target[] =>
    (
      [
        ["owner", p.ownerWhatsappSentAt, p.ownerWhatsappFollowUpAt],
        ["maps", p.whatsappSentAt, p.whatsappFollowUpAt],
      ] as [Target, string | null, string | null][]
    )
      .filter(([, sent, fu]) => sent && !fu && Date.now() - new Date(sent).getTime() >= 3 * 86_400_000)
      .map(([target]) => target);

  return (
    <div className="flex flex-col gap-4">
      <WhatsappTemplateEditor editor={editor} templates={templates} niches={niches} sample={routine[0] ?? null} />

      <p className="rounded-lg bg-[#F9FAFB] px-3 py-2 text-xs text-[#475467]">
        Envie pelo WhatsApp Business do número da Milena: Abrir WhatsApp, enviar e voltar pra clicar em Já enviei. Sai só a primeira mensagem. Quem responder vira lead e recebe na hora as mensagens 2 e 3. Se a resposta à pergunta final for de interesse, a Milena pausa e a conversa aparece em Conversas com a tag Lead aquecido (e vocês recebem aviso); se for negativa, o lead é desqualificado. {template.imageKey ? imageHelp[template.imageMode] : ""}
      </p>

      <section className={CARD}>
        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#101828]">Primeiros contatos da rotina de hoje ({routine.length})</h2>
          <span className="text-[11px] text-[#667085]">
            {sentToday} de {limit} mensagens hoje
          </span>
        </div>
        {routine.length ? (
          <ul>
            {routine.map((p) => (
              <ProspectBlock key={p.id} prospect={p} step="first" template={template} targets={["owner", "maps"]} />
            ))}
          </ul>
        ) : (
          <p className="py-3 text-sm text-[#667085]">Monte a rotina na aba Rotina do dia.</p>
        )}
      </section>

      <section className={CARD}>
        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#101828]">Follow-ups ({followUps.length})</h2>
          <span className="text-[11px] text-[#667085]">Primeiro contato há 3 dias ou mais, sem resposta. Vai pro mesmo número do primeiro contato.</span>
        </div>
        {followUps.length ? (
          <ul>
            {followUps.map((p) => (
              <ProspectBlock key={p.id} prospect={p} step="followup" template={template} targets={dueFollowUps(p)} />
            ))}
          </ul>
        ) : (
          <p className="py-3 text-sm text-[#667085]">Nenhum follow-up pra hoje.</p>
        )}
      </section>

      <FunnelPanel funnel={funnel} />
    </div>
  );
}
