import { NextResponse } from "next/server";
import { prisma } from "@zenite-mkt/db";
import { teamMembership, text, toCents, toDate } from "../../shared";

const JOB_STATUS = ["contratado", "entregue", "cancelado"];

async function load(id: string) {
  const membership = await teamMembership();
  if (!membership) return { error: NextResponse.json({ error: "Acesso restrito à equipe da agência." }, { status: 403 }) } as const;
  const freelancer = await prisma.freelancer.findFirst({ where: { id, agencyId: membership.agencyId }, select: { id: true, agencyId: true } });
  if (!freelancer) return { error: NextResponse.json({ error: "Freelancer não encontrado." }, { status: 404 }) } as const;
  return { freelancer } as const;
}

function jobData(body: Record<string, unknown>) {
  const rating = typeof body.rating === "number" && body.rating >= 1 && body.rating <= 5 ? Math.round(body.rating) : null;
  return {
    title: text(body.title, 200),
    clientName: text(body.clientName, 120),
    date: toDate(body.date),
    dueDate: toDate(body.dueDate),
    amountCents: toCents(body.amount),
    status: JOB_STATUS.includes(String(body.status)) ? String(body.status) : "contratado",
    rating,
    review: text(body.review, 2000),
  };
}

function paymentData(body: Record<string, unknown>) {
  return { amountCents: toCents(body.amount), paidAt: toDate(body.paidAt), method: text(body.method, 60), notes: text(body.notes, 500), jobId: text(body.jobId, 40) };
}

/** Novo serviço (`kind: "job"`) ou pagamento (`kind: "payment"`). */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const loaded = await load(params.id);
  if ("error" in loaded) return loaded.error;
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const { id: freelancerId, agencyId } = loaded.freelancer;
  if (body.kind === "payment") {
    const d = paymentData(body);
    if (!d.amountCents || d.amountCents <= 0) return NextResponse.json({ error: "Informe o valor pago." }, { status: 400 });
    if (d.jobId && !(await prisma.freelancerJob.findFirst({ where: { id: d.jobId, freelancerId } }))) d.jobId = null;
    await prisma.freelancerPayment.create({ data: { ...d, amountCents: d.amountCents, paidAt: d.paidAt ?? new Date(), agencyId, freelancerId } });
    return NextResponse.json({ ok: true });
  }
  const d = jobData(body);
  if (!d.title) return NextResponse.json({ error: "Descreva o serviço." }, { status: 400 });
  await prisma.freelancerJob.create({ data: { ...d, title: d.title, date: d.date ?? new Date(), agencyId, freelancerId } });
  return NextResponse.json({ ok: true });
}

/** Edita um serviço (status, nota, avaliação...). Body: { itemId, ...campos }. */
export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const loaded = await load(params.id);
  if ("error" in loaded) return loaded.error;
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const d = jobData(body);
  if (!d.title) return NextResponse.json({ error: "Descreva o serviço." }, { status: 400 });
  const r = await prisma.freelancerJob.updateMany({ where: { id: String(body.itemId ?? ""), freelancerId: loaded.freelancer.id }, data: { ...d, title: d.title, date: d.date ?? new Date() } });
  if (!r.count) return NextResponse.json({ error: "Serviço não encontrado." }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request, { params }: { params: { id: string } }) {
  const loaded = await load(params.id);
  if ("error" in loaded) return loaded.error;
  const url = new URL(request.url);
  const itemId = url.searchParams.get("itemId") ?? "";
  const where = { id: itemId, freelancerId: loaded.freelancer.id };
  if (url.searchParams.get("kind") === "payment") await prisma.freelancerPayment.deleteMany({ where });
  else await prisma.freelancerJob.deleteMany({ where });
  return NextResponse.json({ ok: true });
}
