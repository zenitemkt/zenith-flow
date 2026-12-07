import { nextFinanceDunningAt, processFinanceDunning } from "@/lib/finance-asaas";
import { nextCheckoutReminderAt, processCheckoutReminders } from "@/lib/start-checkout";
import { prisma } from "@zenite-mkt/db";
import { cancelBooking, confirmBookingEvent, loadAssistant, runConversationTurn } from "./agent";
import { nextAutoFollowUpWakeTimes, runAutoFollowUps } from "./auto-follow-up";
import { formatSlot, formatTimeOnly } from "./calendar";
import { firstName } from "./form-outreach";
import { notifyPartners } from "./notify";
import { raiseSystemAlert } from "@/lib/system-alerts";
import { WARM_NUDGE_MS, inBusinessHours, nextBusinessMoment } from "@/lib/prospecting/script";
import { sendButtonTemplate, sendButtons, sendText } from "./whatsapp";

/** Agenda a resposta da assistente para daqui a `seconds` (cada mensagem nova empurra o prazo). */
export function replyAt(seconds: number) {
  return new Date(Date.now() + seconds * 1000);
}

/** Lead apertou Confirmar/Remarcar no lembrete. */
export async function handleLeadButton(agencyId: string, buttonId: string) {
  const { config } = await loadAssistant(agencyId);
  const [action, bookingId] = buttonId.split("_");
  const booking = await prisma.assistantBooking.findFirst({ where: { id: bookingId, agencyId }, include: { conversation: true } });
  if (!booking || booking.status === "cancelled") return;
  const conv = booking.conversation;
  if (action === "confirm") {
    await prisma.assistantBooking.update({ where: { id: booking.id }, data: { status: "confirmed" } });
    await sendText(conv.phone, `Combinado! Aqui está o link da reunião de ${formatSlot(booking.startsAt)}:\n${booking.meetUrl ?? "(o link chega em instantes)"}`);
    await notifyPartners(config, `${config.name}: ${conv.profileName ?? "contato"} (+${conv.phone}) confirmou a reunião de ${formatSlot(booking.startsAt)}.\n${booking.meetUrl ?? ""}`);
  } else if (action === "cancel") {
    await cancelBooking(booking.id, config, "pelo lembrete");
    await prisma.assistantMessage.create({
      data: {
        conversationId: conv.id,
        role: "user",
        content:
          "[sistema] A pessoa pediu pra remarcar a reunião pelo lembrete. Pergunte qual dia e horário funciona melhor pra ela — não ofereça horários de cara. Quando ela responder o dia, chame check_availability com date=AAAA-MM-DD desse dia e ofereça os horários livres daquele dia (se tiver mais de um, espalhe entre manhã e tarde). Conduza até marcar o novo horário.",
      },
    });
    await prisma.assistantConversation.update({ where: { id: conv.id }, data: { replyDueAt: replyAt(5), mode: "bot" } });
  }
}

/** Sócio apertou Confirmar/Não posso no pedido de horário com pouca antecedência. */
export async function handlePartnerButton(agencyId: string, buttonId: string) {
  const { config } = await loadAssistant(agencyId);
  const [action, bookingId] = buttonId.split("_");
  const booking = await prisma.assistantBooking.findFirst({ where: { id: bookingId, agencyId, status: "pending_partner" } });
  if (!booking) return; // outro sócio já decidiu
  if (action === "approve") {
    await confirmBookingEvent(booking.id, config);
    await prisma.assistantMessage.create({ data: { conversationId: booking.conversationId, role: "user", content: `[sistema] Os sócios confirmaram o horário ${formatSlot(booking.startsAt)}. Avise a pessoa que está agendado.` } });
  } else {
    await prisma.assistantBooking.update({ where: { id: booking.id }, data: { status: "cancelled" } });
    await prisma.assistantMessage.create({ data: { conversationId: booking.conversationId, role: "user", content: `[sistema] Os sócios não podem em ${formatSlot(booking.startsAt)}. Peça desculpas e ofereça horários com mais antecedência.` } });
  }
  await prisma.assistantConversation.update({ where: { id: booking.conversationId }, data: { replyDueAt: replyAt(5) } });
}

/**
 * Quando a próxima rodada tem trabalho (lib/cron-wake.ts): resposta pendente, aprovação de sócio que
 * expira, lembrete de confirmação e aviso de início. Espelha as condições de `processAssistantQueue`.
 * Só olha até ~25h à frente — o cron-wake nunca dorme além da próxima hora cheia.
 */
