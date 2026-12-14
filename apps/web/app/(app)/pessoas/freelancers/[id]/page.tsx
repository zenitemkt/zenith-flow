import { notFound, redirect } from "next/navigation";
import { prisma } from "@zenite-mkt/db";
import { requireSessionAndMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { freelancerStats } from "@/lib/freelancers";
import { FreelancerDetail } from "./FreelancerDetail";

const day = (d: Date | null) => (d ? d.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }) : "");

export default async function FreelancerPage({ params }: { params: { id: string } }) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership) redirect("/login");
  if (isClientRole(membership.role)) redirect("/portal");
  const f = await prisma.freelancer.findFirst({
    where: { id: params.id, agencyId: membership.agencyId },
    include: { jobs: { orderBy: { date: "desc" } }, payments: { orderBy: { paidAt: "desc" } } },
  });
  if (!f) notFound();
  return (
    <FreelancerDetail
      id={f.id}
      fields={{ name: f.name, specialty: f.specialty ?? "", phone: f.phone ?? "", email: f.email ?? "", pixKey: f.pixKey ?? "", rate: f.rate ?? "", portfolioUrl: f.portfolioUrl ?? "", notes: f.notes ?? "", city: f.city ?? "", document: f.document ?? "", source: f.source ?? "", active: f.active, favorite: f.favorite }}
      createdAt={day(f.createdAt)}
      stats={freelancerStats(f.jobs, f.payments)}
      jobs={f.jobs.map((j) => ({ id: j.id, title: j.title, clientName: j.clientName ?? "", date: day(j.date), dueDate: day(j.dueDate), amountCents: j.amountCents, status: j.status, rating: j.rating, review: j.review ?? "" }))}
      payments={f.payments.map((p) => ({ id: p.id, amountCents: p.amountCents, paidAt: day(p.paidAt), method: p.method ?? "", notes: p.notes ?? "", jobId: p.jobId }))}
    />
  );
}
