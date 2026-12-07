import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { parseSignupForm } from "@/lib/client-signup";
import { loadAssistant } from "@/lib/assistant/agent";
import { notifyPartners } from "@/lib/assistant/notify";

export async function POST(request: Request, { params }: { params: { token: string } }) {
  const signup = await prisma.clientSignup.findUnique({ where: { token: params.token } });
  if (!signup) return NextResponse.json({ error: "Link inválido." }, { status: 404 });
  if (signup.status === "approved" || signup.status === "rejected") return NextResponse.json({ error: "Este cadastro já foi analisado pela equipe." }, { status: 409 });
  const parsed = parseSignupForm(await request.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const first = signup.status === "open";
  await prisma.clientSignup.update({ where: { id: signup.id }, data: { form: parsed.form as never, status: "submitted", submittedAt: new Date() } });
  if (first) {
    const { config } = await loadAssistant(signup.agencyId).catch(() => ({ config: null }));
    if (config) await notifyPartners(config, `📝 Autocadastro recebido: ${parsed.form.company} (${parsed.form.responsavelNome}). Confiram e aprovem na Carteira de clientes.`).catch(() => false);
  }
  return NextResponse.json({ ok: true });
}
