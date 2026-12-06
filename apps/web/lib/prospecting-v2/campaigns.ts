import { Prisma, prisma } from "@zenite-mkt/db";
import { parseCampaignInput, type CampaignInput } from "./rules";
import { parseTextsInput } from "./cadence";

/** Campanhas e empresas da Prospecção V2 (sempre no escopo da agência, com auditoria). */

type Result<T> = { error: string; status?: number } | { ok: true; value: T };

export async function createCampaign(agencyId: string, input: unknown, actorUserId: string): Promise<Result<{ id: string }>> {
  const parsed = parseCampaignInput(input);
  if ("error" in parsed) return { error: parsed.error };
  const data = parsed.data as CampaignInput;
  try {
    const campaign = await prisma.$transaction(async (tx) => {
      const created = await tx.outreachCampaign.create({
        data: { agencyId, name: data.name, segment: data.segment, cities: data.cities, offer: data.offer, ...(data.maxPerSearch ? { maxPerSearch: data.maxPerSearch } : {}), createdById: actorUserId },
      });
      await tx.auditLog.create({
        data: { agencyId, actorUserId, actorType: "user", action: "outreach.campaign.created", resourceType: "outreach_campaign", resourceId: created.id, metadata: { segment: data.segment, cities: data.cities.length } },
      });
      return created;
    });
    return { ok: true, value: { id: campaign.id } };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { error: "Já existe uma campanha com esse nome." };
    throw e;
  }
}

export async function updateCampaign(agencyId: string, campaignId: string, input: unknown, actorUserId: string): Promise<Result<{ id: string }>> {
  const parsed = parseCampaignInput(input, true);
  if ("error" in parsed) return { error: parsed.error };
  const existing = await prisma.outreachCampaign.findFirst({ where: { id: campaignId, agencyId }, select: { id: true } });
  if (!existing) return { error: "Campanha não encontrada.", status: 404 };
  // Textos da cadência (vazio = volta ao padrão) vêm na mesma edição.
  const texts = parseTextsInput(input);
  if ("error" in texts) return { error: texts.error };
  const data = { ...parsed.data, ...texts.data };
  if (!Object.keys(data).length) return { error: "Nada para alterar." };
  try {
    await prisma.$transaction([
      prisma.outreachCampaign.update({ where: { id: existing.id }, data }),
      prisma.auditLog.create({
        data: { agencyId, actorUserId, actorType: "user", action: "outreach.campaign.updated", resourceType: "outreach_campaign", resourceId: existing.id, metadata: { fields: Object.keys(data), status: parsed.data.status ?? null } },
      }),
    ]);
    return { ok: true, value: { id: existing.id } };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { error: "Já existe uma campanha com esse nome." };
    throw e;
  }
}

/** Descarta (ou devolve à lista) uma empresa da campanha. */
export async function setProspectDiscarded(agencyId: string, prospectId: string, discarded: boolean, actorUserId: string): Promise<Result<{ id: string }>> {
  const prospect = await prisma.outreachProspect.findFirst({ where: { id: prospectId, agencyId }, select: { id: true, stage: true } });
  if (!prospect) return { error: "Empresa não encontrada.", status: 404 };
  const stage = discarded ? "descartado" : "novo";
  if (prospect.stage === stage) return { ok: true, value: { id: prospect.id } };
  if (!["novo", "descartado"].includes(prospect.stage)) return { error: "Esta empresa já está em andamento e não pode ser descartada aqui." };
  await prisma.$transaction([
    prisma.outreachProspect.update({ where: { id: prospect.id }, data: { stage } }),
    prisma.auditLog.create({
      data: { agencyId, actorUserId, actorType: "user", action: discarded ? "outreach.prospect.discarded" : "outreach.prospect.restored", resourceType: "outreach_prospect", resourceId: prospect.id },
    }),
  ]);
  return { ok: true, value: { id: prospect.id } };
}
