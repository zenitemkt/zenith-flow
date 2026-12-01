import { getProspectMedia, isProspectMediaKey } from "@/lib/prospecting/media-server";

/**
 * Imagem/anexo dos modelos da prospecção. Público de propósito: a imagem do corpo do e-mail precisa abrir
 * na caixa do destinatário. A chave leva um UUID (ninguém adivinha) e só vale sob `<agência>/prospecting/`.
 */
export async function GET(request: Request) {
  const key = new URL(request.url).searchParams.get("k") ?? "";
  if (!isProspectMediaKey(key)) return new Response("Não encontrado.", { status: 404 });
  const media = await getProspectMedia(key);
  if (!media) return new Response("Não encontrado.", { status: 404 });
  const inline = media.contentType.startsWith("image/");
  // Nome original: depois do "<uuid>-" no fim da chave.
  const fileName = key.slice(key.lastIndexOf("/") + 38);
  return new Response(Buffer.from(media.body), {
    headers: {
      "Content-Type": media.contentType,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${fileName.replace(/"/g, "")}"`,
    },
  });
}
