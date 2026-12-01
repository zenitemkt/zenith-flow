import { randomUUID } from "node:crypto";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { r2, R2_BUCKET } from "@/lib/r2";

/**
 * Server-only. Imagens e anexos dos modelos da prospecção (R2, bucket privado). A chave leva um UUID,
 * então só quem recebeu o link acha o arquivo: é o que permite a imagem aparecer no e-mail do destinatário.
 */
const KEY_RE = /^[A-Za-z0-9_-]{1,64}\/prospecting\/[0-9a-f-]{36}-[A-Za-z0-9._-]{1,80}$/;

export const isProspectMediaKey = (key: string) => KEY_RE.test(key);

export function buildProspectMediaKey(agencyId: string, fileName: string): string {
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80) || "arquivo";
  return `${agencyId}/prospecting/${randomUUID()}-${safeName}`;
}

export async function putProspectMedia(key: string, body: Uint8Array, contentType: string): Promise<void> {
  await r2.send(new PutObjectCommand({ Bucket: R2_BUCKET, Key: key, Body: body, ContentType: contentType }));
}

export async function getProspectMedia(key: string): Promise<{ body: Uint8Array; contentType: string } | null> {
  const object = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: key })).catch(() => null);
  if (!object?.Body) return null;
  return { body: await object.Body.transformToByteArray(), contentType: object.ContentType ?? "application/octet-stream" };
}

/** Link temporário pro Resend baixar o anexo na hora do envio. */
export async function signProspectMediaRead(key: string, expiresInSeconds = 3600): Promise<string> {
  return getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn: expiresInSeconds });
}
