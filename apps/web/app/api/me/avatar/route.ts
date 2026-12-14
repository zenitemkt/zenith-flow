import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { getServerSession } from "@/lib/session";
import { deleteImage, redirectToImage, uploadImage } from "@/lib/profile-images";

async function me() {
  const session = await getServerSession();
  if (!session) return null;
  return prisma.user.findUnique({ where: { id: session.user.id }, select: { id: true, avatarKey: true } });
}

export async function GET(request: Request) {
  const user = await me();
  if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  return redirectToImage(user.avatarKey, request);
}

export async function POST(request: Request) {
  const user = await me();
  if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const up = await uploadImage(request, `users/${user.id}/avatar`);
  if ("error" in up) return up.error;
  await prisma.user.update({ where: { id: user.id }, data: { avatarKey: up.key } });
  await deleteImage(user.avatarKey);
  return NextResponse.json({ ok: true });
}

export async function DELETE() {
  const user = await me();
  if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  await prisma.user.update({ where: { id: user.id }, data: { avatarKey: null } });
  await deleteImage(user.avatarKey);
  return NextResponse.json({ ok: true });
}
