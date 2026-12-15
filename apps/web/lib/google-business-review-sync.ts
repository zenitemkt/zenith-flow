import { prisma } from "@zenite-mkt/db";
import { decryptSecret } from "@/lib/crypto-secrets";
import { googleBusinessLocationParent, refreshGoogleBusinessAccessToken } from "@/lib/google-business";
import { ingestGoogleBusinessReview } from "@/lib/google-business-review-ingestion";
import { raiseSystemAlert, resolveSystemAlert } from "@/lib/system-alerts";
import { alignToWakeBoundary } from "@/lib/cron-wake";

/** Cada localização é relida do Google no máximo uma vez por hora. */
// Leitura a cada ~3h, alinhada às acordadas fixas do cron (lib/cron-wake.ts). A folga de
// 10 min faz a sincronização feita num bloco vencer no bloco seguinte, não dois depois.
export const REVIEW_SYNC_INTERVAL_MS = 3 * 60 * 60_000 - 10 * 60_000;
/** Resposta automática só sai 1h depois da avaliação (resposta instantânea parece robô). Aprovadas pela equipe saem na hora. */
export const AUTO_REPLY_DELAY_MS = 60 * 60_000;

function sendableWhere(now: Date) {
  return {
    replyText: { not: null },
    OR: [{ status: "APPROVED" as const }, { status: "PENDING_AUTO" as const, reviewedAt: { lte: new Date(now.getTime() - AUTO_REPLY_DELAY_MS) } }],
  };
}
const API = "https://mybusiness.googleapis.com/v4";
const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

interface GoogleReview {
  reviewId: string;
  reviewer?: { displayName?: string; profilePhotoUrl?: string; isAnonymous?: boolean };
  starRating?: string;
  comment?: string;
  createTime?: string;
  updateTime?: string;
  reviewReply?: { comment?: string; updateTime?: string };
}

