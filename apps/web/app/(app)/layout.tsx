import { redirect } from "next/navigation";
import { requireSessionAndMembership, getUserThemePreference, getActiveMemberships } from "@/lib/session";
import { ROLE_LABELS, isClientRole } from "@/lib/rbac";
import { Shell } from "../_components/Shell";
import { getCommercialPendencies } from "@/lib/commercial-pendencies";
import { SocialPublishTicker } from "@/components/SocialPublishTicker";
import { OAuthPopupBridge } from "@/components/OAuthPopup";
import { getDisabledAlertTypes, getSystemAlertSummary } from "@/lib/system-alerts";
import { getHiddenClientIds } from "@/lib/client-access";
import { imageUrl } from "@/lib/profile-images";
import { prisma } from "@zenite-mkt/db";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { session, membership } = await requireSessionAndMembership();

  if (!session) {
    redirect("/login");
  }

  if (!membership) {
    redirect("/nova-agencia");
  }

  if (isClientRole(membership.role)) {
    redirect("/portal");
  }

  const [me, agency] = await Promise.all([
    prisma.user.findUnique({ where: { id: session.user.id }, select: { name: true, avatarKey: true } }),
    prisma.agency.findUnique({ where: { id: membership.agencyId }, select: { logoKey: true } }),
  ]);
  const currentUser = {
    name: me?.name ?? session.user.name,
    role: ROLE_LABELS[membership.role],
    workspace: membership.agency.name,
    avatarUrl: imageUrl("/api/me/avatar", me?.avatarKey),
    workspaceLogoUrl: imageUrl("/api/agency/logo", agency?.logoKey),
  };

  const [themePreference, memberships, commercialPendencies, systemAlerts] = await Promise.all([
    getUserThemePreference(session.user.id),
    getActiveMemberships(session.user.id),
    getCommercialPendencies(membership.agencyId, await getHiddenClientIds(membership.agencyId, session.user.id)),
    getSystemAlertSummary(membership.agencyId),
  ]);
  const commercialOff = (await getDisabledAlertTypes(membership.agencyId)).has("commercial");

  const agencies = memberships.map((m) => ({ id: m.agencyId, name: m.agency.name }));

  return (
    <Shell
      currentUser={currentUser}
      initialTheme={themePreference}
      agencies={agencies}
      currentAgencyId={membership.agencyId}
      notifications={{ count: commercialOff ? 0 : commercialPendencies.summary.total, items: (commercialOff ? [] : commercialPendencies.items).slice(0, 6).map(({ id, title, detail, href, priority }) => ({ id, title, detail, href, priority })), system: systemAlerts }}
    >
      <SocialPublishTicker />
      <OAuthPopupBridge />
      {children}
    </Shell>
  );
}
