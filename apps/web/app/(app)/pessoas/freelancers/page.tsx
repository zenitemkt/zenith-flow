import { redirect } from "next/navigation";
import { prisma } from "@zenite-mkt/db";
import { requireSessionAndMembership } from "@/lib/session";
import { canManageTeam, isClientRole } from "@/lib/rbac";
import { DEFAULT_CITIES, DEFAULT_SPECIALTIES, freelancerStats, mergeOptions, parsePortfolioLinks } from "@/lib/freelancers";
import { FreelancersBoard } from "./FreelancersBoard";

export default async function FreelancersPage() {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership) redirect("/login");
  if (isClientRole(membership.role)) redirect("/portal");
  const freelancers = await prisma.freelancer.findMany({
    where: { agencyId: membership.agencyId },
    include: { jobs: { select: { status: true, rating: true, amountCents: true, date: true } }, payments: { select: { amountCents: true } } },
    orderBy: { name: "asc" },
  });
  return (
    <FreelancersBoard
      canDelete={canManageTeam(membership.role)}
      options={{ specialties: mergeOptions(DEFAULT_SPECIALTIES, freelancers.map((f) => f.specialty)), cities: mergeOptions(DEFAULT_CITIES, freelancers.map((f) => f.city)) }}
      freelancers={freelancers.map((f) => ({
        id: f.id, name: f.name, specialty: f.specialty ?? "", phone: f.phone ?? "", email: f.email ?? "", pixKey: f.pixKey ?? "", rate: f.rate ?? "",
        portfolioLinks: parsePortfolioLinks(f.portfolioLinks), notes: f.notes ?? "", city: f.city ?? "", document: f.document ?? "", source: f.source ?? "", active: f.active, favorite: f.favorite,
        stats: freelancerStats(f.jobs, f.payments),
      }))}
    />
  );
}