async function googleFetch(url: string, token: string, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Google ${response.status}: ${body.slice(0, 200)}`);
  }
  return response.json().catch(() => ({}));
}

async function listReviews(token: string, parent: string, firstSync: boolean): Promise<GoogleReview[]> {
  const out: GoogleReview[] = [];
  let pageToken: string | undefined;
  do {
    const url = new URL(`${API}/${parent}/reviews`);
    url.searchParams.set("pageSize", "50");
    url.searchParams.set("orderBy", "updateTime desc");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const body = (await googleFetch(url.toString(), token)) as { reviews?: GoogleReview[]; nextPageToken?: string };
    out.push(...(body.reviews ?? []));
    pageToken = body.nextPageToken;
  } while (pageToken && firstSync && out.length < 500);
  return out;
}

const tokenCache = new Map<string, string>();
async function agencyToken(agencyId: string): Promise<string> {
  const cached = tokenCache.get(agencyId);
  if (cached) return cached;
  const connection = await prisma.googleBusinessConnection.findUnique({ where: { agencyId } });
  if (!connection || connection.status !== "ACTIVE") throw new Error("Conta do Google Meu Negócio desconectada.");
  const token = await refreshGoogleBusinessAccessToken(decryptSecret(connection.refreshTokenEnc));
  tokenCache.set(agencyId, token);
  return token;
}

/** Lê as avaliações novas de cada localização vencida e publica as respostas prontas. */
export async function syncGoogleBusinessReviews(budgetMs: number, now = new Date()) {
  const deadline = Date.now() + budgetMs;
  tokenCache.clear();
  const summary = { locations: 0, imported: 0, replied: 0, failed: 0 };

  const due = await prisma.googleBusinessLocation.findMany({
    where: { connection: { status: "ACTIVE" }, OR: [{ lastSyncAt: null }, { lastSyncAt: { lt: new Date(now.getTime() - REVIEW_SYNC_INTERVAL_MS) } }] },
    select: { id: true, agencyId: true, accountId: true, locationId: true, name: true, lastSyncAt: true },
    orderBy: { lastSyncAt: { sort: "asc", nulls: "first" } },
    take: 10,
  });
  for (const location of due) {
    if (Date.now() > deadline) break;
    try {
      const token = await agencyToken(location.agencyId);
      const reviews = await listReviews(token, googleBusinessLocationParent(location.accountId, location.locationId), !location.lastSyncAt);
      for (const r of reviews) {
        if (Date.now() > deadline) break;
        const stars = STARS[r.starRating ?? ""];
        if (!r.reviewId || !stars) continue;
        const before = await prisma.googleBusinessReview.count({ where: { locationId: location.id, externalReviewId: r.reviewId } });
        await ingestGoogleBusinessReview(location.id, {
          externalReviewId: r.reviewId,
          reviewerName: r.reviewer?.isAnonymous ? null : r.reviewer?.displayName ?? null,
          reviewerPhotoUrl: r.reviewer?.profilePhotoUrl ?? null,
          starRating: stars,
          comment: r.comment ?? null,
          reviewedAt: new Date(r.createTime ?? now),
          googleUpdatedAt: r.updateTime ? new Date(r.updateTime) : null,
          existingReply: r.reviewReply?.comment ?? null,
          existingReplyAt: r.reviewReply?.updateTime ? new Date(r.reviewReply.updateTime) : null,
        });
        if (before === 0) summary.imported += 1;
      }
      await prisma.googleBusinessLocation.update({ where: { id: location.id }, data: { lastSyncAt: now, lastError: null } });
      await resolveSystemAlert(location.agencyId, `google-review-sync:${location.id}`);
      summary.locations += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 500) : "Falha ao ler avaliações.";
      // Grava lastSyncAt mesmo na falha: tenta de novo na próxima hora, sem martelar o Google a cada minuto.
      await prisma.googleBusinessLocation.update({ where: { id: location.id }, data: { lastSyncAt: now, lastError: message } });
      await raiseSystemAlert({ agencyId: location.agencyId, key: `google-review-sync:${location.id}`, category: "INTEGRATION", severity: "WARNING", title: "Falha ao ler avaliações do Google", detail: `${location.name}: ${message}`, href: "/automacoes/avaliacoes-google" });
    }
  }

  const toSend = await prisma.googleBusinessReview.findMany({
    where: { ...sendableWhere(new Date()), location: { connection: { status: "ACTIVE" } } },
    select: { id: true, agencyId: true, externalReviewId: true, replyText: true, status: true, location: { select: { accountId: true, locationId: true, name: true } } },
    take: 20,
  });
  for (const review of toSend) {
    if (Date.now() > deadline) break;
    try {
      const token = await agencyToken(review.agencyId);
      const parent = googleBusinessLocationParent(review.location.accountId, review.location.locationId);
      await googleFetch(`${API}/${parent}/reviews/${review.externalReviewId}/reply`, token, { method: "PUT", body: JSON.stringify({ comment: review.replyText }) });
      await prisma.$transaction([
        prisma.googleBusinessReview.update({ where: { id: review.id }, data: { status: "REPLIED", repliedAt: new Date(), lastError: null } }),
        prisma.googleBusinessReviewResponse.create({ data: { agencyId: review.agencyId, reviewId: review.id, action: "SENT", text: review.replyText } }),
      ]);
      summary.replied += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 500) : "Falha ao publicar a resposta.";
      await prisma.$transaction([
        prisma.googleBusinessReview.update({ where: { id: review.id }, data: { status: "FAILED", lastError: message } }),
        prisma.googleBusinessReviewResponse.create({ data: { agencyId: review.agencyId, reviewId: review.id, action: "FAILED", text: message } }),
      ]);
      await raiseSystemAlert({ agencyId: review.agencyId, key: `google-review-reply:${review.id}`, category: "INTEGRATION", severity: "WARNING", title: "Resposta no Google não foi publicada", detail: `${review.location.name}: ${message}`, href: "/automacoes/avaliacoes-google?status=FAILED" });
      summary.failed += 1;
    }
  }
  return summary;
}

/** Próximos horários de trabalho, para o acordador do cron de minuto em minuto. */
export async function nextGoogleReviewWorkAt(): Promise<Date[]> {
  const [approved, firstAuto, oldest] = await Promise.all([
    prisma.googleBusinessReview.findFirst({ where: { replyText: { not: null }, status: "APPROVED" }, select: { id: true } }),
    prisma.googleBusinessReview.aggregate({ where: { replyText: { not: null }, status: "PENDING_AUTO" }, _min: { reviewedAt: true } }),
    prisma.googleBusinessLocation.findFirst({ where: { connection: { status: "ACTIVE" } }, orderBy: { lastSyncAt: { sort: "asc", nulls: "first" } }, select: { lastSyncAt: true } }),
  ]);
  const out: Date[] = [];
  if (approved) out.push(new Date());
  if (firstAuto._min.reviewedAt) out.push(new Date(firstAuto._min.reviewedAt.getTime() + AUTO_REPLY_DELAY_MS));
  if (oldest) out.push(oldest.lastSyncAt ? new Date(alignToWakeBoundary(oldest.lastSyncAt.getTime() + REVIEW_SYNC_INTERVAL_MS)) : new Date());
  return out;
}
