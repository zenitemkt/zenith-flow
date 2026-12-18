"use client";

import { Suspense, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";

/**
 * Conexão de contas (Meta, LinkedIn, YouTube, TikTok, Google) numa janela separada.
 * O botão abre a autorização numa janela e marca um cookie curto. Quando o fluxo volta
 * ao sistema com o resultado (?social=, ?meta=, ?googleBusiness=), a janela avisa a aba
 * principal por BroadcastChannel e se fecha; a aba principal abre o resultado.
 * (BroadcastChannel em vez de window.opener: as telas de login do Google e da Meta
 * cortam o vínculo com a aba que abriu a janela.)
 */
const COOKIE = "zf_oauth_popup";
const CHANNEL = "zf-oauth";
const RESULT_PARAMS = ["social", "meta", "googleBusiness"];
const STEPS = new Set(["choose", "choose_account"]); // ainda falta escolher a conta: segue na janela
let completing = false; // esta janela é a de conexão terminando: não reage ao próprio aviso

export function OAuthPopupLink({ href, className, style, children }: { href: string; className?: string; style?: CSSProperties; children: ReactNode }) {
  return (
    <a
      href={href}
      className={className}
      style={style}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        const w = 600;
        const h = 760;
        const left = Math.max(0, window.screenX + (window.outerWidth - w) / 2);
        const top = Math.max(0, window.screenY + (window.outerHeight - h) / 2);
        const popup = window.open(href, "zf-oauth", `width=${w},height=${h},left=${left},top=${top}`);
        if (!popup) return; // janela bloqueada: segue o link na própria aba
        e.preventDefault();
        document.cookie = `${COOKIE}=1; path=/; max-age=900; samesite=lax`;
        popup.focus();
      }}
    >
      {children}
    </a>
  );
}

function Bridge() {
  const params = useSearchParams();
  const [done, setDone] = useState(false);

  // Aba principal: recebe o resultado da janela e mostra.
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event: MessageEvent<{ path?: string }>) => {
      if (completing) return;
      const path = event.data?.path;
      // Recarrega a página inteira com o resultado (mesmo caminho do fluxo sem janela).
      if (typeof path === "string" && path.startsWith("/") && !path.startsWith("//")) window.location.assign(path);
    };
    return () => channel.close();
  }, []);

  // Janela de conexão: chegou ao resultado, avisa e fecha.
  useEffect(() => {
    if (!document.cookie.split("; ").includes(`${COOKIE}=1`)) return;
    const result = RESULT_PARAMS.map((p) => params.get(p)).find(Boolean);
    if (!result || STEPS.has(result)) return;
    document.cookie = `${COOKIE}=; path=/; max-age=0`;
    completing = true;
    const path = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    try {
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel(CHANNEL);
        channel.postMessage({ path });
        channel.close();
      }
      window.close();
    } catch {
      // sem aviso: a pessoa fecha e atualiza a tela
    }
    const t = setTimeout(() => setDone(true), 400); // o navegador não deixou fechar
    return () => clearTimeout(t);
  }, [params]);

  if (!done) return null;
  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 p-6">
      <div className="max-w-sm rounded-xl bg-white p-5 text-center text-sm text-[#101828]">
        <p className="font-semibold">Pronto, conexão concluída.</p>
        <p className="mt-1 text-[#667085]">Pode fechar esta janela. O resultado já aparece na tela do sistema.</p>
        <button type="button" onClick={() => window.close()} className="mt-3 h-9 rounded-lg bg-[#101828] px-4 font-semibold text-white">
          Fechar
        </button>
      </div>
    </div>
  );
}

export function OAuthPopupBridge() {
  return (
    <Suspense fallback={null}>
      <Bridge />
    </Suspense>
  );
}
