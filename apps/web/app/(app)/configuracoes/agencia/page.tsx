import { redirect } from "next/navigation";
import { prisma } from "@zenite-mkt/db";
import { requireSessionAndMembership } from "@/lib/session";
import { canManageTeam } from "@/lib/rbac";
import { imageUrl } from "@/lib/profile-images";
import { NameField, ProfileImageField } from "@/app/_components/ProfileImageField";

export default async function AgenciaPage() {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership) redirect("/login");
  const agency = await prisma.agency.findUnique({ where: { id: membership.agencyId }, select: { name: true, logoKey: true } });
  const admin = canManageTeam(membership.role);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-lg font-semibold text-[#101828] dark:text-white">Agência</h1>
        <p className="text-sm text-[#667085] dark:text-[#AEB4C5]">Nome e logo que aparecem no topo do menu lateral para toda a equipe.</p>
      </div>
      {admin ? (
        <section className="flex flex-col gap-4 rounded-xl border border-[#E4E7EC] p-5 dark:border-[#343747]">
          <ProfileImageField endpoint="/api/agency/logo" currentUrl={imageUrl("/api/agency/logo", agency?.logoKey)} fallback={(agency?.name ?? "").slice(0, 2).toUpperCase()} preset="zenite" presetLabel="Usar símbolo da Zenite" />
          <NameField label="Nome da agência" endpoint="/api/agency" initial={agency?.name ?? ""} />
        </section>
      ) : (
        <p className="text-sm text-[#667085]">Só admin da agência pode alterar o nome e o logo.</p>
      )}
    </div>
  );
}
