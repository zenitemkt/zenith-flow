/** Categorias do YouTube que um canal pode escolher no Brasil (id da API → nome). */
export const YT_CATEGORIES: [string, string][] = [
  ["27", "Educação"],
  ["28", "Ciência e tecnologia"],
  ["22", "Pessoas e blogs"],
  ["26", "Guias e estilo"],
  ["24", "Entretenimento"],
  ["25", "Notícias e política"],
  ["23", "Comédia"],
  ["17", "Esportes"],
  ["10", "Música"],
  ["1", "Filmes e animação"],
  ["2", "Autos e veículos"],
  ["15", "Animais"],
  ["19", "Viagens e eventos"],
  ["20", "Jogos"],
];

/** Padrão quando o canal ainda não tem categoria escolhida: conteúdo de agência é educativo. */
export const YT_DEFAULT_CATEGORY = "27";

export const isYouTubeCategory = (id: unknown): id is string => typeof id === "string" && YT_CATEGORIES.some(([c]) => c === id);
export const youtubeCategoryName = (id: string | null | undefined) => YT_CATEGORIES.find(([c]) => c === (id || YT_DEFAULT_CATEGORY))?.[1] ?? "Educação";

/** Hashtags da legenda viram tags do vídeo quando nenhuma tag foi escrita (até 500 caracteres no total). */
export function tagsFromHashtags(caption: string): string[] {
  const out: string[] = [];
  let total = 0;
  for (const m of caption.matchAll(/#([\p{L}\p{N}_]+)/gu)) {
    const tag = m[1]!;
    if (out.includes(tag) || total + tag.length > 500) continue;
    out.push(tag);
    total += tag.length + 1;
  }
  return out;
}
