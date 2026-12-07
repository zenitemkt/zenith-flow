/**
 * Configuração da assistente virtual de WhatsApp (Milena). Fica em
 * `AssistantSettings.config` e é editada pelo painel /automacoes/assistente.
 * Os valores padrão são as regras combinadas com o Gabriel em 2026-10-26/27.
 */
export interface AssistantConfig {
  name: string;
  model: string;
  /** Espera, em segundos, depois da ÚLTIMA mensagem da pessoa antes de responder. */
  replyDelaySeconds: number;
  icp: {
    minAdBudget: number;
    minManagementFee: number;
    preferredRegion: string;
    preferPhysicalBusiness: boolean;
    notes: string;
  };
  entryProduct: {
    name: string;
    description: string;
    priceCard: number;
    maxInstallments: number;
    pricePix: number;
    deliveryBusinessDays: number;
    training: string;
    /** O que já vem incluso na entrega. */
    includes: string;
    /** Suporte depois da entrega. */
    support: string;
    /** Detalhe do que é entregue (usado quando perguntam exatamente o que vem). */
    deliverables: string;
    suggestedAdBudget: number;
  };
  meeting: {
    durationMinutes: number;
    pitch: string;
    weekdays: number[]; // 0 = domingo
    morning: { start: string; end: string };
    afternoon: { start: string; end: string };
    saturdayMorningOnly: boolean;
    preferMorning: boolean;
    partnerApprovalUnderHours: number;
    partnerApprovalTimeoutMinutes: number;
    /** Agendas consultadas para saber se o horário está livre. */
    calendarIds: string[];
    /** Agenda onde o evento é criado (ex.: "Reunião de vendas"). */
    targetCalendarId: string;
    /** E-mails convidados para a reunião (sócios). */
    attendeeEmails: string[];
  };
  reminders: {
    confirmHoursBefore: number;
    sendStartNotice: boolean;
  };
  /** Retomada automática de contato com lead que recebeu mensagem nossa e não respondeu. */
  followUp: {
    autoEnabled: boolean;
  };
  conversation: {
    guaranteeOnlyIfAsked: boolean;
    guaranteeText: string;
    neverDiscussManagementPrice: boolean;
    useSpin: boolean;
    dismissSellers: boolean;
    extraInstructions: string;
  };
  notifications: {
    groupId: string;
    partnerPhones: string[];
    onNewContact: boolean;
    onHumanRequest: boolean;
    onBooking: boolean;
    onCancellation: boolean;
    /** Lead quente da prospecção (resposta positiva à mensagem 3) e lembrete se ninguém responder em 15 min. */
    onWarmLead: boolean;
  };
  payment: {
    provider: string;
    pixKey: string;
    pixConfirmation: "gateway" | "manual";
  };
}

export const DEFAULT_ASSISTANT_CONFIG: AssistantConfig = {
  name: "Milena",
  model: "claude-sonnet-5-5",
  replyDelaySeconds: 120,
  icp: {
    minAdBudget: 800,
    minManagementFee: 1200,
    preferredRegion: "Americana e região",
    preferPhysicalBusiness: true,
    notes: "Sem restrição de segmento. Preferência por negócios físicos de Americana e região.",
  },
  entryProduct: {
    name: "START",
    description:
      "Para quem vai anunciar pela primeira vez. A gente organiza o Instagram e o Facebook para passar uma imagem profissional, cria o Perfil da Empresa no Google e sobe as primeiras campanhas de conversão na Meta ou no Google. Depois ensina o gerenciamento básico para a pessoa tocar sozinha, sem pagar gestão todo mês. Quando o faturamento crescer, ela pode contratar a gestão mensal para escalar e se dedicar à operação.",
    priceCard: 1500,
    maxInstallments: 12,
    pricePix: 1200,
    deliveryBusinessDays: 7,
    training:
      "Um encontro online ao vivo (por videochamada) de cerca de 2 horas, no ritmo da pessoa, ensinando o gerenciamento básico: orçamento, subir criativo novo e o dia a dia das campanhas.",
    suggestedAdBudget: 500,
    includes: "A configuração da conta de anúncios está inclusa na entrega, assim como a verificação da empresa junto ao Google ou à Meta.",
    support: "Depois da entrega e do treinamento, 30 dias de suporte num WhatsApp exclusivo, para erros e problemas que aparecerem ao subir novos anúncios ou campanhas.",
    deliverables: "Instagram e Facebook: foto de perfil, descrição otimizada para SEO, capa, destaques e as três primeiras postagens do perfil, que podem ficar fixadas à escolha da pessoa. Perfil da Empresa no Google (Google Meu Negócio): 4 publicações, uma por semana ao longo de um mês. Anúncios: variações de imagens e vídeos para as campanhas. A campanha da Meta tem 5 anúncios em imagem e 3 em vídeo. Captação dos vídeos, duas opções: a própria empresa grava seguindo um roteiro que a Zenite envia, ou a Zenite manda um videomaker para gravar de forma profissional, com custo extra das horas do profissional. A edição dos vídeos fica por conta da Zenite e está inclusa no valor do pacote.",
  },
  meeting: {
    durationMinutes: 30,
    pitch: "Uma reunião rápida, de no máximo 30 minutos, pelo Google Meet, para entender o seu negócio e a sua necessidade.",
    weekdays: [1, 2, 3, 4, 5, 6],
    morning: { start: "08:00", end: "12:00" },
    afternoon: { start: "13:30", end: "17:00" },
    saturdayMorningOnly: true,
    preferMorning: true,
    partnerApprovalUnderHours: 24,
    partnerApprovalTimeoutMinutes: 30,
    calendarIds: [],
    targetCalendarId: "",
    attendeeEmails: [],
  },
  reminders: {
    confirmHoursBefore: 2,
    sendStartNotice: true,
  },
  followUp: {
    autoEnabled: true,
  },
  conversation: {
    guaranteeOnlyIfAsked: true,
    guaranteeText:
      "Se a empresa contratar a gestão e não gostar do primeiro mês, pode pedir o reembolso do valor do mês. No primeiro mês o contrato não tem multa de cancelamento.",
    neverDiscussManagementPrice: true,
    useSpin: true,
    dismissSellers: true,
    extraInstructions: "",
  },
  notifications: {
    groupId: "",
    partnerPhones: [],
    onNewContact: true,
    onHumanRequest: true,
    onBooking: true,
    onCancellation: true,
    onWarmLead: true,
  },
  payment: {
    provider: "",
    pixKey: "",
    pixConfirmation: "gateway",
  },
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Mescla o que está salvo com os padrões, campo a campo, ignorando tipos errados. */
export function mergeAssistantConfig(stored: unknown): AssistantConfig {
  const merge = (base: unknown, incoming: unknown): unknown => {
    if (isObject(base)) {
      const out: Record<string, unknown> = { ...base };
      if (isObject(incoming)) for (const key of Object.keys(base)) out[key] = merge(base[key], incoming[key]);
      return out;
    }
    if (Array.isArray(base)) return Array.isArray(incoming) ? incoming : base;
    return typeof incoming === typeof base ? incoming : base;
  };
  return merge(DEFAULT_ASSISTANT_CONFIG, stored) as AssistantConfig;
}
