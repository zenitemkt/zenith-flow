/** "Qua 18/12 às 11:00" (Brasília), para mostrar onde um post da fila vai cair. */
export function formatSlot(iso: string): string {
  const d = new Date(iso);
  const wd = new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "America/Sao_Paulo" }).format(d).replace(".", "");
  const day = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" }).format(d);
  const time = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).format(d);
  return `${wd.charAt(0).toUpperCase()}${wd.slice(1)} ${day} às ${time}`;
}
