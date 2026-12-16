import { describe, expect, it } from "vitest";
import { anthropicCostUsd, transcriptionCostUsd } from "./pricing";

describe("preços estimados", () => {
  it("Sonnet 5.5: 1M de entrada + 1M de saída = US$ 12", () => {
    expect(anthropicCostUsd("claude-sonnet-5-5", { input_tokens: 1_000_000, output_tokens: 1_000_000 })).toBeCloseTo(12);
  });
  it("cache lido sai bem mais barato que entrada normal", () => {
    expect(anthropicCostUsd("claude-opus-5-5", { cache_read_input_tokens: 1_000_000 })).toBeCloseTo(0.2);
  });
  it("modelo desconhecido cai no preço do Sonnet", () => {
    expect(anthropicCostUsd("claude-novo-x", { output_tokens: 1_000_000 })).toBeCloseTo(10);
  });
  it("whisper-1: 10 minutos = US$ 0,06", () => {
    expect(transcriptionCostUsd("whisper-1", 600)).toBeCloseTo(0.06);
  });
});
