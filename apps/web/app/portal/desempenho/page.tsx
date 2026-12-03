import { requirePortalContext } from "@/lib/portal";
import { getChannelPerformance } from "@/lib/channel-metrics";
import { ChannelPerformanceView } from "@/app/_components/ChannelPerformanceView";
import { PageHeader } from "../_components/ui";

export const dynamic = "force-dynamic";

/** Somente leitura: os números dos canais que o cliente tem conectados. */
export default async function PortalDesempenhoPage() {
  const { client } = await requirePortalContext();
  const data = await getChannelPerformance(client.id);
  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Desempenho" description="Como cada canal seu está evoluindo mês a mês, com as metas combinadas com a equipe." />
      <ChannelPerformanceView data={data} theme="dark" />
    </div>
  );
}
