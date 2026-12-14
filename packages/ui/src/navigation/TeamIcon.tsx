import { createLucideIcon } from "lucide-react";

/** Três pessoas agrupadas (a do meio na frente) — ícone da seção Equipe. */
export const TeamIcon = createLucideIcon("Team", [
  ["circle", { cx: "12", cy: "7.5", r: "3", key: "head-center" }],
  ["path", { d: "M6.5 20v-1.5a4 4 0 0 1 4-4h3a4 4 0 0 1 4 4V20", key: "body-center" }],
  ["circle", { cx: "5.5", cy: "9.5", r: "2.5", key: "head-left" }],
  ["path", { d: "M2 19v-1a3.5 3.5 0 0 1 3.5-3.5h.8", key: "body-left" }],
  ["circle", { cx: "18.5", cy: "9.5", r: "2.5", key: "head-right" }],
  ["path", { d: "M22 19v-1a3.5 3.5 0 0 0-3.5-3.5h-.8", key: "body-right" }],
]);
