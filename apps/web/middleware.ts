import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

const PUBLIC_PATH_PREFIXES = [
  "/login",
  "/presets/",
  "/signup",
  "/esqueci-senha",
  "/redefinir-senha",
  "/convite",
  // Autocadastro de cliente (link com token, aprovado por admin depois).
  "/cadastro",
  "/api/cadastro",
  // Sócio autoriza o próprio LinkedIn por link de convite (sem login no portal).
  "/api/social/linkedin/member/start",
  "/api/integrations/linkedin/oauth/callback",
  "/aprovar",
  "/pesquisa",
  "/pesquisa-interna",
  "/proposta",
  // Política de privacidade: URL cadastrada no app da Meta, precisa abrir sem login.
  "/privacidade",
  "/api/auth",
  "/api/approvals",
  "/api/public/survey",
  "/api/public/enps",
  "/api/public/proposals",
  "/api/collect",
  "/api/v1/integrations/site-leads",
  "/api/public/blog-views",
  "/api/public/tiktok-media",
  // "Sair da lista" dos e-mails de prospecção: quem recebe não tem login.
  "/api/public/prospect-optout",
  // Imagens e anexos dos modelos de prospecção: abrem na caixa de e-mail de quem recebe (chave com UUID).
  "/api/public/prospect-media",
  // Respostas aos e-mails de prospecção (webhook do Resend, protegido pela assinatura Svix na rota).
  "/api/public/prospect-inbound",
  // "Sair da lista" dos e-mails da Prospecção V2 (mesmo motivo do link da V1).
  "/api/public/outreach-optout",
  // Rotina diária da prospecção: chamada pelo Vercel Cron, protegida por CRON_SECRET na própria rota.
  "/api/cron/prospeccao",
  "/api/cron/prospeccao-v2",
  // Checagem diária do webhook do Asaas (Vercel Cron, CRON_SECRET na rota).
  "/api/cron/asaas-health",
  // Foto diária dos canais (aba Desempenho): Vercel Cron, CRON_SECRET na rota.
  "/api/cron/channel-metrics",
  // Agendador de redes: chamado pelo cron externo, protegido por CRON_SECRET na própria rota.
  "/api/cron/social-publish",
  "/api/cron/site-monitor",
  "/api/cron/meta-sync",
  "/api/cron/competitors-sync",
  // Mini-chat de Instagram: chamado pela Meta (webhook) e por quem clica no botão da DM, nunca com cookie de
  // sessão. Webhook protegido por assinatura (x-hub-signature-256) + verify token no handshake, não por login.
  "/api/instagram/webhook",
  "/api/assistant/webhook",
  // Asaas (cobranças da Milena): protegido pelo token asaas-access-token, não por login.
  "/api/assistant/asaas",
  // Checkout público do START (link mandado pela Milena), token aleatório na URL.
  "/checkout",
  "/api/checkout",
  "/api/meta/leads/webhook",
  "/api/assistant/process",
  "/api/instagram/click",
  // Autenticação própria por chave (x-draft-agent-key, timingSafeEqual) pra
  // além do cookie de sessão — o agente externo (rotina agendada) não tem
  // cookie, então precisa passar pelo middleware antes de chegar na checagem
  // dupla da própria rota. Ver lib/content-automation-auth.ts.
  "/api/admin/agent-rules",
  "/api/admin/blog-drafts",
  // Pedidos de artigo extraordinário: a rotina usa next e fail com a chave do agente; as demais exigem sessão na própria rota.
  "/api/admin/blog-requests",
  "/api/admin/caption-requests",
  "/api/admin/search-console/queries",
];

function isPublicPath(pathname: string): boolean {
  // A extensão não tem cookie de sessão; esta rota usa bearer token próprio da agência.
  if (/^\/api\/competitors\/[^/]+\/ads$/.test(pathname)) return true;
  return PUBLIC_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * portal.hubzenite.com.br serve o mesmo deploy que o domínio principal, sem
 * restrição de rota por host (pedido do Kevin, 2026-09-24 — reverte a
 * restrição anterior, que forçava equipe interna a sair pro domínio
 * principal e logar de novo lá). Quem entra por qualquer um dos dois
 * domínios cai no mesmo roteamento por papel que já existe em
 * `(app)/layout.tsx` (cliente → /portal) e `/portal/layout.tsx` (equipe →
 * /) — nenhuma lógica nova precisou entrar aqui, só parou de restringir o
 * host. Ver docs/DECISIONS.md.
 *
 * Checagem leve de cookie (sem hit no banco) — a validação completa da sessão
 * acontece nas páginas/route handlers via auth.api.getSession (seção 7.2 do
 * manual: o backend nunca confia apenas no que o cliente afirma).
 */
export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (!isPublicPath(pathname)) {
    const sessionCookie = getSessionCookie(request);
    if (!sessionCookie) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("next", pathname);
      return NextResponse.redirect(loginUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|logo-z.svg).*)"],
};
