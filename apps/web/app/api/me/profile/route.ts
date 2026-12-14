import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { getServerSession } from "@/lib/session";

/** Nome do próprio usuário (aparece no menu lateral e nas atribuições). */
export async function PATCH(request: Request) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const body = await request.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name.trim().replace(/\s+/g, " ").slice(0, 80) : "";
  if (name.length < 2) return NextResponse.json({ error: "Informe seu nome." }, { status: 400 });
  await prisma.user.update({ where: { id: session.user.id }, data: { name } });
  return NextResponse.json({ ok: true });
}
