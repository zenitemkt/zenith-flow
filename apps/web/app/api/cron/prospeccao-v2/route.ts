import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runDailyOutreach } from "@/lib/prospecting-v2/outreach";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

/** Rotina diária da Prospecção V2 (Vercel Cron, 9h de Brasília): importa buscas e manda os e-mails do D+3. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const a = Buffer.from(request.headers.get("authorization") ?? "");
  const b = Buffer.from(`Bearer ${secret}`);
  if (!secret || a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  return NextResponse.json({ ok: true, agencies: await runDailyOutreach() });
}
