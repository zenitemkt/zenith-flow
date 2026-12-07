import { redirect } from "next/navigation";
import { requireSessionAndMembership } from "@/lib/session";
import { clientInitials, defaultBannerGradient, EMPTY_SOCIAL_VALUES, isClientActive, parseSocialLinks, SOCIAL_NETWORKS } from "@/lib/clients";
import { contentBoardColumnForStatus } from "@/lib/content";
import { prisma } from "@zenite-mkt/db";
import { canManageTeam } from "@/lib/rbac";
import { ClientsBoard, type ClientCardData } from "./ClientsBoard";
import type { ClientSignupForm } from "@/lib/client-signup";
import { getHiddenClientIds, visibleByClientWhere, visibleClientWhere } from "@/lib/client-access";

export default async function CarteiraPage() {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership) {
    redirect("/login");
  }

  const hidden = await getHiddenClientIds(membership.agencyId, session.user.id);
  const [clients, contentCounts] = await Promise.all([
    prisma.client.findMany({
      where: { agencyId: membership.agencyId, ...visibleClientWhere(hidden) },
      select: {
        id: true,
        name: true,
        status: true,
        document: true,
        email: true,
        phone: true,
        whatsapp: true,
        preferredPaymentDay: true,
        driveUrl: true,
        updatedAt: true,
        avatarKey: true,
        bannerKey: true,
        socialLinks: true,
        isDemo: true,
        isAgencyOwn: true,
        segment: { select: { name: true } },
      },
      orderBy: [{ isAgencyOwn: "desc" }, { name: "asc" }],
    }),
    prisma.contentItem.groupBy({
      by: ["clientId", "status"],
      where: { agencyId: membership.agencyId, status: { not: "ARQUIVADO" }, ...visibleByClientWhere(hidden) },
      _count: { _all: true },
    }),
  ]);

  // Mesmos grupos do quadro de Operação: "Feitos" junta Agendar + Concluído.
  const countsByClient = new Map<string, ClientCardData["counts"]>();
  for (const row of contentCounts) {
    const counts = countsByClient.get(row.clientId) ?? { todo: 0, doing: 0, review: 0, done: 0 };
    const column = contentBoardColumnForStatus(row.status);
    if (column === "a_fazer") counts.todo += row._count._all;
    else if (column === "fazendo") counts.doing += row._count._all;
    else if (column === "aguardando_aprovacao") counts.review += row._count._all;
    else counts.done += row._count._all;
    countsByClient.set(row.clientId, counts);
  }

  const cards: ClientCardData[] = clients.map((client) => {
    const links = parseSocialLinks(client.socialLinks);
    return {
      id: client.id,
      name: client.name,
      segment: client.segment?.name ?? null,
      active: isClientActive(client.status),
      initials: clientInitials(client.name),
      hasAvatar: Boolean(client.avatarKey),
      hasBanner: Boolean(client.bannerKey),
      bannerGradient: defaultBannerGradient(client.id),
      socials: SOCIAL_NETWORKS.flatMap(({ id }) => (links[id] ? [{ network: id, url: links[id]! }] : [])),
      driveUrl: client.driveUrl,
      counts: countsByClient.get(client.id) ?? { todo: 0, doing: 0, review: 0, done: 0 },
      imageVersion: client.updatedAt.getTime(),
      isDemo: client.isDemo,
      isAgencyOwn: client.isAgencyOwn,
      formValues: {
        name: client.name,
        document: client.document ?? "",
        email: client.email ?? "",
        phone: client.phone ?? "",
        whatsapp: client.whatsapp ?? "",
        segmentName: client.segment?.name ?? "",
        driveUrl: client.driveUrl ?? "",
        paymentDay: client.preferredPaymentDay ? String(client.preferredPaymentDay) : "",
        socials: { ...EMPTY_SOCIAL_VALUES, ...links },
      },
    };
  });

  const pending = await prisma.clientSignup.findMany({ where: { agencyId: membership.agencyId, status: "submitted" }, orderBy: { submittedAt: "asc" }, select: { id: true, submittedAt: true, form: true } });
  const signups = pending.map((s) => ({ id: s.id, submittedAt: (s.submittedAt ?? new Date()).toISOString(), form: s.form as unknown as ClientSignupForm }));

  return <ClientsBoard clients={cards} agencyName={membership.agency.name} canDelete={canManageTeam(membership.role)} signups={signups} />;
}
