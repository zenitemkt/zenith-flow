import { Prisma, prisma } from "@zenite-mkt/db";
import { decryptSecret } from "@/lib/crypto-secrets";
import { phoneVariants } from "@/lib/assistant/form-outreach";
import { raiseSystemAlert, resolveSystemAlert } from "@/lib/system-alerts";
import { fetchPlaces, getRunState, startPlacesRun, type ApifyRunRef } from "@/lib/prospecting/apify";
import type { ApifyPlace } from "@/lib/prospecting/scoring";
import { placeToProspect, v1AlreadyTouched } from "./rules";

/**
 * Busca da Prospecção V2: mesmo robô do Google Maps (Apify) da V1, com a chave cadastrada lá, mas
 * gravando nas tabelas próprias da V2. Da V1 só lê (pra não abordar de novo quem ela já abordou).
 */

// Prefixo "prospecting:" entra no mesmo tipo de aviso da V1 (liga/desliga junto no painel de alertas).
const ALERT_KEY = "prospecting:v2-search";
const RUN_TIMEOUT_MS = 30 * 60_000;

function parseRuns(value: unknown): ApifyRunRef[] {
  return Array.isArray(value) ? value.filter((r): r is ApifyRunRef => Boolean(r && typeof r === "object" && typeof (r as ApifyRunRef).runId === "string")) : [];
}

async function apifyToken(agencyId: string): Promise<string> {
  const settings = await prisma.prospectingSettings.findUnique({ where: { agencyId }, select: { apifyTokenEnc: true } });
  if (!settings?.apifyTokenEnc) throw new Error("Cadastre a chave do Apify em Prospecção automática → Busca antes de buscar.");
  return decryptSecret(settings.apifyTokenEnc);
}

export async function startCampaignSearch(agencyId: string, campaignId: string, actorUserId: string): Promise<{ started: number }> {
  const campaign = await prisma.outreachCampaign.findFirst({ where: { id: campaignId, agencyId } });
  if (!campaign) throw new Error("Campanha não encontrada.");
  if (campaign.status !== "active") throw new Error("Reative a campanha antes de buscar.");
  if (parseRuns(campaign.pendingRuns).length) throw new Error("Esta campanha já tem uma busca em andamento. Aguarde terminar.");
  if (!campaign.cities.length) throw new Error("Informe pelo menos uma cidade na campanha.");

  const token = await apifyToken(agencyId);
  const runs: ApifyRunRef[] = [];
  let error: string | null = null;
  for (const city of campaign.cities) {
    try {
      runs.push(await startPlacesRun(token, campaign.segment, city, campaign.maxPerSearch));
    } catch (e) {
      error = e instanceof Error ? e.message : "Falha ao iniciar a busca no Apify.";
      break;
    }
  }
  await prisma.$transaction([
    prisma.outreachCampaign.update({
      where: { id: campaign.id },
      data: { pendingRuns: runs.length ? (runs as unknown as Prisma.InputJsonValue) : Prisma.DbNull, lastSearchError: error },
    }),
    prisma.auditLog.create({
      data: { agencyId, actorUserId, actorType: "user", action: "outreach.search.started", resourceType: "outreach_campaign", resourceId: campaign.id, metadata: { runs: runs.length, cities: campaign.cities.length, error } },
    }),
  ]);
  if (!runs.length) throw new Error(error ?? "Nenhuma busca iniciada.");
  return { started: runs.length };
}

export type ImportSkipReason = "sem_nome" | "fechada" | "sem_contato" | "repetida" | "v1" | "lead" | "pediu_pra_sair";

