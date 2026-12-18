import { NextResponse } from "next/server";
import { readTikTokMediaProxy } from "@/lib/tiktok-social";

/** Repassa a foto para o TikTok baixar de um domínio verificado. Só abre com a assinatura gerada na publicação. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const source = readTikTokMediaProxy(url.searchParams.get("u"), url.searchParams.get("s"));
  if (!source) return NextResponse.json({ error: "Link inválido." }, { status: 403 });
  const upstream = await fetch(source, { cache: "no-store" });
  if (!upstream.ok || !upstream.body) return NextResponse.json({ error: "Arquivo indisponível." }, { status: 404 });
  return new Response(upstream.body, {
    headers: {
      "content-type": upstream.headers.get("content-type") ?? "image/jpeg",
      ...(upstream.headers.get("content-length") ? { "content-length": upstream.headers.get("content-length")! } : {}),
      "cache-control": "private, no-store",
    },
  });
}
