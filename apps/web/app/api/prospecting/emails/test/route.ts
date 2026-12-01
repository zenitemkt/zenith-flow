import { NextResponse } from "next/server";
import { requireSessionAndMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { sendProspectTestEmail } from "@/lib/prospecting/outreach";
import { DEFAULT_TEMPLATE_ID, parseTemplateInput } from "@/lib/prospecting/templates";

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

/** E-mail de teste: só pro endereço digitado. Não conta no limite e não marca nenhuma empresa. */
export async function POST(request: Request) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const to = typeof body?.to === "string" ? body.to.trim() : "";
  if (!EMAIL_RE.test(to)) return NextResponse.json({ error: "Digite um e-mail válido." }, { status: 400 });
  // Testa o que está no editor, mesmo sem salvar (o nome não importa no teste).
  const parsed = body?.template ? parseTemplateInput("email", { ...body.template, name: "teste" }, membership.agencyId) : null;
  if (parsed && "error" in parsed) return NextResponse.json(parsed, { status: 400 });
  try {
    const result = await sendProspectTestEmail(membership.agencyId, {
      to,
      templateId: typeof body?.templateId === "string" ? body.templateId : null,
      template: parsed ? { ...parsed.data, id: DEFAULT_TEMPLATE_ID, channel: "email" } : null,
      target: body?.target === "owner" ? "owner" : "company",
      step: body?.step === "reminder" ? "reminder" : "first",
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não foi possível enviar o teste." }, { status: 400 });
  }
}
