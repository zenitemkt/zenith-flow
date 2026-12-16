import type { ProviderId } from "./providers";
import type { MeteredService } from "./meter";

/**
 * Todos os serviços que o portal usa, pagos ou gratuitos (levantado das
 * variáveis de ambiente e integrações em 2026-12-16; ASSISTANT_WA_WABA_ID, OPENAI_ADMIN_KEY e VERCEL_USAGE_TOKEN cadastrados no mesmo dia). `live` = leitura ao vivo
 * do painel do provedor; `metered` = consumo medido pelo próprio portal.
 */
export interface ServiceInfo {
  id: string;
  name: string;
  group: "Infraestrutura" | "Inteligência artificial" | "Mensagens" | "Dados e prospecção" | "Integrações gratuitas";
  plan: string;
  usedFor: string;
  live?: ProviderId;
  metered?: MeteredService;
  /** Limites gratuitos conhecidos, mostrados quando não há leitura ao vivo. */
  limits?: string;
  dashboardUrl?: string;
  /** Tem saldo pré-pago (crédito) que vale acompanhar. */
  prepaid?: boolean;
  /** Grátis sem cota de uso que importe pro portal. */
  noQuota?: boolean;
  /** Etiqueta quando não há limite medível (explica o porquê). */
  quotaLabel?: string;
}

export const SERVICES: ServiceInfo[] = [
  { id: "neon", name: "Neon (banco de dados)", group: "Infraestrutura", plan: "Free", usedFor: "Todos os dados do portal", live: "neon", limits: "100 CU-h de computação, 0,5 GB de armazenamento e 5 GB de tráfego por mês", dashboardUrl: "https://console.neon.tech" },
  { id: "vercel", name: "Vercel (hospedagem)", group: "Infraestrutura", plan: "Hobby (grátis)", usedFor: "Portal e site hubzenite.com.br", live: "vercel", limits: "Também há 10 GB de Function Storage (versões antigas guardadas), que a Vercel não informa por aqui.", dashboardUrl: "https://vercel.com/dashboard/usage" },
  { id: "r2", name: "Cloudflare R2 (arquivos)", group: "Infraestrutura", plan: "Grátis até 10 GB", usedFor: "Artes, vídeos e anexos", live: "r2", limits: "10 GB, 1 milhão de gravações e 10 milhões de leituras por mês", dashboardUrl: "https://dash.cloudflare.com" },
  { id: "cronjob", name: "cron-job.org", group: "Infraestrutura", plan: "Grátis", usedFor: "Chamadas a cada minuto (posts agendados, Milena)", noQuota: true, limits: "Grátis sem cota de uso: tarefas ilimitadas, intervalo mínimo de 1 minuto e resposta em até 30 segundos por chamada.", dashboardUrl: "https://console.cron-job.org" },
  { id: "github", name: "GitHub", group: "Infraestrutura", plan: "Grátis", usedFor: "Código do portal e do site, rotinas do blog", noQuota: true, dashboardUrl: "https://github.com" },
  { id: "anthropic", name: "Claude API (Anthropic)", group: "Inteligência artificial", plan: "Pago por uso (crédito pré-pago)", usedFor: "Milena no WhatsApp, concorrentes, avaliações, prospecção", live: "anthropic", metered: "anthropic", prepaid: true, dashboardUrl: "https://platform.claude.com/settings/billing" },
  { id: "claude_subscription", name: "Assinatura Claude (rotinas)", group: "Inteligência artificial", plan: "Assinatura mensal", usedFor: "Artigos do blog (diário e extraordinários)", quotaLabel: "Limite só no claude.ai", limits: "Sem cobrança por artigo. A assinatura tem limite por 5 horas e por semana, que a Anthropic só mostra em claude.ai, em Configurações, Uso. Não existe leitura por sistema.", dashboardUrl: "https://claude.ai/settings/usage" },
  { id: "openai", name: "OpenAI", group: "Inteligência artificial", plan: "Pago por uso (crédito pré-pago)", usedFor: "Transcrição de áudios do WhatsApp", live: "openai", metered: "openai", prepaid: true, dashboardUrl: "https://platform.openai.com/settings/organization/billing" },
  { id: "whatsapp", name: "WhatsApp Cloud API (Meta)", group: "Mensagens", plan: "Pago por mensagem de modelo", usedFor: "Milena: respostas, lembretes e avisos", live: "whatsapp", metered: "whatsapp", limits: "Conversa dentro de 24h é grátis. Modelos (marketing, utilidade) são cobrados pela Meta.", dashboardUrl: "https://business.facebook.com/wa/manage/insights" },
  { id: "resend", name: "Resend (e-mail)", group: "Mensagens", plan: "Free", usedFor: "Propostas, convites, prospecção por e-mail", metered: "resend", limits: "3.000 e-mails por mês e 100 por dia", dashboardUrl: "https://resend.com/emails" },
  { id: "apify", name: "Apify", group: "Dados e prospecção", plan: "Free (US$ 5 de crédito grátis por mês)", usedFor: "Busca de empresas no Google Maps (Prospecção)", live: "apify", metered: "apify", dashboardUrl: "https://console.apify.com/billing" },
  { id: "google_places", name: "Google Places API", group: "Dados e prospecção", plan: "Cota gratuita mensal do Google Cloud", usedFor: "Dados de empresas e concorrentes", metered: "google_places", limits: "Cota grátis do Google por tipo de consulta: 1.000 buscas e 1.000 detalhes de empresa por mês (os campos de nota, telefone e site são do nível Enterprise). Acima disso, cobra no cartão do Google Cloud.", dashboardUrl: "https://console.cloud.google.com/apis/dashboard" },
  { id: "meta_graph", noQuota: true, name: "Meta (Instagram e Facebook)", group: "Integrações gratuitas", plan: "Grátis", usedFor: "Publicação, métricas, mini-chat, anúncios", limits: "Limite de chamadas por hora por conta" },
  { id: "google_free", noQuota: true, name: "Google (Search Console, Meu Negócio, Drive, Agenda, PageSpeed)", group: "Integrações gratuitas", plan: "Grátis", usedFor: "SEO, avaliações, arquivos, reuniões, velocidade do site" },
  { id: "asaas", name: "Asaas", group: "Integrações gratuitas", plan: "Taxa por cobrança", usedFor: "Boletos e Pix dos clientes", live: "asaas", quotaLabel: "Sem cota, taxa por cobrança", dashboardUrl: "https://www.asaas.com" },
];

export const FEATURE_LABEL: Record<string, string> = {
  assistente_whatsapp: "Milena (WhatsApp)",
  concorrentes_ideias: "Concorrentes: ideias de conteúdo",
  concorrentes_relatorio: "Concorrentes: relatório",
  concorrentes_analise: "Concorrentes: análise",
  avaliacoes_google: "Respostas de avaliações Google",
  prospeccao_respostas: "Prospecção: respostas",
  prospeccao_v2: "Prospecção V2",
  transcricao_audio: "Transcrição de áudios",
  modelo: "Mensagens de modelo (cobradas)",
  conversa_24h: "Mensagens na janela de 24h (grátis)",
  email: "E-mails enviados",
  prospeccao: "Buscas da prospecção",
  busca: "Consultas",
  outros: "Outros",
};
