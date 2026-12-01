import { NextResponse } from "next/server";
import { requireSessionAndMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { Prisma, prisma } from "@zenite-mkt/db";
import { parseTemplateInput, toTemplateData, type TemplateChannel } from "@/lib/prospecting/templates";

const channelOf = (v: unknown): TemplateChannel | null => (v === "whatsapp" || v === "email" ? v : null);
const json = <T extends { attachments: unknown }>(data: T) => ({ ...data, attachments: data.attachments as Prisma.InputJsonValue });
const duplicate = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

async function own(agencyId: string, id: string) {
  return prisma.prospectTemplate.findFirst({ where: { id, agencyId } });
}

/** Atualiza um modelo salvo. */
export async function PUT(request: Request, { params }: { params: { id: string } }) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe." }, { status: 403 });
  const current = await own(membership.agencyId, params.id);
  if (!current) return NextResponse.json({ error: "Modelo não encontrado." }, { status: 404 });
  const body = await request.json().catch(() => null);
  const parsed = parseTemplateInput(channelOf(current.channel) ?? "whatsapp", body?.template, membership.agencyId);
  if ("error" in parsed) return NextResponse.json(parsed, { status: 400 });
  try {
    const row = await prisma.prospectTemplate.update({ where: { id: current.id }, data: json(parsed.data) });
    await prisma.auditLog.create({ data: { agencyId: membership.agencyId, actorUserId: session.user.id, actorType: "user", action: "prospect.template.updated", resourceType: "prospect_template", resourceId: row.id, metadata: { channel: row.channel, name: row.name } } });
    return NextResponse.json({ template: toTemplateData(row) });
  } catch (e) {
    if (duplicate(e)) return NextResponse.json({ error: "Já existe um modelo com esse nome." }, { status: 409 });
    throw e;
  }
}

export async function DELETE(_request: Request, { params }: { params: { id: string } }) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe." }, { status: 403 });
  const current = await own(membership.agencyId, params.id);
  if (!current) return NextResponse.json({ error: "Modelo não encontrado." }, { status: 404 });
  await prisma.prospectTemplate.delete({ where: { id: current.id } });
  await prisma.auditLog.create({ data: { agencyId: membership.agencyId, actorUserId: session.user.id, actorType: "user", action: "prospect.template.deleted", resourceType: "prospect_template", resourceId: current.id, metadata: { channel: current.channel, name: current.name } } });
  return NextResponse.json({ ok: true });
}
