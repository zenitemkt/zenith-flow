import { redirect } from "next/navigation";
import { prisma } from "@zenite-mkt/db";
import { requireSessionAndMembership } from "@/lib/session";
import { imageUrl } from "@/lib/profile-images";
import { canManageTeam } from "@/lib/rbac";
import { NameField, ProfileImageField } from "@/app/_components/ProfileImageField";
import { ChangePasswordForm } from "./ChangePasswordForm";

export default async function MinhaContaPage() {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership) redirect("/login");
  const me = await prisma.user.findUnique({ where: { id: session.user.id }, select: { name: true, avatarKey: true, email: true } });
  const name = me?.name ?? session.user.name;
  const initials = name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-lg font-semibold text-[#101828] dark:text-white">Minha conta</h1>
        <p className="text-sm text-[#667085] dark:text-[#AEB4C5]">Seu nome, sua foto e seus dados de acesso.</p>
      </div>
      <section className="flex flex-col gap-4 rounded-xl border border-[#E4E7EC] p-5 dark:border-[#343747]">
        <h2 className="text-sm font-semibold text-[#101828] dark:text-white">Perfil</h2>
        <ProfileImageField endpoint="/api/me/avatar" currentUrl={imageUrl("/api/me/avatar", me?.avatarKey)} fallback={initials} />
        {canManageTeam(membership.role) ? (
          <NameField label="Seu nome" endpoint="/api/me/profile" initial={name} />
        ) : (
          <p className="text-sm text-[#344054] dark:text-white"><span className="font-semibold">Nome:</span> {name} <span className="text-xs text-[#667085]">(só admin pode alterar)</span></p>
        )}
        {me?.email && <p className="text-xs text-[#667085] dark:text-[#AEB4C5]">E-mail de acesso: {me.email}</p>}
      </section>
      <ChangePasswordForm />
    </div>
  );
}
