import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { parseFreelancer, teamMembership } from "./shared";

export async function POST(request: Request) {
  const membership = await teamMembership();
  if (!membership) return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  const data = parseFreelancer(await request.json().catch(() => null));
  if (!data.name) return NextResponse.json({ error: "Informe o nome." }, { status: 400 });
  if (!data.city) return NextResponse.json({ error: "Informe a cidade." }, { status: 400 });
  const freelancer = await prisma.freelancer.create({ data: { ...data, name: data.name, agencyId: membership.agencyId } });
  return NextResponse.json({ id: freelancer.id });
}
