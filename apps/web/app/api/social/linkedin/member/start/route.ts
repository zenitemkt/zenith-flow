import { NextResponse } from "next/server";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { createOAuthState, verifySignedLink } from "@/lib/oauth-state";
import { buildLinkedInMemberAuthorizeUrl } from "@/lib/linkedin-social";

/**
 * Pessoa (sócio) autoriza o próprio perfil do LinkedIn pra ser marcada nos posts da página.
 * Funciona logado na equipe ou por link de convite assinado (?invite=), pro sócio abrir no celular dele.
 */
export async function GET(request: Request) {
  const invite = new URL(request.url).searchParams.get("invite");
  let agencyId = invite ? verifySignedLink(invite, "linkedin-member") : null;
  if (invite && !agencyId) return new NextResponse("Link expirado. Peça um novo para a equipe da Zenite.", { status: 410 });
  if (!agencyId) {
    const session = await getServerSession();
    if (!session) return NextResponse.redirect(new URL("/login", request.url));
    const membership = await getCurrentMembership(session.user.id);
    if (!membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
    agencyId = membership.agencyId;
  }
  return NextResponse.redirect(buildLinkedInMemberAuthorizeUrl(createOAuthState(agencyId, { flow: "linkedin-member" })));
}