/** Grava as empresas de uma busca na campanha, pulando repetidas, quem a V1 já abordou, leads e quem pediu pra sair. */
export async function importCampaignPlaces(
  agencyId: string,
  campaignId: string,
  city: string,
  places: ApifyPlace[],
): Promise<{ created: number; skipped: Partial<Record<ImportSkipReason, number>> }> {
  let created = 0;
  const skipped: Partial<Record<ImportSkipReason, number>> = {};
  const skip = (reason: ImportSkipReason) => void (skipped[reason] = (skipped[reason] ?? 0) + 1);

  for (const place of places) {
    const parsed = placeToProspect(place);
    if ("skip" in parsed) {
      skip(parsed.skip);
      continue;
    }
    const p = parsed.data;
    const phones = p.phone ? phoneVariants(p.phone) : [];

    const sameInV2 = await prisma.outreachProspect.findFirst({
      where: { agencyId, OR: [...(p.placeId ? [{ placeId: p.placeId }] : []), ...(phones.length ? [{ phone: { in: phones } }] : []), ...(p.email ? [{ email: p.email }] : [])] },
      select: { id: true },
    });
    if (sameInV2) {
      skip("repetida");
      continue;
    }

    const v1Keys = [...(p.placeId ? [`place:${p.placeId}`] : []), ...phones, ...(p.email ? [p.email] : [])];
    const [v1Contacts, leadPhone, leadEmail, conversation] = await Promise.all([
      prisma.prospectContact.findMany({
        where: { agencyId, normalizedValue: { in: v1Keys } },
        select: { prospect: { select: { status: true, optOut: true, whatsappSentAt: true, ownerWhatsappSentAt: true, emailStep: true, ownerEmailStep: true, emailExportedAt: true, ownerEmailExportedAt: true } } },
      }),
      phones.length ? prisma.leadPhone.findFirst({ where: { agencyId, normalizedValue: { in: phones } }, select: { id: true } }) : null,
      p.email ? prisma.leadEmail.findUnique({ where: { agencyId_normalizedValue: { agencyId, normalizedValue: p.email } }, select: { id: true } }) : null,
      phones.length ? prisma.assistantConversation.findFirst({ where: { agencyId, phone: { in: phones } }, select: { followUpOptOut: true } }) : null,
    ]);
    if (conversation?.followUpOptOut) {
      skip("pediu_pra_sair");
      continue;
    }
    if (v1Contacts.some((c) => v1AlreadyTouched(c.prospect))) {
      skip("v1");
      continue;
    }
    if (leadPhone || leadEmail) {
      skip("lead");
      continue;
    }

    try {
      await prisma.outreachProspect.create({ data: { agencyId, campaignId, city, ...p } });
      created++;
    } catch (e) {
      // Duas buscas gravando a mesma empresa ao mesmo tempo: a segunda cai aqui (placeId único por agência).
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") skip("repetida");
      else throw e;
    }
  }
  return { created, skipped };
}

/** Confere as buscas em andamento de todas as campanhas da agência e importa as que terminaram. */
export async function checkCampaignSearches(agencyId: string): Promise<{ pending: number; created: number; skipped: number; errors: string[] }> {
  const campaigns = await prisma.outreachCampaign.findMany({ where: { agencyId, pendingRuns: { not: Prisma.DbNull } }, select: { id: true, name: true, pendingRuns: true } });
  const withRuns = campaigns.filter((c) => parseRuns(c.pendingRuns).length);
  if (!withRuns.length) return { pending: 0, created: 0, skipped: 0, errors: [] };

  const token = await apifyToken(agencyId);
  const errors: string[] = [];
  let pending = 0;
  let created = 0;
  let skipped = 0;
  for (const campaign of withRuns) {
    const still: ApifyRunRef[] = [];
    const campaignErrors: string[] = [];
    for (const run of parseRuns(campaign.pendingRuns)) {
      const label = `${campaign.name} (${run.city})`;
      try {
        const state = await getRunState(token, run.runId);
        if (state.status === "running") {
          if (Date.now() - new Date(run.startedAt).getTime() > RUN_TIMEOUT_MS) campaignErrors.push(`${label}: a busca demorou demais e foi descartada.`);
          else still.push(run);
        } else if (state.status === "failed") {
          campaignErrors.push(`${label}: a busca falhou no Apify (${state.reason}).`);
        } else {
          const result = await importCampaignPlaces(agencyId, campaign.id, run.city, await fetchPlaces(token, state.datasetId));
          created += result.created;
          skipped += Object.values(result.skipped).reduce((total, n) => total + (n ?? 0), 0);
        }
      } catch (e) {
        campaignErrors.push(`${label}: ${e instanceof Error ? e.message : "erro desconhecido"}`);
      }
    }
    pending += still.length;
    errors.push(...campaignErrors);
    await prisma.outreachCampaign.update({
      where: { id: campaign.id },
      data: {
        pendingRuns: still.length ? (still as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        ...(still.length ? {} : { lastSearchAt: new Date() }),
        lastSearchError: campaignErrors.length ? campaignErrors.join(" | ").slice(0, 1000) : null,
      },
    });
  }

  if (errors.length) {
    await raiseSystemAlert({ agencyId, key: ALERT_KEY, category: "AUTOMATION", severity: "WARNING", title: "Prospecção V2: busca com falha", detail: errors.join(" | ").slice(0, 500), href: "/prospeccao-v2" });
  } else if (!pending) {
    await resolveSystemAlert(agencyId, ALERT_KEY);
  }
  return { pending, created, skipped, errors };
}
