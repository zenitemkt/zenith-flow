/**
 * Quem recebe retomada automática (follow-up) da Milena:
 * - a equipe marcou/desmarcou a caixa na conversa: vale a escolha;
 * - contato que chamou a gente (tráfego ou orgânico): sim, enquanto for potencial (não desqualificado, não dispensou);
 * - conversa que a gente começou (prospecção, primeiro contato): só depois de a pessoa responder demonstrando interesse.
 * A consulta do agendador (auto-follow-up.ts) repete esta regra em SQL.
 */
export const NOT_POTENTIAL = ["desqualificado", "fora_icp", "vendedor", "objecao"];
export const SHOWED_INTEREST = ["icp", "conversando", "aquecido"];

export function followUpEligibility(c: { followUpManual: boolean | null; followUpOptOut: boolean; counterpartBot: boolean; classification: string | null; startedByContact: boolean; hasInbound: boolean }): { on: boolean; reason: string } {
  if (c.counterpartBot) return { on: false, reason: "Robô do outro lado" };
  // Dispensou depois (stop_follow_up, número errado...): vale mais que a caixa. Marcar a caixa de novo limpa isso.
  if (c.followUpOptOut) return { on: false, reason: "A pessoa dispensou o contato" };
  if (c.followUpManual !== null) return { on: c.followUpManual, reason: "Escolhido pela equipe" };
  if (c.classification && NOT_POTENTIAL.includes(c.classification)) return { on: false, reason: "Fora do perfil ou recusou" };
  if (c.startedByContact) return { on: true, reason: "O contato chamou a gente" };
  if (c.hasInbound && c.classification && SHOWED_INTEREST.includes(c.classification)) return { on: true, reason: "Respondeu com interesse" };
  return { on: false, reason: c.hasInbound ? "A gente chamou e ainda não demonstrou interesse" : "A gente chamou e não houve resposta" };
}
