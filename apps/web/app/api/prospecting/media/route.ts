import { NextResponse } from "next/server";
import { requireSessionAndMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { buildProspectMediaKey, putProspectMedia } from "@/lib/prospecting/media-server";
import { prospectMediaPath } from "@/lib/prospecting/templates";

/** Vercel aceita ~4,5MB no corpo; imagens são reduzidas no navegador antes de subir. */
const MAX_BYTES = 4 * 1024 * 1024;
const ALLOWED = /^(image\/(jpeg|png|webp|gif)|application\/pdf|application\/vnd\.openxmlformats-officedocument\.[a-z.]+|application\/msword|application\/vnd\.ms-(excel|powerpoint)|text\/plain)$/;

/** Sobe imagem (WhatsApp / corpo do e-mail) ou anexo de e-mail dos modelos da prospecção. */
export async function POST(request: Request) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership || isClientRole(membership.role)) return NextResponse.json({ error: "Acesso restrito à equipe." }, { status: 403 });
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || !(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Envie um arquivo." }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "Arquivo acima de 4MB. Comprima ou mande um link." }, { status: 413 });
  if (!ALLOWED.test(file.type)) return NextResponse.json({ error: "Tipo de arquivo não aceito. Use imagem, PDF ou documento do Office." }, { status: 400 });
  const key = buildProspectMediaKey(membership.agencyId, file.name);
  try {
    await putProspectMedia(key, new Uint8Array(await file.arrayBuffer()), file.type);
  } catch (error) {
    console.error("[prospect-media] falha ao gravar no R2", error);
    return NextResponse.json({ error: `Não foi possível guardar "${file.name}". Tente de novo.` }, { status: 502 });
  }
  return NextResponse.json({ key, fileName: file.name, contentType: file.type, sizeBytes: file.size, url: prospectMediaPath(key) });
}