export async function nextAssistantWorkAt(now = new Date()): Promise<Date[]> {
  const [firstReply, pending, upcoming] = await Promise.all([
    prisma.assistantConversation.aggregate({ where: { mode: "bot", replyDueAt: { not: null } }, _min: { replyDueAt: true } }),
    prisma.assistantBooking.findMany({ where: { status: "pending_partner" }, select: { agencyId: true, createdAt: true } }),
    prisma.assistantBooking.findMany({
      where: {
        status: { in: ["scheduled", "confirmed"] },
        startsAt: { gt: new Date(now.getTime() - 15 * 60_000), lt: new Date(now.getTime() + 25 * 3_600_000) },
        OR: [{ status: "scheduled", reminderSentAt: null }, { status: "confirmed", startNoticeSentAt: null }],
      },
      select: { agencyId: true, status: true, startsAt: true },
    }),
  ]);
  const candidates: Date[] = [];
  if (firstReply._min.replyDueAt) candidates.push(firstReply._min.replyDueAt);
  const dunning = await nextFinanceDunningAt();
  if (dunning) candidates.push(dunning);
  const checkout = await nextCheckoutReminderAt(now);
  if (checkout) candidates.push(checkout);
  // Lead aquecido ainda sem lembrete: acorda 15 min depois (fora do horário comercial, só às 8h).
  const warm = await prisma.assistantConversation.aggregate({ where: { classification: "aquecido", mode: "human", warmAt: { not: null }, warmNudgedAt: null }, _min: { warmAt: true } });
  if (warm._min.warmAt) candidates.push(nextBusinessMoment(new Date(Math.max(warm._min.warmAt.getTime() + WARM_NUDGE_MS, now.getTime() + 60_000))));

  const configs = new Map<string, Awaited<ReturnType<typeof loadAssistant>>>();
  const assistantOf = async (agencyId: string) => {
    if (!configs.has(agencyId)) configs.set(agencyId, await loadAssistant(agencyId));
    return configs.get(agencyId)!;
  };
  for (const booking of pending) {
    const { config } = await assistantOf(booking.agencyId);
    candidates.push(new Date(booking.createdAt.getTime() + config.meeting.partnerApprovalTimeoutMinutes * 60_000));
  }
  for (const booking of upcoming) {
    const { enabled, config } = await assistantOf(booking.agencyId);
    if (!enabled) continue;
    if (booking.status === "scheduled") {
      if (booking.startsAt <= now) continue; // lembrete só sai antes do início
      // processAssistantQueue só enxerga reuniões nas próximas 24h e lembra `confirmHoursBefore` antes.
      candidates.push(new Date(booking.startsAt.getTime() - Math.min(config.reminders.confirmHoursBefore, 24) * 3_600_000));
    } else if (config.reminders.sendStartNotice) {
      candidates.push(booking.startsAt);
    }
  }
  candidates.push(...(await nextAutoFollowUpWakeTimes(now)));
  return candidates;
}

