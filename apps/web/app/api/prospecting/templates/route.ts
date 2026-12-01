import { NextResponse } from "next/server";
import { requireSessionAndMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { Prisma, prisma } from "@zenite-mkt/db";
import { parseTemplateInput, toTemplateData, type TemplateChannel } from "@/lib/prospecting/templates";

const channelOf = (v: unknown): TemplateChannel | null => (v === "whatsapp" || v === "email" ? v : null);
const json = <T extends { attachments: unknown }>(data: T) => ({ ...data, attachments: data.attachments as Prisma.InputJsonValue });
const duplicate = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/** Salva um modelo novo (disquete). */
export async function POST(request: Request) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const channel = channelOf(body?.channel);
  if (!channel) return NextResponse.json({ error: "Canal inválido." }, { status: 400 });
  const parsed = parseTemplateInput(channel, body?.template, membership.agencyId);
  if ("error" in parsed) return NextResponse.json(parsed, { status: 400 });
  try {
    const row = await prisma.prospectTemplate.create({ data: { agencyId: membership.agencyId, channel, createdById: session.user.id, ...json(parsed.data) } });
    await prisma.auditLog.create({ data: { agencyId: membership.agencyId, actorUserId: session.user.id, actorType: "user", action: "prospect.template.created", resourceType: "prospect_template", resourceId: row.id, metadata: { channel, name: row.name } } });
    return NextResponse.json({ template: toTemplateData(row) });
  } catch (e) {
    if (duplicate(e)) return NextResponse.json({ error: "Já existe um modelo com esse nome." }, { status: 409 });
    throw e;
  }
}
