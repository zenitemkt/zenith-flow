import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { canManageTeam } from "@/lib/rbac";
import { deleteImage, redirectToImage, uploadImage } from "@/lib/profile-images";

async function load(admin: boolean) {
  const session = await getServerSession();
  if (!session) return { error: NextResponse.json({ error: "Não autenticado." }, { status: 401 }) } as const;
  const membership = await getCurrentMembership(session.user.id);
  if (!membership) return { error: NextResponse.json({ error: "Você não pertence a uma agência." }, { status: 403 }) } as const;
  if (admin && !canManageTeam(membership.role)) return { error: NextResponse.json({ error: "Só admin pode alterar a agência." }, { status: 403 }) } as const;
  const agency = await prisma.agency.findUnique({ where: { id: membership.agencyId }, select: { id: true, logoKey: true } });
  return { agency: agency! } as const;
}

export async function GET(request: Request) {
  const l = await load(false);
  if ("error" in l) return l.error;
  return redirectToImage(l.agency.logoKey, request);
}

/** Envia arquivo (form-data) ou `{ preset: "zenite" }` pro símbolo da Zenite que já está no site. */
export async function POST(request: Request) {
  const l = await load(true);
  if ("error" in l) return l.error;
  let key: string;
  if (request.headers.get("content-type")?.includes("application/json")) {
    const body = await request.json().catch(() => null);
    if (body?.preset !== "zenite") return NextResponse.json({ error: "Imagem pronta inválida." }, { status: 400 });
    key = "public:/logo-z.svg";
  } else {
    const up = await uploadImage(request, `${l.agency.id}/agency/logo`);
    if ("error" in up) return up.error;
    key = up.key;
  }
  await prisma.agency.update({ where: { id: l.agency.id }, data: { logoKey: key } });
  await deleteImage(l.agency.logoKey);
  return NextResponse.json({ ok: true });
}

export async function DELETE() {
  const l = await load(true);
  if ("error" in l) return l.error;
  await prisma.agency.update({ where: { id: l.agency.id }, data: { logoKey: null } });
  await deleteImage(l.agency.logoKey);
  return NextResponse.json({ ok: true });
}