/** Rodada do agendador (chamada a cada minuto): respostas vencidas, aprovações expiradas, lembretes e aviso de início. */
export async function processAssistantQueue(): Promise<Record<string, number>> {
  const now = new Date();
  const stats = { replies: 0, expired: 0, reminders: 0, startNotices: 0, followUps: 0, warmNudges: 0, dunning: 0, checkoutReminders: 0 };
  stats.dunning = await processFinanceDunning(now).catch((e) => {
    console.error("finance_dunning_round_failed", e);
    return 0;
  });
  stats.checkoutReminders = await processCheckoutReminders(now).catch((e) => {
    console.error("checkout_reminders_failed", e);
    return 0;
  });

  const due = await prisma.assistantConversation.findMany({ where: { replyDueAt: { lte: now }, mode: "bot", counterpartBot: false }, select: { id: true, replyDueAt: true }, take: 20 });
  for (const conv of due) {
    // Trava otimista: só quem conseguir limpar o prazo responde (evita resposta dobrada se duas rodadas se cruzarem).
    const claimed = await prisma.assistantConversation.updateMany({ where: { id: conv.id, replyDueAt: conv.replyDueAt }, data: { replyDueAt: null } });
    if (claimed.count === 0) continue;
    await runConversationTurn(conv.id);
    stats.replies++;
  }

  const pending = await prisma.assistantBooking.findMany({ where: { status: "pending_partner" }, select: { id: true, agencyId: true, createdAt: true } });
  for (const booking of pending) {
    const { config } = await loadAssistant(booking.agencyId);
    if (now.getTime() - booking.createdAt.getTime() < config.meeting.partnerApprovalTimeoutMinutes * 60_000) continue;
    await handlePartnerButton(booking.agencyId, `deny_${booking.id}`);
    stats.expired++;
  }

  const upcoming = await prisma.assistantBooking.findMany({ where: { status: { in: ["scheduled", "confirmed"] }, startsAt: { gt: new Date(now.getTime() - 15 * 60_000), lt: new Date(now.getTime() + 24 * 3_600_000) } }, include: { conversation: true } });
  for (const booking of upcoming) {
    const { enabled, config } = await loadAssistant(booking.agencyId);
    if (!enabled) continue;
    const phone = booking.conversation.phone;
    if (booking.status === "scheduled" && !booking.reminderSentAt && booking.startsAt.getTime() - now.getTime() <= config.reminders.confirmHoursBefore * 3_600_000 && booking.startsAt > now) {
      const reminderText = `Oi! Lembrando da nossa reunião hoje, ${formatSlot(booking.startsAt)}, pelo Google Meet. Posso confirmar?`;
      try {
        await sendButtons(phone, reminderText, [
          { id: `confirm_${booking.id}`, title: "Confirmar" },
          { id: `cancel_${booking.id}`, title: "Remarcar" },
        ]);
      } catch {
        // Janela de 24h fechada (reunião marcada há dias sem troca de mensagem desde então) — cai no modelo aprovado.
        const template = process.env.ASSISTANT_MEETING_REMINDER_TEMPLATE;
        if (template) {
          const name = firstName(booking.conversation.profileName) || "tudo bem";
          // Esse modelo foi aprovado na Meta como "Portuguese (POR)" (pt_PT), não pt_BR como os demais.
          await sendButtonTemplate(phone, template, [name, formatTimeOnly(booking.startsAt)], [`confirm_${booking.id}`, `cancel_${booking.id}`], "pt_PT").catch((e) =>
            console.error("assistant_reminder_failed", booking.id, e),
          );
        } else console.error("assistant_reminder_failed", booking.id, "ASSISTANT_MEETING_REMINDER_TEMPLATE ausente.");
      }
      await prisma.assistantBooking.update({ where: { id: booking.id }, data: { reminderSentAt: now } });
      stats.reminders++;
    }
    if (booking.status === "confirmed" && config.reminders.sendStartNotice && !booking.startNoticeSentAt && booking.startsAt <= now) {
      await sendText(phone, `Estamos te aguardando, a reunião começa agora:\n${booking.meetUrl ?? ""}`.trim()).catch((e) => console.error("assistant_start_notice_failed", booking.id, e));
      await prisma.assistantBooking.update({ where: { id: booking.id }, data: { startNoticeSentAt: now } });
      stats.startNotices++;
    }
  }

  stats.followUps = (await runAutoFollowUps(now)).sent;
  stats.warmNudges = await nudgeIdleWarmLeads(now);
  return stats;
}

/**
 * Lead aquecido da prospecção esfria rápido: se ninguém da equipe respondeu em 15 min (no horário
 * comercial), lembra os sócios uma vez no WhatsApp e no sino. Quem já respondeu só é marcado.
 */
async function nudgeIdleWarmLeads(now: Date): Promise<number> {
  if (!inBusinessHours(now)) return 0;
  const idle = await prisma.assistantConversation.findMany({
    where: { classification: "aquecido", mode: "human", warmNudgedAt: null, warmAt: { lte: new Date(now.getTime() - WARM_NUDGE_MS) } },
    select: { id: true, agencyId: true, phone: true, profileName: true, warmAt: true },
    take: 20,
  });
  let sent = 0;
  for (const conv of idle) {
    const claimed = await prisma.assistantConversation.updateMany({ where: { id: conv.id, warmNudgedAt: null }, data: { warmNudgedAt: now } });
    if (claimed.count === 0) continue;
    const answered = await prisma.assistantMessage.count({ where: { conversationId: conv.id, role: "partner", createdAt: { gt: conv.warmAt! } } });
    if (answered) continue;
    const { config } = await loadAssistant(conv.agencyId);
    const who = conv.profileName ?? `+${conv.phone}`;
    const minutes = Math.round((now.getTime() - conv.warmAt!.getTime()) / 60_000);
    if (config.notifications.onWarmLead) await notifyPartners(config, `⏰ Lead quente sem resposta: ${who} demonstrou interesse há ${minutes} min. Lead quente esfria rápido: respondam pelo WhatsApp Business da ${config.name} ou em Conversas.`).catch(() => false);
    await raiseSystemAlert({
      agencyId: conv.agencyId,
      key: `prospecting-warm:${conv.id}`,
      category: "AUTOMATION",
      severity: "WARNING",
      title: `Lead aquecido sem resposta: ${who}`,
      detail: `Demonstrou interesse há ${minutes} min e ninguém da equipe respondeu ainda.`,
      href: `/conversas?c=wa:${conv.id}`,
    }).catch((e) => console.error("prospect_warm_nudge_alert_failed", conv.id, e));
    sent++;
  }
  return sent;
}
