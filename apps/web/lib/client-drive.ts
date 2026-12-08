import { prisma } from "@zenite-mkt/db";
import { createDriveFolder, getDriveFile, listDriveChildren, moveDriveFile, setDrivePermission, trashDriveFile } from "@/lib/google-drive";
import { ensureSocialDriveFolders } from "@/lib/social-drive";
import { withAgencyDrive } from "@/lib/drive-auth";
import { SocialDriveNotReady } from "@/lib/social-drive";

/**
 * Pasta de cada cliente no Drive compartilhado (mesmo Drive dos criativos do Gestor):
 * "Clientes (Zenite Flow)/<Cliente>/" com "1 - Aguardando aprovação", "2 - Retrabalho",
 * "3 - Aprovado" e "4 - Publicados". O arquivo nasce em Aguardando e muda de pasta sozinho
 * conforme a aprovação e a publicação. Chamar dentro de `withAgencyDrive`.
 */
export type ClientDriveStage = "awaiting" | "rework" | "approved" | "published";

const driveName = (name: string) => name.replace(/[\\/]+/g, "-").trim().slice(0, 100) || "Cliente";

async function clientsRoot(agencyId: string): Promise<string> {
  const saved = await prisma.driveClientsRoot.findUnique({ where: { agencyId } });
  if (saved) return saved.rootId;
  const creatives = await prisma.adCreativeFolder.findFirst({ where: { agencyId }, orderBy: { createdAt: "asc" } });
  if (!creatives) throw new SocialDriveNotReady("Conecte a pasta do Drive no Gestor de tráfego (aba Criativos) para criar as pastas dos clientes.");
  const parent = (await getDriveFile(creatives.rootFolderId)).parents?.[0] ?? creatives.rootFolderId;
  const root = await createDriveFolder("Clientes (Zenite Flow)", parent);
  await prisma.driveClientsRoot.create({ data: { agencyId, rootId: root.id } });
  return root.id;
}

export async function ensureClientDriveFolders(agencyId: string, clientId: string) {
  const existing = await prisma.clientDriveFolder.findUnique({ where: { clientId } });
  if (existing) {
    // Pastas criadas antes da pasta de materiais brutos ganham ela agora.
    if (existing.rawId) return existing;
    const raw = await createDriveFolder("0 - Materiais brutos (fotos e vídeos)", existing.rootId);
    return prisma.clientDriveFolder.update({ where: { id: existing.id }, data: { rawId: raw.id } });
  }
  const client = await prisma.client.findFirst({ where: { id: clientId, agencyId }, select: { name: true, driveUrl: true } });
  if (!client) throw new Error("Cliente não encontrado.");
  const root = await createDriveFolder(driveName(client.name), await clientsRoot(agencyId));
  const [raw, awaiting, rework, approved, published] = await Promise.all([
    createDriveFolder("0 - Materiais brutos (fotos e vídeos)", root.id),
    createDriveFolder("1 - Aguardando aprovação", root.id),
    createDriveFolder("2 - Retrabalho", root.id),
    createDriveFolder("3 - Aprovado", root.id),
    createDriveFolder("4 - Publicados", root.id),
  ]);
  const saved = await prisma.clientDriveFolder.create({
    data: { agencyId, clientId, rootId: root.id, rawId: raw.id, awaitingId: awaiting.id, reworkId: rework.id, approvedId: approved.id, publishedId: published.id },
  });
  if (!client.driveUrl) await prisma.client.update({ where: { id: clientId }, data: { driveUrl: `https://drive.google.com/drive/folders/${root.id}` } });
  return saved;
}

/**
 * Garante a pasta e compartilha com o cliente: todos os e-mails dele (responsável, cadastro e logins do portal) veem
 * todas as pastas (leitor na raiz) e editam só "0 - Materiais brutos", onde mandam fotos e vídeos. Visualizador do
 * portal só lê. Cada e-mail é processado uma vez só (lista guardada em `sharedEmails`).
 */
export async function syncClientDriveAccess(agencyId: string, clientId: string): Promise<string[]> {
  // A própria agência (ex.: ZENITE HUB) não tem pasta em Clientes: usa Criativos Meta e Publicações.
  if (await isAgencyOwnClient(clientId)) return [];
  const folder = await ensureClientDriveFolders(agencyId, clientId);
  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { email: true, workspaceId: true, contacts: { where: { isPrimary: true }, select: { email: true } } } });
  const portal = client?.workspaceId
    ? await prisma.membership.findMany({ where: { workspaceId: client.workspaceId, role: { in: ["CLIENT_ADMIN", "CLIENT_VIEWER"] } }, select: { email: true, role: true } })
    : [];
  // "writer" = edita Materiais brutos; "reader" = só lê. Todos leem a pasta inteira.
  const roleOf = new Map<string, "writer" | "reader">();
  for (const m of portal) roleOf.set(m.email.trim().toLowerCase(), m.role === "CLIENT_VIEWER" ? "reader" : "writer");
  for (const raw of [client?.contacts[0]?.email, client?.email]) {
    const email = raw?.trim().toLowerCase();
    if (email?.includes("@") && !roleOf.has(email)) roleOf.set(email, "writer");
  }
  const pending = Array.from(roleOf.keys()).filter((e) => !folder.sharedEmails.includes(e));
  const shared: string[] = [];
  for (const email of pending) {
    try {
      await setDrivePermission(folder.rootId, email, "reader");
      if (roleOf.get(email) === "writer" && folder.rawId) await setDrivePermission(folder.rawId, email, "writer");
      shared.push(email);
    } catch (error) {
      console.error("client_drive_share_failed", email, error);
    }
  }
  if (shared.length) await prisma.clientDriveFolder.update({ where: { id: folder.id }, data: { sharedEmails: { push: shared } } });
  return shared;
}

