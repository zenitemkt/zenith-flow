import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { getServerSession, getCurrentMembership } from "@/lib/session";
import { isClientRole } from "@/lib/rbac";
import { reaisToCents, DESPESA_CATEGORY_NATURES } from "@/lib/finance";
import { financeEntriesCacheTag } from "@/lib/finance-cache";
import { prisma, type FinanceEntryType, type FinanceCategoryNature } from "@zenite-mkt/db";
import { ShareError } from "@/lib/finance-shares";
import { clientDefaultShares, readEntryShares, replaceEntryShares } from "@/lib/finance-partners";
import { canSeeClient } from "@/lib/client-access";
import { generateEntryCharge, validPayerDocument, type EntryChargeInput } from "@/lib/finance-asaas";
import { isAsaasConfigured } from "@/lib/asaas";

function optionalString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

const VALID_TYPES: FinanceEntryType[] = ["RECEITA", "DESPESA"];

export async function POST(request: Request) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }
  const membership = await getCurrentMembership(session.user.id);
  if (!membership) {
    return NextResponse.json({ error: "Você não pertence a uma agência." }, { status: 403 });
  }
  if (isClientRole(membership.role)) {
    return NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const type = body?.type as FinanceEntryType | undefined;
  const description = optionalString(body?.description);
  const amount = Number(body?.amount);
  const competencyDate = new Date(body?.competencyDate);
  const dueDate = new Date(body?.dueDate);
  const categoryId = optionalString(body?.categoryId);
  const categoryName = optionalString(body?.categoryName);
  const categoryNatureRaw = body?.categoryNature as FinanceCategoryNature | undefined;
  const clientId = optionalString(body?.clientId);
  const projectId = optionalString(body?.projectId);

  if (!type || !VALID_TYPES.includes(type)) {
    return NextResponse.json({ error: "Tipo inválido." }, { status: 400 });
  }
  if (!description) {
    return NextResponse.json({ error: "Descreva o lançamento." }, { status: 400 });
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ error: "Informe um valor válido." }, { status: 400 });
  }
  if (isNaN(competencyDate.getTime()) || isNaN(dueDate.getTime())) {
    return NextResponse.json({ error: "Datas inválidas." }, { status: 400 });
  }

  let clientDoc: { name: string; document: string | null; email: string | null; phone: string | null } | null = null;
  if (clientId) {
    const client = await prisma.client.findUnique({ where: { id: clientId } });
    if (!client || client.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, client.id))) {
      return NextResponse.json({ error: "Cliente inválido." }, { status: 400 });
    }
    clientDoc = { name: client.name, document: client.document, email: client.email, phone: client.phone };
  }

  // Receita com cobrança automática no Asaas: valida tudo antes de criar o lançamento (nada fica pela metade).
  let charge: EntryChargeInput | null = null;
  const paymentMethod = body?.paymentMethod === "pix" || body?.paymentMethod === "credito" ? body.paymentMethod : null;
  const billingKind = body?.billingKind === "escopo_fechado" || body?.billingKind === "recorrente" ? body.billingKind : null;
  if (type === "RECEITA") {
    if (!billingKind) return NextResponse.json({ error: "Escolha se é escopo fechado ou serviço recorrente." }, { status: 400 });
    if (paymentMethod) {
      if (!isAsaasConfigured()) return NextResponse.json({ error: "Asaas não configurado: escolha \"Não gerar cobrança\"." }, { status: 400 });
      const cpfCnpj = validPayerDocument(optionalString(body?.payerDocument) ?? clientDoc?.document);
      const payerName = optionalString(body?.payerName) ?? clientDoc?.name ?? null;
      if (!cpfCnpj || !payerName) return NextResponse.json({ error: "Para gerar a cobrança, informe nome e CPF/CNPJ de quem paga (ou cadastre o CNPJ no cliente)." }, { status: 400 });
      let recurringPix: Pick<EntryChargeInput, "contractMonths" | "dunningDay" | "dunningTime"> = {};
      if (billingKind === "recorrente" && paymentMethod === "pix") {
        const contractMonths = Math.round(Number(body?.contractMonths));
        const dunningDay = Math.round(Number(body?.dunningDay));
        const dunningTime = typeof body?.dunningTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(body.dunningTime) ? body.dunningTime : null;
        if (!clientId) return NextResponse.json({ error: "Serviço recorrente no Pix precisa de um cliente (o link de cada mês aparece no portal dele)." }, { status: 400 });
        if (!(contractMonths >= 1 && contractMonths <= 60)) return NextResponse.json({ error: "Informe os meses de contrato (1 a 60)." }, { status: 400 });
        if (!(dunningDay >= 1 && dunningDay <= 31) || !dunningTime) return NextResponse.json({ error: "Informe o dia e a hora limite para a Milena cobrar." }, { status: 400 });
        recurringPix = { contractMonths, dunningDay, dunningTime };
      }
      const setupFee = billingKind === "recorrente" ? Number(body?.setupFee) : 0;
      if (Number.isFinite(setupFee) && setupFee >= amount) return NextResponse.json({ error: "A taxa de implementação não pode ser maior que o valor total do 1º mês." }, { status: 400 });
      charge = {
        ...recurringPix,
        setupFeeCents: Number.isFinite(setupFee) && setupFee > 0 ? reaisToCents(setupFee) : 0,
        method: paymentMethod,
        billingKind,
        installments: Math.round(Number(body?.installments) || 1),
        interestMode: body?.interestMode === "repassar" ? "repassar" : "assumir",
        payer: { name: payerName, cpfCnpj, email: optionalString(body?.payerEmail) ?? clientDoc?.email ?? null },
      };
    }
  }
  if (projectId) {
    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project || project.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, project.clientId))) {
      return NextResponse.json({ error: "Projeto inválido." }, { status: 400 });
    }
  }

  // De quem é: o que veio no formulário; se não veio nada, receita de cliente segue o padrão do cliente.
  const amountCents = reaisToCents(amount);
  let shares;
  try {
    shares =
      (await readEntryShares(prisma, membership.agencyId, body?.shares, amountCents)) ??
      (type === "RECEITA" ? await clientDefaultShares(prisma, clientId, amountCents) : []);
  } catch (error) {
    if (error instanceof ShareError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }

  const entry = await prisma.$transaction(async (tx) => {
    let finalCategoryId = categoryId;
    if (!finalCategoryId && categoryName) {
      const nature: FinanceCategoryNature =
        type === "RECEITA"
          ? "RECEITA"
          : categoryNatureRaw && DESPESA_CATEGORY_NATURES.includes(categoryNatureRaw)
            ? categoryNatureRaw
            : "DESPESA_OPERACIONAL";
      const category = await tx.financeCategory.upsert({
        where: { agencyId_name_type: { agencyId: membership.agencyId, name: categoryName, type } },
        create: { agencyId: membership.agencyId, name: categoryName, type, nature },
        update: {},
      });
      finalCategoryId = category.id;
    }

    const created = await tx.financeEntry.create({
      data: {
        agencyId: membership.agencyId,
        type,
        description,
        amountCents,
        categoryId: finalCategoryId,
        clientId,
        projectId,
        competencyDate,
        dueDate,
        billingKind: type === "RECEITA" ? billingKind : null,
        createdByUserId: session.user.id,
      },
    });
    await replaceEntryShares(tx, created.id, shares);
    await tx.financeEntryStatusHistory.create({
      data: { financeEntryId: created.id, toStatus: "PREVISTO", actorUserId: session.user.id },
    });
    await tx.auditLog.create({
      data: {
        agencyId: membership.agencyId,
        actorUserId: session.user.id,
        actorType: "user",
        action: "finance_entry.created",
        resourceType: "finance_entry",
        resourceId: created.id,
        metadata: { type, amountCents: created.amountCents, shares: shares.map((s) => ({ ...s })) },
      },
    });
    return created;
  });

  revalidateTag(financeEntriesCacheTag(membership.agencyId));
  if (!charge) return NextResponse.json({ id: entry.id }, { status: 201 });
  try {
    const result = await generateEntryCharge(entry, charge);
    // WhatsApp para enviar a cobrança: o informado no formulário ou o do cliente.
    const phone = (optionalString(body?.payerPhone) ?? clientDoc?.phone ?? "").replace(/\D/g, "");
    const whatsapp = phone ? (phone.length <= 11 ? `55${phone}` : phone) : null;
    return NextResponse.json({ id: entry.id, charge: { ...result, payerName: charge.payer.name, whatsapp } }, { status: 201 });
  } catch (error) {
    console.error("finance_entry_asaas_failed", entry.id, error);
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ id: entry.id, chargeError: `Receita criada, mas o Asaas não gerou a cobrança: ${message}` }, { status: 201 });
  }
}
