import { prisma } from "@zenite-mkt/db";
import { parseOwnerInput } from "./owner";

/**
 * Grava os dados do proprietário. O e-mail e o telefone entram também na tabela de contatos da
 * prospecção: é por ela que a resposta de e-mail (webhook do Resend) acha de qual empresa veio.
 */
export async function saveProspectOwner(agencyId: string, prospectId: string, input: unknown, actorUserId: string): Promise<{ error: string } | { ok: true }> {
  const parsed = parseOwnerInput(input);
  if ("error" in parsed) return parsed;
  const prospect = await prisma.prospect.findFirst({ where: { id: prospectId, agencyId }, select: { id: true, email: true, phone: true, ownerEmail: true, ownerPhone: true } });
  if (!prospect) return { error: "Empresa não encontrada." };
  const data = parsed.data;

  await prisma.$transaction(async (tx) => {
    await tx.prospect.update({ where: { id: prospect.id }, data });
    // Troca os contatos antigos do proprietário pelos novos (sem mexer nos da empresa nem nos de outra empresa).
    const keep = new Set([data.ownerEmail, data.ownerPhone, prospect.email?.toLowerCase(), prospect.phone]);
    const old = [prospect.ownerEmail, prospect.ownerPhone].filter((v): v is string => Boolean(v) && !keep.has(v));
    if (old.length) await tx.prospectContact.deleteMany({ where: { agencyId, prospectId: prospect.id, normalizedValue: { in: old } } });
    const fresh = [data.ownerEmail ? { type: "email", value: data.ownerEmail } : null, data.ownerPhone ? { type: "phone", value: data.ownerPhone } : null].filter((c) => c !== null);
    for (const c of fresh) {
      const taken = await tx.prospectContact.findUnique({ where: { agencyId_normalizedValue: { agencyId, normalizedValue: c.value } }, select: { id: true } });
      if (!taken) await tx.prospectContact.create({ data: { agencyId, prospectId: prospect.id, type: c.type, normalizedValue: c.value } });
    }
    await tx.auditLog.create({
      data: {
        agencyId,
        actorUserId,
        actorType: "user",
        action: "prospect.owner.updated",
        resourceType: "prospect",
        resourceId: prospect.id,
        metadata: { cnpj: Boolean(data.cnpj), name: Boolean(data.ownerName), phone: Boolean(data.ownerPhone), email: Boolean(data.ownerEmail) },
      },
    });
  });
  return { ok: true };
}