/** Move os arquivos (que estiverem em alguma etapa da pasta do cliente) para outra etapa. */
export async function moveClientDriveFiles(clientId: string, fileIds: string[], to: ClientDriveStage) {
  if (!fileIds.length) return;
  const f = await prisma.clientDriveFolder.findUnique({ where: { clientId } });
  if (!f) return;
  const stages = [f.awaitingId, f.reworkId, f.approvedId, f.publishedId];
  const target = { awaiting: f.awaitingId, rework: f.reworkId, approved: f.approvedId, published: f.publishedId }[to];
  for (const id of Array.from(new Set(fileIds))) {
    const file = await getDriveFile(id).catch(() => null);
    const from = file?.parents?.find((p) => p !== target && stages.includes(p));
    if (from) await moveDriveFile(id, from, target).catch((error) => console.error("client_drive_move_failed", id, error));
  }
}

/** Papel do portal mudou: ajusta o acesso (todos leem; Aprovador também edita Materiais brutos). */
export async function updateClientDriveRole(clientId: string, email: string, role: "CLIENT_ADMIN" | "CLIENT_VIEWER") {
  const folder = await prisma.clientDriveFolder.findUnique({ where: { clientId } });
  if (!folder) return;
  await setDrivePermission(folder.rootId, email, "reader");
  if (folder.rawId) await setDrivePermission(folder.rawId, email, role === "CLIENT_VIEWER" ? "reader" : "writer");
  const normalized = email.trim().toLowerCase();
  if (!folder.sharedEmails.includes(normalized)) await prisma.clientDriveFolder.update({ where: { id: folder.id }, data: { sharedEmails: { push: normalized } } });
}

export async function isAgencyOwnClient(clientId: string): Promise<boolean> {
  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { isAgencyOwn: true } });
  return Boolean(client?.isAgencyOwn);
}

/**
 * Correção única: a própria agência ganhou por engano uma pasta em "Clientes (Zenite Flow)". Move os
 * arquivos pra "Publicações (Zenite Flow)" (Publicados → 2 - Publicados; o resto → 1 - Programados;
 * materiais brutos → raiz de Publicações), manda a pasta errada pra lixeira e apaga o registro.
 * Chamar dentro de `withAgencyDrive`. Sem nada pra corrigir, é só uma consulta.
 */
export async function fixAgencyOwnClientFolders(agencyId: string): Promise<number> {
  const own = await prisma.client.findMany({ where: { agencyId, isAgencyOwn: true }, select: { id: true } });
  const wrong = own.length ? await prisma.clientDriveFolder.findMany({ where: { agencyId, clientId: { in: own.map((c) => c.id) } } }) : [];
  if (!wrong.length) return 0;
  const social = await ensureSocialDriveFolders(agencyId);
  let moved = 0;
  for (const f of wrong) {
    const plan: [string | null, string][] = [[f.publishedId, social.publishedId], [f.awaitingId, social.scheduledId], [f.reworkId, social.scheduledId], [f.approvedId, social.scheduledId], [f.rawId, social.rootId]];
    for (const [from, to] of plan) {
      if (!from) continue;
      for (const file of await listDriveChildren(from).catch(() => [])) {
        await moveDriveFile(file.id, from, to);
        moved += 1;
      }
    }
    await trashDriveFile(f.rootId).catch((error) => console.error("agency_own_folder_trash_failed", f.rootId, error));
    await prisma.clientDriveFolder.delete({ where: { id: f.id } });
  }
  return moved;
}

/** Roda a correção pra toda agência que ainda tem pasta da própria agência em Clientes. */
export async function fixAllAgencyOwnClientFolders(): Promise<number> {
  const own = await prisma.client.findMany({ where: { isAgencyOwn: true }, select: { id: true } });
  const rows = own.length ? await prisma.clientDriveFolder.findMany({ where: { clientId: { in: own.map((c) => c.id) } }, select: { agencyId: true } }) : [];
  let moved = 0;
  for (const agencyId of Array.from(new Set(rows.map((r) => r.agencyId)))) {
    moved += await withAgencyDrive(agencyId, () => fixAgencyOwnClientFolders(agencyId));
  }
  return moved;
}
