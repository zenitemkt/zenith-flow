import { waitUntil } from "@vercel/functions";
import { recordUsage } from "./meter";
import { anthropicCostUsd, transcriptionCostUsd } from "./pricing";

/**
 * Mede o consumo das APIs pagas sem mexer em cada chamada: envolve o `fetch`
 * global do servidor e, quando o destino é um provedor conhecido, lê o uso da
 * resposta (tokens, segundos de áudio, mensagens, e-mails) e soma no balde do
 * dia (ServiceUsageDaily). O recurso que fez a chamada vem do cabeçalho
 * interno `x-zf-feature`, removido antes de a requisição sair.
 */
const FEATURE_HEADER = "x-zf-feature";
let installed = false;

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

/** Tira o cabeçalho interno e devolve o nome do recurso. */
function takeFeature(init: RequestInit | undefined): string | null {
  const headers = init?.headers;
  if (!headers) return null;
  if (headers instanceof Headers) {
    const value = headers.get(FEATURE_HEADER);
    headers.delete(FEATURE_HEADER);
    return value;
  }
  if (Array.isArray(headers)) {
    const index = headers.findIndex(([k]) => k.toLowerCase() === FEATURE_HEADER);
    if (index < 0) return null;
    const value = headers[index]![1];
    headers.splice(index, 1);
    return value;
  }
  const record = headers as Record<string, string>;
  const key = Object.keys(record).find((k) => k.toLowerCase() === FEATURE_HEADER);
  if (!key) return null;
  const value = record[key]!;
  init!.headers = Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
  return value;
}

function bodyJson(init: RequestInit | undefined): Record<string, unknown> | null {
  if (typeof init?.body !== "string") return null;
  try {
    return JSON.parse(init.body) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function meter(url: string, init: RequestInit | undefined, feature: string | null, response: Response): Promise<void> {
  const method = (init?.method ?? "GET").toUpperCase();
  if (url.startsWith("https://api.anthropic.com/v1/messages") && method === "POST") {
    if (!response.ok) return recordUsage({ service: "anthropic", feature: feature ?? "outros", units: 0 });
    const data = (await response.clone().json().catch(() => null)) as { model?: string; usage?: Parameters<typeof anthropicCostUsd>[1] } | null;
    const model = data?.model ?? String(bodyJson(init)?.model ?? "");
    const usage = data?.usage ?? {};
    return recordUsage({
      service: "anthropic",
      feature: feature ?? "outros",
      inputTokens: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
      outputTokens: usage.output_tokens ?? 0,
      costUsd: anthropicCostUsd(model, usage),
    });
  }
  if (url.startsWith("https://api.openai.com/v1/audio/transcriptions")) {
    const data = (await response.clone().json().catch(() => null)) as { duration?: number; usage?: { seconds?: number } } | null;
    const seconds = Number(data?.duration ?? data?.usage?.seconds ?? 0);
    const model = init?.body instanceof FormData ? String(init.body.get("model") ?? "whisper-1") : "whisper-1";
    return recordUsage({ service: "openai", feature: feature ?? "transcricao_audio", units: seconds, costUsd: transcriptionCostUsd(model, seconds) });
  }
  if (/^https:\/\/graph\.facebook\.com\/v[\d.]+\/\d+\/messages/.test(url) && method === "POST") {
    if (!response.ok) return;
    const type = String(bodyJson(init)?.type ?? "text");
    // Modelo (template) é cobrado pela Meta; texto livre dentro da janela de 24h é grátis.
    return recordUsage({ service: "whatsapp", feature: type === "template" ? "modelo" : "conversa_24h", units: 1 });
  }
  if (url.startsWith("https://api.resend.com/emails") && method === "POST") {
    if (!response.ok) return;
    const batch = url.includes("/batch");
    const count = batch ? (JSON.parse(typeof init?.body === "string" ? init.body : "[]") as unknown[]).length : 1;
    return recordUsage({ service: "resend", feature: feature ?? "email", units: count });
  }
  if (url.startsWith("https://api.apify.com/v2/") && /\/runs|run-sync/.test(url) && method === "POST") {
    const data = (await response.clone().json().catch(() => null)) as { data?: { usageTotalUsd?: number } } | null;
    return recordUsage({ service: "apify", feature: feature ?? "prospeccao", units: 1, costUsd: Number(data?.data?.usageTotalUsd ?? 0) });
  }
  if (url.startsWith("https://places.googleapis.com/") || url.startsWith("https://maps.googleapis.com/maps/api/place")) {
    return recordUsage({ service: "google_places", feature: feature ?? (url.includes(":searchText") ? "busca" : "detalhes"), units: 1 });
  }
}

export function installUsageInterceptor(): void {
  if (installed) return;
  installed = true;
  const original = globalThis.fetch;
  globalThis.fetch = async function meteredFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = urlOf(input);
    const feature = takeFeature(init);
    const response = await original(input, init);
    if (/^https:\/\/(api\.anthropic\.com|api\.openai\.com|graph\.facebook\.com|api\.resend\.com|api\.apify\.com|places\.googleapis\.com|maps\.googleapis\.com)\//.test(url)) {
      const task = meter(url, init, feature, response).catch((error) => console.error("service_usage_meter_failed", error));
      try {
        waitUntil(task);
      } catch {
        // fora do contexto de requisição (script local): a promessa segue sozinha.
      }
    }
    return response;
  } as typeof fetch;
}
