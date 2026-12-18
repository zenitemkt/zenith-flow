import type { ReactNode } from "react";
import { Facebook, Instagram, Linkedin, MapPin, Youtube } from "lucide-react";
import { TikTokIcon } from "@/components/TikTokIcon";

export type ChannelGroup = "META" | "GOOGLE" | "YOUTUBE" | "LINKEDIN" | "TIKTOK";

const GROUPS: Record<ChannelGroup, { label: string; color: string; icons: typeof Instagram[] }> = {
  META: { label: "Instagram e Facebook", color: "#E1306C", icons: [Instagram, Facebook] },
  GOOGLE: { label: "Google Meu Negócio", color: "#34A853", icons: [MapPin] },
  YOUTUBE: { label: "YouTube", color: "#FF0000", icons: [Youtube] },
  LINKEDIN: { label: "LinkedIn", color: "#0A66C2", icons: [Linkedin] },
  TIKTOK: { label: "TikTok", color: "#FE2C55", icons: [TikTokIcon as unknown as typeof Instagram] },
};

/** Cor de cada rede: a mesma da seção dela no formulário e do botão de marcar a rede. */
export function platformColor(platform: string): string {
  if (platform === "INSTAGRAM" || platform === "FACEBOOK") return GROUPS.META.color;
  if (platform === "GOOGLE_BUSINESS") return GROUPS.GOOGLE.color;
  if (platform === "YOUTUBE") return GROUPS.YOUTUBE.color;
  if (platform === "LINKEDIN") return GROUPS.LINKEDIN.color;
  if (platform === "TIKTOK") return GROUPS.TIKTOK.color;
  return "#101828";
}

/**
 * Seção com tudo que é próprio de um canal no formulário de publicação. Cor e ícone identificam
 * a rede; quem chama só renderiza a seção quando a rede está marcada (desmarcou, some inteira).
 */
export function ChannelSection({ group, children }: { group: ChannelGroup; children: ReactNode }) {
  const g = GROUPS[group];
  return (
    <section className="overflow-hidden rounded-xl border border-[#E4E7EC] bg-white" style={{ borderLeft: `4px solid ${g.color}` }} aria-label={g.label}>
      <header className="flex items-center gap-2 border-b border-[#EEF0F3] px-3 py-2">
        <span className="flex items-center gap-1" style={{ color: g.color }}>
          {g.icons.map((Icon, i) => (
            <Icon key={i} size={16} aria-hidden />
          ))}
        </span>
        <span className="text-sm font-semibold text-[#101828]">{g.label}</span>
      </header>
      <div className="flex flex-col gap-3 p-3">{children}</div>
    </section>
  );
}
