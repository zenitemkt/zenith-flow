import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { prisma } from "@zenite-mkt/db";
import { sendPasswordResetEmail, isEmailConfigured } from "./email";

const PORTAL_HOST = process.env.PORTAL_HOST ?? "portal.hubzenite.com.br";
const MAIN_APP_URL = process.env.MAIN_APP_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "https://zenith-flow-one.vercel.app";

export const auth = betterAuth({
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL,
  // Sem isso, o Better Auth só confia na origem derivada de `baseURL` (um
  // único host) — qualquer pedido de login vindo de outro host, como
  // portal.hubzenite.com.br, era rejeitado por checagem de origem (CSRF)
  // antes mesmo de chegar na comparação de senha, e aparecia pro usuário
  // como "e-mail ou senha inválidos" (bug encontrado em 2026-09-24).
  trustedOrigins: [MAIN_APP_URL, `https://${PORTAL_HOST}`],
  emailAndPassword: {
    enabled: true,
    // Senha nova (cadastro, convite, troca) com pelo menos 10 caracteres. Quem já tem senha mais curta segue entrando.
    minPasswordLength: 10,
    // Envio real de e-mail (verificação) fica para a Fase 2 (seção 41.1 do
    // manual). Por ora, contas nascem com emailVerified=false mas já
    // utilizáveis, documentado em docs/STATUS.md.
    requireEmailVerification: false,
    // "Esqueci minha senha" (pedido do Kevin, 2026-09-23) — vale pra equipe
    // interna e Portal do Cliente, mesmo login único (seção 18 do manual).
    // Sem Resend configurado, lança erro explícito em vez de fingir sucesso.
    sendResetPassword: async ({ user, url }) => {
      if (!isEmailConfigured()) {
        throw new Error("Resend não configurado — defina RESEND_API_KEY e RESEND_FROM_EMAIL.");
      }
      await sendPasswordResetEmail({ to: user.email, url, userName: user.name });
    },
    revokeSessionsOnPasswordReset: true,
  },
  // Limite de tentativas guardado no banco: na memória, cada servidor da Vercel contava separado
  // e dava para testar senhas muito além do limite. Login e "esqueci a senha": 5 por minuto por IP.
  rateLimit: {
    enabled: true,
    storage: "database",
    window: 60,
    max: 100,
    customRules: {
      "/sign-in/email": { window: 60, max: 5 },
      "/sign-up/email": { window: 60, max: 5 },
      "/request-password-reset": { window: 60, max: 3 },
      "/forget-password": { window: 60, max: 3 },
      "/reset-password": { window: 60, max: 5 },
    },
  },
  hooks: {
    // Cadastro pelo navegador só com convite pendente para o e-mail (equipe por /convite).
    // Contas criadas pelo próprio servidor (cliente do portal, membro direto) não passam por aqui com request.
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-up/email" || !ctx.request) return;
      const email = typeof ctx.body?.email === "string" ? ctx.body.email.trim().toLowerCase() : "";
      const invite = email
        ? await prisma.membership.findFirst({
            where: { email: { equals: email, mode: "insensitive" }, status: "INVITED", inviteToken: { not: null }, OR: [{ inviteExpiresAt: null }, { inviteExpiresAt: { gt: new Date() } }] },
            select: { id: true },
          })
        : null;
      if (!invite) throw new APIError("FORBIDDEN", { message: "Cadastro só por convite. Peça um convite ao administrador da agência." });
    }),
  },
  session: {
    expiresIn: 60 * 60 * 24 * 30, // 30 dias
    updateAge: 60 * 60 * 24, // renova o cookie 1x por dia de uso
  },
});

export type Session = typeof auth.$Infer.Session;
