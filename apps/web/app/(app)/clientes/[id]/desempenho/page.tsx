import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@zenite-mkt/db";
import { requireSessionAndMembership } from "@/lib/session";
import { canSeeClient } from "@/lib/client-access";
import { CHANNEL_METRICS, PLATFORM_LABEL, getChannelPerformance } from "@/lib/channel-metrics";
import { ChannelPerformanceView } from "@/app/_components/ChannelPerformanceView";
import { PerformanceActions } from "./PerformanceActions";

export const dynamic = "force-dynamic";

export default async function ClientPerformancePage({ params }: { params: { id: string } }) {
  const { session, membership } = await requireSessionAndMembership();
  if (!session || !membership) redirect("/login");
  const client = await prisma.client.findUnique({ where: { id: params.id }, select: { id: true, name: true, agencyId: true } });
  if (!client || client.agencyId !== membership.agencyId || !(await canSeeClient(membership.agencyId, session.user.id, client.id))) notFound();
  const data = await getChannelPerformance(client.id);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={`/clientes/${client.id}`} className="text-xs font-semibold text-[#667085] hover:underline">← {client.name}</Link>
          <h1 className="text-xl font-semibold text-[#101828]">Desempenho dos canais</h1>
          <p className="text-sm text-[#667085]">Números orgânicos de cada canal conectado, comparando o cliente só com ele mesmo. Atualiza todo dia às 5h. O cliente vê esta mesma tela no portal.</p>
        </div>
        <PerformanceActions
          clientId={client.id}
          channels={data.channels.map((c) => ({ platform: c.platform, label: PLATFORM_LABEL[c.platform], metrics: CHANNEL_METRICS[c.platform].filter((m) => m.kind !== "rate").map((m) => ({ key: m.key, label: m.label, kind: m.kind })), goals: c.goals, since: c.since }))}
        />
      </div>
      <ChannelPerformanceView data={data} />
    </div>
  );
}
