import type { DockTheme } from '@/types/dock';
import type { InstalledPluginRecord } from '@/types/plugin';

const wine = {
  id: 'wine',
  name: '酒红微光',
  dark: {
    panel: '#202125',
    card: '#2a2a30',
    rail: '#1b1a20',
    glow: '#b44d70',
    dusk: '#6266aa',
    primary: '#f6f1f4',
    secondary: '#cbc3ca',
    muted: '#a9a2ac',
    accent: '#f29ab4',
    danger: '#ff988c',
    warning: '#e6c184',
    success: '#8dceba',
  },
  light: {
    panel: '#faf6f7',
    card: '#ffffff',
    rail: '#f1ebf0',
    glow: '#db7396',
    dusk: '#969ad4',
    primary: '#30252e',
    secondary: '#604f5c',
    muted: '#786773',
    accent: '#a33359',
    danger: '#b53129',
    warning: '#89530f',
    success: '#216c58',
  },
};

type Colors = typeof wine.dark;
export type Palette = typeof wine;
export type PluginTheme = Partial<Record<DockTheme, Partial<Colors>>>;

const blue: Palette = {
  id: 'blue',
  name: '雾蓝',
  dark: {
    panel: '#181a20',
    card: '#292c34',
    rail: '#161922',
    glow: '#396999',
    dusk: '#454f85',
    primary: '#f2f5f9',
    secondary: '#bdc5d2',
    muted: '#9ba5b6',
    accent: '#60cdff',
    danger: '#ff99a4',
    warning: '#efcd86',
    success: '#87d29c',
  },
  light: {
    panel: '#f6f8fb',
    card: '#ffffff',
    rail: '#edf2f9',
    glow: '#7cbcf6',
    dusk: '#a69ced',
    primary: '#141820',
    secondary: '#475060',
    muted: '#637085',
    accent: '#0067c0',
    danger: '#c42b1c',
    warning: '#925700',
    success: '#0f760f',
  },
};

export const DEFAULT_PALETTE: Palette = wine;

const keys = Object.keys(wine.dark) as (keyof Colors)[];
function linearChannel(hexPair: string) {
  const c = parseInt(hexPair, 16) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string) {
  const r = linearChannel(hex.slice(1, 3));
  const g = linearChannel(hex.slice(3, 5));
  const b = linearChannel(hex.slice(5, 7));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function parseMode(raw: unknown, mode: DockTheme): Colors | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const colors = { ...wine[mode] };
  let changed = false;
  // Never forward plugin-supplied keys, CSS expressions, URLs or alpha channels to the host.
  for (const key of keys) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) {
      colors[key] = value;
      changed = true;
    }
  }
  if (!changed) return null;
  for (const bg of [colors.panel, colors.card, colors.rail]) {
    if (contrast(colors.primary, bg) < 4.5 || contrast(colors.accent, bg) < 3) return null;
  }
  return colors;
}

export function listPalettes(plugins: InstalledPluginRecord[]): Palette[] {
  const result = [wine, blue];
  for (const { id, enabled, manifest } of plugins) {
    if (!enabled || !manifest.theme) continue;
    const dark = parseMode(manifest.theme.dark, 'dark');
    const light = parseMode(manifest.theme.light, 'light');
    if (!dark && !light) continue;
    result.push({
      id: `plugin:${id}`,
      name: manifest.name,
      dark: dark ?? wine.dark,
      light: light ?? wine.light,
    });
  }
  return result;
}

export function paletteVariables(colors: Colors) {
  const vars: Record<string, string> = {};
  for (const key of keys) vars[`--tone-${key}`] = colors[key];
  vars['--on-accent'] =
    contrast(colors.accent, '#271820') >= 4.5
      ? '#271820'
      : contrast(colors.accent, '#ffffff') >= 4.5
        ? '#ffffff'
        : '#000000';
  return vars;
}
