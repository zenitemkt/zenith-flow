"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bold, ImagePlus, Italic, Link2, List, ListOrdered, RemoveFormatting, Trash2, Underline } from "lucide-react";
import { alertDialog } from "@/lib/dialogs";
import { MAX_IMG_WIDTH, MIN_IMG_WIDTH, sanitizeEmailHtml } from "@/lib/prospecting/email-html";
import { prospectMediaPath } from "@/lib/prospecting/templates";
import { uploadProspectFile } from "./useTemplateEditor";

const VARIABLES = ["{nome}", "{empresa}", "{nicho}", "{cidade}", "{gancho}"];
/** O e-mail sai com 560px de largura: a área de edição tem a mesma largura, pra o tamanho da imagem bater. */
const EMAIL_WIDTH = 560;
const SIZES: [string, number][] = [
  ["Pequena", 180],
  ["Média", 320],
  ["Grande", 440],
  ["Largura total", EMAIL_WIDTH],
];
type Box = { top: number; left: number; width: number; height: number };

/**
 * Editor de e-mail no estilo do Gmail (negrito, itálico, sublinhado, link, listas, imagem no corpo).
 * contentEditable + execCommand, sem dependência; o HTML é higienizado ao colar, ao salvar e ao enviar.
 * Recarrega o conteúdo só quando `resetKey` muda (troca de modelo), pra não pular o cursor ao digitar.
 */
export function RichEmailEditor({ value, onChange, resetKey, minHeight = 180 }: { value: string; onChange: (html: string) => void; resetKey: string; minHeight?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  /** Imagem clicada: ganha moldura, alça de arrastar e botões de tamanho. */
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [box, setBox] = useState<Box | null>(null);

  useEffect(() => {
    if (ref.current) ref.current.innerHTML = sanitizeEmailHtml(value);
    // Só ao trocar de modelo: o valor digitado já está no próprio editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  const emit = () => ref.current && onChange(ref.current.innerHTML);

  const measure = useCallback(() => {
    if (!img || !img.isConnected || !wrapRef.current) {
      setBox(null);
      if (img && !img.isConnected) setImg(null);
      return;
    }
    const w = wrapRef.current.getBoundingClientRect();
    const r = img.getBoundingClientRect();
    setBox({ top: r.top - w.top, left: r.left - w.left, width: r.width, height: r.height });
  }, [img]);

  useEffect(() => {
    measure();
    if (!img) return;
    const observer = new ResizeObserver(measure);
    observer.observe(img);
    const outside = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setImg(null);
    };
    window.addEventListener("resize", measure);
    document.addEventListener("mousedown", outside);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      document.removeEventListener("mousedown", outside);
    };
  }, [img, measure]);

  function setWidth(px: number | null) {
    if (!img) return;
    if (px === null) {
      img.removeAttribute("width");
      img.style.width = "";
    } else {
      const max = Math.min(MAX_IMG_WIDTH, EMAIL_WIDTH);
      const width = Math.round(Math.min(max, Math.max(MIN_IMG_WIDTH, px)));
      img.setAttribute("width", String(width));
      img.style.width = `${width}px`;
      img.style.height = "auto";
    }
    emit();
    measure();
  }

  /** Arrastar a alça do canto: a largura acompanha o mouse, a altura segue a proporção. */
  function startDrag(e: React.PointerEvent<HTMLSpanElement>) {
    if (!img) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startWidth = img.getBoundingClientRect().width;
    const move = (ev: PointerEvent) => setWidth(startWidth + ev.clientX - startX);
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  }

  function removeImage() {
    img?.remove();
    setImg(null);
    emit();
  }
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
      <div ref={wrapRef} className="relative">
        <div
          ref={ref}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          onInput={() => {
            emit();
            measure();
          }}
          onBlur={emit}
          onPaste={onPaste}
          onClick={(e) => setImg(e.target instanceof HTMLImageElement ? e.target : null)}
          style={{ minHeight, maxWidth: EMAIL_WIDTH + 24 }}
          className="prose-email px-3 py-2 text-sm text-[#101828] outline-none [&_a]:text-[#175CD3] [&_a]:underline [&_img]:my-2 [&_img]:max-w-full [&_img]:cursor-pointer [&_img]:rounded [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-5"
        />
        {img && box && (
          <>
            <div className="pointer-events-none absolute rounded border-2 border-[#FF2B00]" style={{ top: box.top, left: box.left, width: box.width, height: box.height }}>
              <span
                onPointerDown={startDrag}
                title="Arraste pra mudar o tamanho"
                className="pointer-events-auto absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-sm border-2 border-white bg-[#FF2B00] shadow"
              />
            </div>
            <div
              className="absolute z-10 flex flex-wrap items-center gap-1 rounded-lg border border-[#EAECF0] bg-white p-1 shadow-md"
              style={{ top: box.top + box.height + 8, left: box.left }}
              onMouseDown={(e) => e.preventDefault()}
            >
              {SIZES.map(([label, px]) => (
                <button key={label} type="button" onClick={() => setWidth(px)} className="rounded px-2 py-1 text-[11px] font-medium text-[#344054] hover:bg-[#F2F4F7]">
                  {label}
                </button>
              ))}
              <button type="button" onClick={() => setWidth(null)} className="rounded px-2 py-1 text-[11px] font-medium text-[#344054] hover:bg-[#F2F4F7]">
                Original
              </button>
              <span className="px-1 text-[11px] text-[#98A2B3]">{Math.round(box.width)} px</span>
              <button type="button" onClick={removeImage} title="Tirar imagem" aria-label="Tirar imagem" className="rounded p-1 text-[#B42318] hover:bg-[#FEF3F2]">
                <Trash2 size={13} />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
