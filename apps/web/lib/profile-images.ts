import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { r2, R2_BUCKET } from "@/lib/r2";
import { CLIENT_IMAGE_MAX_BYTES, CLIENT_IMAGE_TYPES } from "@/lib/clients";

/** Link estável da imagem: o bucket é privado, então redireciona pra URL assinada gerada na hora. */
export async function redirectToImage(key: string | null, request: Request) {
  if (!key) return NextResponse.json({ error: "Imagem não encontrada." }, { status: 404 });
  if (key.startsWith("public:")) return NextResponse.redirect(new URL(key.slice(7), request.url));
  const url = await getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn: 300 });
  return NextResponse.redirect(url);
}

/** Recebe o arquivo do formulário, sobe pro R2 e devolve a chave (ou um erro pronto pra devolver). */
export async function uploadImage(request: Request, prefix: string): Promise<{ key: string } | { error: NextResponse }> {
  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");
  if (!file || !(file instanceof File) || file.size === 0) return { error: NextResponse.json({ error: "Envie uma imagem." }, { status: 400 }) };
  if (!CLIENT_IMAGE_TYPES.includes(file.type)) return { error: NextResponse.json({ error: "Use uma imagem PNG, JPG, WEBP ou GIF." }, { status: 400 }) };
  if (file.size > CLIENT_IMAGE_MAX_BYTES) return { error: NextResponse.json({ error: "A imagem passa de 5MB." }, { status: 400 }) };
  const key = `${prefix}-${randomUUID()}`;
  await r2.send(new PutObjectCommand({ Bucket: R2_BUCKET, Key: key, Body: new Uint8Array(await file.arrayBuffer()), ContentType: file.type }));
  return { key };
}

export async function deleteImage(key: string | null) {
  if (key && !key.startsWith("public:")) await r2.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: key })).catch(() => undefined);
}

/** URL usada no menu (muda quando a imagem muda, pra não ficar presa no cache). */
export const imageUrl = (path: string, key: string | null | undefined) => (key ? `${path}?v=${encodeURIComponent(key.slice(-10))}` : null);
