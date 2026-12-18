import { NextResponse } from "next/server";
import sharp from "sharp";
import { readTikTokMediaProxy } from "@/lib/tiktok-social";

/**
 * Repassa a foto para o TikTok baixar de um domínio verificado. Só abre com a assinatura gerada
 * na publicação. O TikTok aceita só JPG e WEBP: PNG e outros formatos viram JPG aqui.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const source = readTikTokMediaProxy(url.searchParams.get("u"), url.searchParams.get("s"));
  if (!source) return NextResponse.json({ error: "Link inválido." }, { status: 403 });
  const upstream = await fetch(source, { cache: "no-store" });
  if (!upstream.ok || !upstream.body) return NextResponse.json({ error: "Arquivo indisponível." }, { status: 404 });
  const type = upstream.headers.get("content-type") ?? "";
  if (/^image\/(jpeg|webp)/.test(type)) {
    return new Response(upstream.body, {
      headers: {
        "content-type": type,
        ...(upstream.headers.get("content-length") ? { "content-length": upstream.headers.get("content-length")! } : {}),
        "cache-control": "private, no-store",
      },
    });
  }
  const jpg = await sharp(Buffer.from(await upstream.arrayBuffer())).flatten({ background: "#ffffff" }).jpeg({ quality: 92 }).toBuffer();
  return new Response(new Uint8Array(jpg), { headers: { "content-type": "image/jpeg", "content-length": String(jpg.length), "cache-control": "private, no-store" } });
}
