import { useLayoutEffect, useMemo } from 'react';

import type { DockTheme } from '@/types/dock';
import type { InstalledPluginRecord } from '@/types/plugin';
import { DEFAULT_PALETTE, listPalettes, paletteVariables } from './palettes';

/** Each WebView resolves the shared selection against its own installed-plugin snapshot. */
export function usePalette(mode: DockTheme, id: string, plugins: InstalledPluginRecord[]) {
  const palettes = useMemo(() => listPalettes(plugins), [plugins]);
  const active = palettes.find((p) => p.id === id) ?? DEFAULT_PALETTE;
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = mode;
    root.dataset.palette = active.id;
    for (const [key, value] of Object.entries(paletteVariables(active[mode]))) {
      root.style.setProperty(key, value);
    }
    window.dispatchEvent(new Event('deskdock:palette'));
  }, [mode, active]);
  return { palettes, active };
}
