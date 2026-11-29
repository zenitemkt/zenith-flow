import { decryptSecret, encryptSecret } from "@/lib/crypto-secrets";

/**
 * Entre o retorno do OAuth do LinkedIn e a escolha de qual Organization é
 * deste cliente — mesmo espírito de lib/social-oauth-pending.ts (token de
 * usuário só num cookie httpOnly cifrado, nunca no banco), cookie próprio
 * para não colidir com um fluxo da Meta em andamento ao mesmo tempo.
 */
export const LINKEDIN_OAUTH_PENDING_COOKIE = "linkedin_oauth_pending";
export const LINKEDIN_OAUTH_PENDING_TTL_SECONDS = 15 * 60;

export interface LinkedInOAuthPending {
  agencyId: string;
  clientId: string;
  userId: string;
  userAccessToken: string;
  tokenExpiresAt: string; // ISO date
}

export function encodeLinkedInOAuthPending(state: LinkedInOAuthPending): string {
  return encryptSecret(JSON.stringify(state));
}

export function decodeLinkedInOAuthPending(value: string | undefined): LinkedInOAuthPending | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(decryptSecret(value)) as LinkedInOAuthPending;
    if (!parsed.agencyId || !parsed.clientId || !parsed.userId || !parsed.userAccessToken) return null;
    return parsed;
  } catch {
    return null;
  }
}
