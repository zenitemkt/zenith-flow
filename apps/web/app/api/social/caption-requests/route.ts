import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { requireSessionAndMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { canSeeClient } from "@/lib/client-access";
import { CAPTION_GROUPS, notifyCaptionRoutine, type CaptionGroup, type CaptionInput } from "@/lib/caption-ai";

export const dynamic = "force-dynamic";

/**
 * Pede à rotina da assinatura as legendas das outras redes e/ou 3 títulos do YouTube.
 * POST { clientId, mainGroup, mainCaption, targets, youtubeTitles, format, youtubeTitle?, googleType?, googleCallToAction?, firstComment? } → { id }
 */
export async function POST(request: Request) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const clientId = typeof body?.clientId === "string" ? body.clientId : "";
  const client = clientId
    ? await prisma.client.findUnique({ where: { id: clientId }, select: { id: true, agencyId: true, name: true, socialLinks: true, segment: { select: { name: true } } } })
    : null;
  if (!client || client.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, client.id))) return NextResponse.json({ error: "Cliente não encontrado." }, { status: 404 });

  const isGroup = (v: unknown): v is CaptionGroup => CAPTION_GROUPS.includes(v as CaptionGroup);
  const mainCaption = typeof body?.mainCaption === "string" ? body.mainCaption.trim() : "";
  const mainGroup = isGroup(body?.mainGroup) ? body.mainGroup : "META";
  const targets = Array.isArray(body?.targets) ? [...new Set(body.targets.filter(isGroup))].filter((g) => g !== mainGroup) : [];
  const youtubeTitles = body?.youtubeTitles === true;
  if (mainCaption.length < 20) return NextResponse.json({ error: "Escreva a legenda principal antes (pelo menos uma frase)." }, { status: 400 });
  if (!targets.length && !youtubeTitles) return NextResponse.json({ error: "Nada para escrever: marque outra rede ou o YouTube." }, { status: 400 });

  const links = (client.socialLinks ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 2200) : null);
  const input: CaptionInput = {
    clientName: client.name,
    segment: client.segment?.name ?? null,
    site: str(links.site),
    mainGroup,
    mainCaption: mainCaption.slice(0, 2200),
    targets,
    youtubeTitles,
    format: str(body?.format) ?? "FEED",
    youtubeTitle: str(body?.youtubeTitle),
    googleType: str(body?.googleType),
    googleCallToAction: str(body?.googleCallToAction),
    firstComment: str(body?.firstComment),
  };

  // Um pedido aberto por cliente: clique repetido reaproveita o que já está na fila.
  const open = await prisma.captionRequest.findFirst({ where: { clientId: client.id, status: { in: ["queued", "writing"] }, createdAt: { gte: new Date(Date.now() - 10 * 60_000) } }, select: { id: true } });
  if (open) return NextResponse.json({ error: "Já tem um pedido de legendas deste cliente sendo escrito. Espere ele terminar." }, { status: 409 });

  const created = await prisma.captionRequest.create({ data: { agencyId: membership.agencyId, clientId: client.id, input, createdById: session.user.id } });
  try {
    await notifyCaptionRoutine(created);
  } catch (error) {
    const message = error instanceof Error ? error.message : "falha ao avisar a rotina";
    await prisma.captionRequest.update({ where: { id: created.id }, data: { status: "failed", error: `Não consegui avisar a rotina: ${message}` } });
    return NextResponse.json({ error: `Não consegui avisar a rotina: ${message}` }, { status: 502 });
  }
  return NextResponse.json({ id: created.id });
}
