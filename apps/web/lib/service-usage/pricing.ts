/**
 * Preços de lista usados pra ESTIMAR custo no momento da chamada (USD).
 * O valor real vem das APIs de custo de cada provedor quando a chave admin
 * estiver configurada (lib/service-usage/providers.ts). Conferido em 2026-12-16.
 */

/** USD por milhão de tokens. cacheRead/cacheWrite ausentes = 0,1x e 1,25x da entrada. */
const ANTHROPIC_PRICES: Record<string, { input: number; output: number; cacheRead?: number }> = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5": { input: 5, output: 25 },
  "claude-opus-4-8": { input: 5, output: 25 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-sonnet-4-6": { input: 3, output: 15 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-haiku-4-5": { input: 1, output: 5 },
};

export interface AnthropicUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

export function anthropicCostUsd(model: string, usage: AnthropicUsage): number {
  const key = Object.keys(ANTHROPIC_PRICES).find((k) => model === k || model.startsWith(`${k}-`)) ?? "claude-sonnet-5-5";
  const p = ANTHROPIC_PRICES[key]!;
  const cacheRead = p.cacheRead ?? p.input * 0.1;
  const cacheWrite = p.input * 1.25;
  return (
    ((usage.input_tokens ?? 0) * p.input +
      (usage.output_tokens ?? 0) * p.output +
      (usage.cache_read_input_tokens ?? 0) * cacheRead +
      (usage.cache_creation_input_tokens ?? 0) * cacheWrite) /
    1_000_000
  );
}

/** Transcrição da OpenAI, USD por minuto de áudio (preço de lista). */
export function transcriptionCostUsd(model: string, seconds: number): number {
  const perMinute = model.includes("mini") ? 0.003 : 0.006;
  return (seconds / 60) * perMinute;
}
