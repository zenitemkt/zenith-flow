import { NextResponse } from "next/server";
import { prisma, type SocialPlatform } from "@zenite-mkt/db";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { canSeeClient } from "@/lib/client-access";
import { cleanQueue, loadQueues, nextQueueSlots } from "@/lib/posting-queue";

/**
 * Fila por horários fixos do cliente.
 * GET ?platforms=INSTAGRAM,FACEBOOK&count=1 → { queues, next: { [rede]: ISO[] } } (só redes com fila cadastrada)
 * PUT { queues: [{ platform, weekdays, times }] } → salva; rede sem dia ou sem hora some da fila.
 */
const PLATFORMS: SocialPlatform[] = ["INSTAGRAM", "FACEBOOK", "LINKEDIN", "YOUTUBE", "TIKTOK", "GOOGLE_BUSINESS"];

async function guard(clientId: string) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const membership = await getCurrentMembership(session.user.id);
  if (!membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { agencyId: true } });
  if (!client || client.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, clientId))) return NextResponse.json({ error: "Cliente não encontrado." }, { status: 404 });
  return null;
}

async function snapshot(clientId: string, platforms?: SocialPlatform[], count = 1) {
  const [queues, next] = await Promise.all([loadQueues(clientId), nextQueueSlots(clientId, platforms, count)]);
  return { queues, next: Object.fromEntries(Object.entries(next).map(([p, slots]) => [p, slots!.map((d) => d.toISOString())])) };
}

export async function GET(request: Request, { params }: { params: { id: string } }) {
  const denied = await guard(params.id);
  if (denied) return denied;
  const url = new URL(request.url);
  const platforms = url.searchParams.get("platforms")?.split(",").filter((p): p is SocialPlatform => PLATFORMS.includes(p as SocialPlatform));
  const count = Math.min(10, Math.max(1, Number(url.searchParams.get("count")) || 1));
  return NextResponse.json(await snapshot(params.id, platforms, count));
}

export async function PUT(request: Request, { params }: { params: { id: string } }) {
  const denied = await guard(params.id);
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as { queues?: { platform?: string; weekdays?: unknown; times?: unknown }[] } | null;
  if (!Array.isArray(body?.queues)) return NextResponse.json({ error: "Envie a lista de filas." }, { status: 400 });
  for (const q of body.queues) {
    if (!PLATFORMS.includes(q.platform as SocialPlatform)) continue;
    const platform = q.platform as SocialPlatform;
    const { weekdays, times } = cleanQueue(q.weekdays, q.times);
    if (!weekdays.length || !times.length) {
      await prisma.postingQueue.deleteMany({ where: { clientId: params.id, platform } });
    } else {
      await prisma.postingQueue.upsert({
        where: { clientId_platform: { clientId: params.id, platform } },
        create: { clientId: params.id, platform, weekdays, times },
        update: { weekdays, times },
      });
    }
  }
  return NextResponse.json(await snapshot(params.id, undefined, 5));
}
