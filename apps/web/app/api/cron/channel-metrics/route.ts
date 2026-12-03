import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { snapshotChannels } from "@/lib/channel-metrics";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/** Foto diária dos canais orgânicos dos clientes (aba Desempenho). vercel.json: 05:00 de Brasília. */
function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const a = Buffer.from(request.headers.get("authorization") ?? "");
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  const results = await snapshotChannels();
  return NextResponse.json({ ok: true, results });
}
