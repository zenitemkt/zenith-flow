"use client";

import { useEffect, useRef, useState } from "react";
import { Bold, ImagePlus, Italic, Link2, List, ListOrdered, RemoveFormatting, Underline } from "lucide-react";
import { alertDialog } from "@/lib/dialogs";
import { sanitizeEmailHtml } from "@/lib/prospecting/email-html";
import { prospectMediaPath } from "@/lib/prospecting/templates";
import { uploadProspectFile } from "./useTemplateEditor";

const VARIABLES = ["{nome}", "{empresa}", "{nicho}", "{cidade}", "{gancho}"];

/**
 * Editor de e-mail no estilo do Gmail (negrito, itálico, sublinhado, link, listas, imagem no corpo).
 * contentEditable + execCommand, sem dependência; o HTML é higienizado ao colar, ao salvar e ao enviar.
 * Recarrega o conteúdo só quando `resetKey` muda (troca de modelo), pra não pular o cursor ao digitar.
 */
export function RichEmailEditor({ value, onChange, resetKey, minHeight = 180 }: { value: string; onChange: (html: string) => void; resetKey: string; minHeight?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (ref.current) ref.current.innerHTML = sanitizeEmailHtml(value);
    // Só ao trocar de modelo: o valor digitado já está no próprio editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  const emit = () => ref.current && onChange(ref.current.innerHTML);
  const exec = (command: string, arg?: string) => {
    ref.current?.focus();
    document.execCommand(command, false, arg);
    emit();
  };

  function addLink() {
    const url = window.prompt("Endereço do link (https://...)", "https://");
    if (!url || !/^(https?:\/\/|mailto:)/i.test(url.trim())) return;
    exec("createLink", url.trim());
  }

  async function addImage(file: File | undefined) {
    if (!file) return;
    // Guarda a posição do cursor: o seletor de arquivo tira o foco do editor.
    const selection = window.getSelection();
    const range = selection && selection.rangeCount && ref.current?.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
    setUploading(true);
    try {
      const uploaded = await uploadProspectFile(file);
      ref.current?.focus();
      if (range) {
        selection!.removeAllRanges();
        selection!.addRange(range);
      }
      exec("insertHTML", `<img src="${prospectMediaPath(uploaded.key)}" alt="">`);
    } catch (e) {
      await alertDialog(e instanceof Error ? e.message : "Não foi possível enviar a imagem.", { title: "Imagem não enviada" });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function onPaste(e: React.ClipboardEvent<HTMLDivElement>) {
    const html = e.clipboardData.getData("text/html");
    if (!html) return;
    // Colado do Word/Google Docs traz estilos e lixo: entra só a formatação simples.
    e.preventDefault();
    document.execCommand("insertHTML", false, sanitizeEmailHtml(html));
    emit();
  }

  const tool = "rounded p-1.5 text-[#475467] hover:bg-[#F2F4F7] disabled:opacity-50";
  return (
    <div className="rounded-lg border border-[#D0D5DD] bg-white focus-within:border-[#FF2B00]">
      <div className="flex flex-wrap items-center gap-0.5 border-b border-[#EAECF0] px-1.5 py-1">
        <button type="button" title="Negrito" aria-label="Negrito" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("bold")} className={tool}>
          <Bold size={14} />
        </button>
        <button type="button" title="Itálico" aria-label="Itálico" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("italic")} className={tool}>
          <Italic size={14} />
        </button>
        <button type="button" title="Sublinhado" aria-label="Sublinhado" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("underline")} className={tool}>
          <Underline size={14} />
        </button>
        <button type="button" title="Link" aria-label="Link" onMouseDown={(e) => e.preventDefault()} onClick={addLink} className={tool}>
          <Link2 size={14} />
        </button>
        <button type="button" title="Lista" aria-label="Lista" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("insertUnorderedList")} className={tool}>
          <List size={14} />
        </button>
        <button type="button" title="Lista numerada" aria-label="Lista numerada" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("insertOrderedList")} className={tool}>
          <ListOrdered size={14} />
        </button>
        <button type="button" title="Imagem no texto" aria-label="Imagem no texto" disabled={uploading} onMouseDown={(e) => e.preventDefault()} onClick={() => fileRef.current?.click()} className={tool}>
          <ImagePlus size={14} />
        </button>
        <button type="button" title="Limpar formatação" aria-label="Limpar formatação" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("removeFormat")} className={tool}>
          <RemoveFormatting size={14} />
        </button>
        <span className="mx-1 h-4 w-px bg-[#EAECF0]" />
        {VARIABLES.map((v) => (
          <button key={v} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("insertText", v)} className="rounded px-1.5 py-1 text-[11px] font-medium text-[#475467] hover:bg-[#F2F4F7]">
            {v}
          </button>
        ))}
        {uploading && <span className="ml-1 text-[11px] text-[#667085]">Enviando imagem...</span>}
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={(e) => void addImage(e.target.files?.[0])} />
      </div>
      <div
        ref={ref}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        onInput={emit}
        onBlur={emit}
        onPaste={onPaste}
        style={{ minHeight }}
        className="prose-email max-w-none px-3 py-2 text-sm text-[#101828] outline-none [&_a]:text-[#175CD3] [&_a]:underline [&_img]:my-2 [&_img]:max-w-full [&_img]:rounded [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-5"
      />
    </div>
  );
}
