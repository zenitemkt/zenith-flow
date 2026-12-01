"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { alertDialog, confirmDialog } from "@/lib/dialogs";
import { prepareImageForUpload } from "@/lib/content-media-upload";
import { DEFAULT_TEMPLATE_ID, type ProspectTemplateData, type TemplateAttachment, type TemplateChannel } from "@/lib/prospecting/templates";
import { postJson } from "./shared";

/** Sobe imagem/anexo dos modelos (imagem é reduzida antes, como nas artes de conteúdo). */
export async function uploadProspectFile(original: File, { shrinkImage = true } = {}): Promise<TemplateAttachment & { url: string }> {
  const file = shrinkImage && original.type.startsWith("image/") && original.type !== "image/gif" ? await prepareImageForUpload(original) : original;
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/prospecting/media", { method: "POST", body: form });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `Não foi possível enviar "${original.name}".`);
  return body;
}

/**
 * Estado do editor de modelos: qual está selecionado, o rascunho e as ações do disquete
 * (salvar por cima, salvar como novo, excluir). O "Padrão" só vira modelo ao salvar como novo.
 */
export function useTemplateEditor(channel: TemplateChannel, templates: ProspectTemplateData[], initialId: string) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState(initialId);
  const selected = useMemo(() => templates.find((t) => t.id === selectedId) ?? templates[templates.length - 1]!, [templates, selectedId]);
  const [draft, setDraft] = useState<ProspectTemplateData>(selected);
  const [busy, setBusy] = useState(false);
  /** Muda a cada troca de modelo: o editor rico usa como `key` pra recarregar o conteúdo. */
  const [version, setVersion] = useState(0);
  const dirty = JSON.stringify(draft) !== JSON.stringify(selected);
  const isDefault = draft.id === DEFAULT_TEMPLATE_ID;

  async function select(id: string) {
    if (dirty && !(await confirmDialog("As mudanças neste modelo ainda não foram salvas. Trocar mesmo assim?", { title: "Trocar de modelo?" }))) return;
    const next = templates.find((t) => t.id === id) ?? templates[templates.length - 1]!;
    setSelectedId(next.id);
    setDraft(next);
    setVersion((v) => v + 1);
  }

  const update = (patch: Partial<ProspectTemplateData>) => setDraft((d) => ({ ...d, ...patch }));

  async function save(asNew: boolean) {
    if (!draft.name.trim() || (!asNew && isDefault)) asNew = true;
    let name = draft.name.trim();
    if (asNew && (isDefault || templates.some((t) => t.name === name))) name = draft.segment ? draft.segment : `${name} (cópia)`;
    setBusy(true);
    const payload = { ...draft, name };
    const { ok, data } = asNew
      ? await postJson("/api/prospecting/templates", { channel, template: payload })
      : await postJson(`/api/prospecting/templates/${draft.id}`, { template: payload }, "PUT");
    setBusy(false);
    if (!ok) return void alertDialog(String(data?.error ?? "Não foi possível salvar o modelo."), { title: "Não salvou" });
    const saved = data!.template as ProspectTemplateData;
    setSelectedId(saved.id);
    setDraft(saved);
    router.refresh();
  }

  async function remove() {
    if (isDefault) return;
    if (!(await confirmDialog(`Excluir o modelo "${selected.name}"?`, { title: "Excluir modelo?" }))) return;
    setBusy(true);
    const { ok, data } = await postJson(`/api/prospecting/templates/${selected.id}`, {}, "DELETE");
    setBusy(false);
    if (!ok) return void alertDialog(String(data?.error ?? "Não foi possível excluir."), { title: "Não excluiu" });
    const fallback = templates.find((t) => t.id !== selected.id) ?? templates[templates.length - 1]!;
    setSelectedId(fallback.id);
    setDraft(fallback);
    setVersion((v) => v + 1);
    router.refresh();
  }

  return { selected, draft, update, select, save, remove, busy, dirty, isDefault, version };
}
