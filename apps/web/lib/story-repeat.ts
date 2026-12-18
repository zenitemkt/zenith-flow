/** Story recorrente: o mesmo Story agendado em vários dias (mesma hora de cada rede). */

export type StoryRepeatRule =
  | { mode: "none" }
  | { mode: "daily"; days: number }
  | { mode: "weekly"; weekdays: number[]; until: string };

/** Teto de publicações de uma recorrência (evita agendar meses de Stories por engano). */
export const STORY_REPEAT_MAX = 60;
/** Até quantos dias depois da primeira data a recorrência pode ir. */
export const STORY_REPEAT_MAX_DAYS = 90;

const DAY_MS = 86_400_000;
const isYmd = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const toUtc = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`);
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Datas (AAAA-MM-DD) da recorrência, começando pela data escolhida no formulário. */
export function buildRepeatDates(base: string, rule: StoryRepeatRule): string[] {
  if (!isYmd(base)) return [];
  if (rule.mode === "none") return [base];
  const start = toUtc(base);
  if (rule.mode === "daily") {
    const days = Math.max(1, Math.min(STORY_REPEAT_MAX, Math.floor(rule.days) || 1));
    return Array.from({ length: days }, (_, i) => fromUtc(start + i * DAY_MS));
  }
  if (!isYmd(rule.until) || !rule.weekdays.length) return [base];
  const end = Math.min(toUtc(rule.until), start + STORY_REPEAT_MAX_DAYS * DAY_MS);
  const out = [base];
  for (let t = start + DAY_MS; t <= end && out.length < STORY_REPEAT_MAX; t += DAY_MS) {
    if (rule.weekdays.includes(new Date(t).getUTCDay())) out.push(fromUtc(t));
  }
  return out;
}

/** Datas extras válidas vindas do formulário (sem a primeira, sem repetidas, dentro dos limites). */
export function parseExtraDates(value: unknown, base: string): string[] {
  if (!Array.isArray(value) || !isYmd(base)) return [];
  const start = toUtc(base);
  const dates = [...new Set(value.filter((v): v is string => typeof v === "string" && isYmd(v)))]
    .filter((d) => toUtc(d) > start && toUtc(d) <= start + STORY_REPEAT_MAX_DAYS * DAY_MS)
    .sort();
  return dates.slice(0, STORY_REPEAT_MAX - 1);
}

/** Mesmo horário em outro dia (Brasília não tem horário de verão: basta somar os dias). */
export function shiftToDate(at: Date, base: string, date: string): Date {
  return new Date(at.getTime() + (toUtc(date) - toUtc(base)));
}
