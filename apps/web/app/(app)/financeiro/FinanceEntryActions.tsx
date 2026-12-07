"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { FinanceEntryStatus, FinanceEntryType } from "@zenite-mkt/db";
import { FINANCE_STATUS_LABELS } from "@/lib/finance";

export function FinanceEntryActions({
  entryId,
  type,
  status,
  options,
  canReverse,
  asaas = false,
  subscription = false,
}: {
  entryId: string;
  type: FinanceEntryType;
  status: FinanceEntryStatus;
  options: FinanceEntryStatus[];
  canReverse: boolean;
  /** Tem cobrança no Asaas: cancelar exclui lá também; liquidar registra lá como recebido por fora. */
  asaas?: boolean;
  /** Mensalidade de assinatura: ao cancelar, pergunta se encerra as próximas também. */
  subscription?: boolean;
}) {
  const router = useRouter();
  const [reversing, setReversing] = useState(false);
  const [reason, setReason] = useState("");
  const [settling, setSettling] = useState(false);
  const [settledDate, setSettledDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function move(toStatus: FinanceEntryStatus, extra?: { settledDate?: string; endSubscription?: boolean }) {
    setError(null);
    setLoading(true);
    const response = await fetch(`/api/finance/entries/${entryId}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ toStatus, ...extra }),
    });
    setLoading(false);
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      setError(body?.error ?? "Não foi possível mudar o status.");
      return;
    }
    setSettling(false);
    router.refresh();
  }

  async function handleSettleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!settledDate) return;
    await move("LIQUIDADO", { settledDate });
  }

  async function handleReverseSubmit(event: FormEvent) {
    event.preventDefault();
    if (!reason.trim()) return;
    setError(null);
    setLoading(true);
    const response = await fetch(`/api/finance/entries/${entryId}/reverse`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: reason.trim() }),
    });
    setLoading(false);
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      setError(body?.error ?? "Não foi possível estornar.");
      return;
    }
    setReversing(false);
    router.refresh();
  }

  if (settling) {
    const label = type === "RECEITA" ? "Data de recebimento" : "Data de pagamento";
    return (
      <form onSubmit={handleSettleSubmit} className="flex flex-col gap-2">
        <label className="text-xs font-medium text-[#344054]" htmlFor={`settle-date-${entryId}`}>
          {label}
        </label>
        <input
          id={`settle-date-${entryId}`}
          type="date"
          autoFocus
          value={settledDate}
          onChange={(e) => setSettledDate(e.target.value)}
          max={new Date().toISOString().slice(0, 10)}
          className="h-8 rounded-md border border-[#D0D5DD] px-2 text-xs outline-none focus:border-[#FF2B00]"
        />
        {asaas && <p className="max-w-[220px] text-xs text-[#667085]">Fica registrado no Asaas como recebido por fora (sem taxa), e a cobrança some do link do cliente.</p>}
        {error && <p className="text-xs font-medium text-[#D94343]">{error}</p>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setSettling(false)}
            className="flex h-7 items-center justify-center rounded-md px-2 text-xs font-medium text-[#475467] hover:bg-[#F6F7FB]"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={loading || !settledDate}
            className="flex h-7 items-center justify-center rounded-md px-2 text-xs font-semibold text-white disabled:opacity-60"
            style={{ backgroundColor: "#FF2B00" }}
          >
            Confirmar
          </button>
        </div>
      </form>
    );
  }

  if (reversing) {
    return (
      <form onSubmit={handleReverseSubmit} className="flex flex-col gap-2">
        <input
          type="text"
          autoFocus
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Motivo do estorno"
          className="h-8 rounded-md border border-[#D0D5DD] px-2 text-xs outline-none focus:border-[#FF2B00]"
        />
        {error && <p className="text-xs font-medium text-[#D94343]">{error}</p>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setReversing(false)}
            className="flex h-7 items-center justify-center rounded-md px-2 text-xs font-medium text-[#475467] hover:bg-[#F6F7FB]"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={loading || !reason.trim()}
            className="flex h-7 items-center justify-center rounded-md px-2 text-xs font-semibold text-white disabled:opacity-60"
            style={{ backgroundColor: "#D94343" }}
          >
            Estornar
          </button>
        </div>
      </form>
    );
  }

  if (options.length === 0 && !canReverse) return null;

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-1.5">
        {options.map((option) => (
          <button
            key={option}
            type="button"
            disabled={loading}
            onClick={() => {
              if (option === "LIQUIDADO") {
                setSettledDate(new Date().toISOString().slice(0, 10));
                setSettling(true);
                return;
              }
              if (option === "CANCELADO" && asaas) {
                if (!window.confirm("Cancelar este lançamento também exclui a cobrança no Asaas (o cliente não consegue mais pagar por ela). Continuar?")) return;
                const endSubscription = subscription && window.confirm("Encerrar também a assinatura? OK = cancela as próximas mensalidades. Cancelar = só este mês.");
                void move(option, { endSubscription });
                return;
              }
              void move(option);
            }}
            className="flex h-7 items-center justify-center rounded-md border border-[#D0D5DD] px-2 text-xs font-medium text-[#344054] hover:bg-[#F6F7FB] disabled:opacity-60"
          >
            {FINANCE_STATUS_LABELS[type][option]}
          </button>
        ))}
        {canReverse && (
          <button
            type="button"
            onClick={() => setReversing(true)}
            className="flex h-7 items-center justify-center rounded-md border border-[#D0D5DD] px-2 text-xs font-medium text-[#B42318] hover:bg-[#FEE4E2]"
          >
            Estornar
          </button>
        )}
      </div>
      {error && <p className="text-xs font-medium text-[#D94343]">{error}</p>}
    </div>
  );
}
