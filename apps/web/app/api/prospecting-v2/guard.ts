import { NextResponse } from "next/server";
import { requireSessionAndMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";

/** Prospecção V2 é só da equipe da agência (mesma regra da V1). */
export async function requireTeam() {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership || isClientRole(membership.role)) return { denied: NextResponse.json({ error: "Acesso restrito à equipe." }, { status: 403 }) } as const;
  return { agencyId: membership.agencyId, userId: session.user.id } as const;
}
