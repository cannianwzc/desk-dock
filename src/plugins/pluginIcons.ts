import {
  Bot,
  Code2,
  Globe,
  type LucideIcon,
  Puzzle,
  Sparkles,
  Terminal,
  Timer,
  Wrench,
} from 'lucide-react';

const ICON_MAP: Record<string, LucideIcon> = {
  timer: Timer,
  sparkles: Sparkles,
  code: Code2,
  globe: Globe,
  terminal: Terminal,
  bot: Bot,
  wrench: Wrench,
  puzzle: Puzzle,
};

export function resolvePluginIcon(iconName?: string): LucideIcon {
  if (!iconName) return Puzzle;
  return ICON_MAP[iconName.toLowerCase()] ?? Puzzle;
}

export function buildPluginGradient(accentColor?: string, accentGradient?: string): string {
  if (accentGradient && /^linear-gradient\([0-9a-zA-Z#%,.\s-]+\)$/.test(accentGradient.trim())) {
    return accentGradient.trim();
  }
  const base = accentColor && /^#[0-9a-fA-F]{6}$/.test(accentColor) ? accentColor : '#0A84FF';
  return `linear-gradient(135deg, ${base} 0%, color-mix(in srgb, ${base} 72%, #111827) 100%)`;
}
