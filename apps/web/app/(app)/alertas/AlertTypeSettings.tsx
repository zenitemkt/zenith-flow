"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface AlertType {
  id: string;
  category: string;
  label: string;
  description: string;
  canNotify: boolean;
}

const GROUP_LABEL: Record<string, string> = {
  COMMERCIAL: "Comercial",
  SITE: "Site",
  TRACKING: "Traqueamento",
  BLOG: "Blog",
  SOCIAL: "Redes sociais",
  AUTOMATION: "Automações",
  INTEGRATION: "Integrações",
};

/** Liga/desliga cada tipo de alerta. Desligado: não cria alerta novo e some do sino e da lista. */
export function AlertTypeSettings({ types, initialDisabled, initialNotify, initialNotifyEmail, initialEmails, adminEmails }: { types: AlertType[]; initialDisabled: string[]; initialNotify: string[]; initialNotifyEmail: string[]; initialEmails: string[]; adminEmails: string[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [disabled, setDisabled] = useState<Set<string>>(new Set(initialDisabled));
  const [notify, setNotify] = useState<Set<string>>(new Set(initialNotify));
  const [notifyEmail, setNotifyEmail] = useState<Set<string>>(new Set(initialNotifyEmail));
  const [saving, setSaving] = useState(false);
  const [emailsText, setEmailsText] = useState(initialEmails.join(", "));
  const [emailsSaved, setEmailsSaved] = useState(initialEmails);
  const [emailsMsg, setEmailsMsg] = useState("");
  const [error, setError] = useState("");

  async function toggle(id: string) {
    const next = new Set(disabled);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setDisabled(next);
    setSaving(true);
    setError("");
    const response = await fetch("/api/system-alerts/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ disabledTypes: Array.from(next) }) });
    setSaving(false);
    if (!response.ok) {
      setDisabled(disabled);
      setError("Não consegui salvar. Tente de novo.");
      return;
    }
    router.refresh();
  }

  async function toggleNotify(channel: "whatsapp" | "email", id: string) {
    const current = channel === "whatsapp" ? notify : notifyEmail;
    const set = channel === "whatsapp" ? setNotify : setNotifyEmail;
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    set(next);
    setSaving(true);
    setError("");
    const field = channel === "whatsapp" ? "notifyTypes" : "notifyEmailTypes";
    const response = await fetch("/api/system-alerts/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [field]: Array.from(next) }) });
    setSaving(false);
    if (!response.ok) {
      set(current);
      setError("Não consegui salvar. Tente de novo.");
    }
  }

  async function saveEmails() {
    const list = emailsText.split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean);
    setSaving(true);
    setEmailsMsg("");
    const response = await fetch("/api/system-alerts/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ alertEmails: list }) });
    setSaving(false);
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      setEmailsMsg(data?.error ?? "Não consegui salvar. Tente de novo.");
      return;
    }
    setEmailsSaved(list.map((e) => e.toLowerCase()));
    setEmailsText(list.map((e) => e.toLowerCase()).join(", "));
    setEmailsMsg("Salvo.");
  }

  const active = types.filter((t) => t.canNotify && !disabled.has(t.id));
  const waCount = active.filter((t) => notify.has(t.id)).length;
  const emailCount = active.filter((t) => notifyEmail.has(t.id)).length;
  const groups = Array.from(new Set(types.map((t) => t.category)));

  return (
    <section className="rounded-xl border border-[#E4E7EC] bg-white">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between px-4 py-3 text-left">
        <span>
          <span className="block text-sm font-semibold text-[#101828]">Tipos de alerta</span>
          <span className="text-xs text-[#667085]">
            {disabled.size ? `${types.length - disabled.size} ligados, ${disabled.size} desligado(s)` : "Todos ligados"}
            {` · ${waCount} avisa(m) no WhatsApp, ${emailCount} por e-mail`}
            {saving ? " · salvando…" : ""}
          </span>
        </span>
        <span className="text-xs font-medium text-[#FF2B00]">{open ? "Recolher" : "Configurar"}</span>
      </button>
      {open && (
        <div className="border-t border-[#EEF0F3] px-4 py-3">
          <p className="mb-3 text-xs text-[#667085]">Tipo desligado não gera alerta novo e some do sino e desta lista. Ao religar, os alertas voltam a aparecer.</p>
          <p className="mb-3 text-xs text-[#667085]">
            <strong className="text-[#101828]">Avisar fora do portal</strong>: quando um alerta desse tipo abre, os sócios recebem no WhatsApp (mesmo canal da Milena) e/ou os administradores por e-mail, conforme o que estiver marcado. Só avisa ao abrir, não a cada repetição. Deixe marcado só o que é crítico.
          </p>
          <div className="mb-4 rounded-lg border border-[#EEF0F3] px-3 py-2.5">
            <label htmlFor="alert-emails" className="block text-sm font-medium text-[#101828]">E-mails que recebem os alertas</label>
            <p className="mb-2 text-xs text-[#667085]">
              Separe por vírgula. Vazio: vão para os administradores ativos
              {adminEmails.length ? ` (${adminEmails.join(", ")})` : ""}.
            </p>
            <div className="flex flex-wrap gap-2">
              <input
                id="alert-emails"
                value={emailsText}
                onChange={(e) => setEmailsText(e.target.value)}
                placeholder="voce@empresa.com.br, socio@empresa.com.br"
                className="min-w-0 flex-1 rounded-lg border border-[#D0D5DD] px-3 py-1.5 text-sm text-[#101828]"
              />
              <button type="button" onClick={saveEmails} disabled={saving} className="rounded-lg bg-[#FF2B00] px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60">
                Salvar
              </button>
            </div>
            <p className="mt-1.5 text-xs text-[#667085]">
              {emailsMsg ? `${emailsMsg} ` : ""}
              Recebendo agora: {(emailsSaved.length ? emailsSaved : adminEmails).join(", ") || "ninguém (sem administrador ativo)"}
            </p>
          </div>
          {error && <p className="mb-2 text-xs text-[#B42318]">{error}</p>}
          <div className="grid gap-4 md:grid-cols-2">
            {groups.map((g) => (
              <div key={g}>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#98A2B3]">{GROUP_LABEL[g] ?? g}</p>
                <ul className="space-y-1.5">
                  {types
                    .filter((t) => t.category === g)
                    .map((t) => {
                      const on = !disabled.has(t.id);
                      return (
                        <li key={t.id} className="flex items-start justify-between gap-3 rounded-lg border border-[#EEF0F3] px-3 py-2">
                          <span>
                            <span className="block text-sm font-medium text-[#101828]">{t.label}</span>
                            <span className="text-xs text-[#667085]">{t.description}</span>
                            {t.canNotify && on && (
                              <span className="mt-1.5 flex flex-wrap items-center gap-3 text-xs font-medium text-[#344054]">
                                <span className="text-[#667085]">Avisar:</span>
                                <label className="flex cursor-pointer items-center gap-1.5">
                                  <input type="checkbox" checked={notify.has(t.id)} disabled={saving} onChange={() => toggleNotify("whatsapp", t.id)} className="h-3.5 w-3.5 accent-[#FF2B00]" />
                                  WhatsApp
                                </label>
                                <label className="flex cursor-pointer items-center gap-1.5">
                                  <input type="checkbox" checked={notifyEmail.has(t.id)} disabled={saving} onChange={() => toggleNotify("email", t.id)} className="h-3.5 w-3.5 accent-[#FF2B00]" />
                                  E-mail
                                </label>
                              </span>
                            )}
                          </span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={on}
                            aria-label={`${on ? "Desligar" : "Ligar"} ${t.label}`}
                            disabled={saving}
                            onClick={() => toggle(t.id)}
                            className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition ${on ? "bg-[#12B76A]" : "bg-[#D0D5DD]"} disabled:opacity-60`}
                          >
                            <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition ${on ? "left-[18px]" : "left-0.5"}`} />
                          </button>
                        </li>
                      );
                    })}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
