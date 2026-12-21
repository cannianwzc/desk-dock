import { listen, type UnlistenFn } from '@tauri-apps/api/event';

import type { DockEdge, DockStateSnapshot, DockTheme, ResizeDirection } from '@/types/dock';
import { invokeBridge, isTauriRuntime } from './runtime';

const DOCK_STATE_EVENT = 'dock://state-changed';

/**
 * Stateful in-memory preview adapter for `npm run dev` browser mode so toggling theme, pin,
 * edge, opacity, modules, and background images behaves consistently across calls.
 */
const previewState: DockStateSnapshot = {
  stateVersion: 1,
  expanded: true,
  pinned: false,
  edge: 'right',
  theme: 'dark',
  paletteId: 'wine',
  nativeBackdrop: false,
  hasLightBg: false,
  hasDarkBg: false,
  bgOpacity: 0.42,
  bgRevision: 1,
  enabledModules: [
    'home',
    'desktop-organizer',
    'file-shelf',
    'clipboard-history',
    'quick-notes',
    'quick-launcher',
  ],
};

const previewBgUrls: Record<DockTheme, string | null> = {
  light: null,
  dark: null,
};

let previewAutostart = false;

const previewListeners = new Set<(snapshot: DockStateSnapshot) => void>();

function commitPreview(patch: Partial<DockStateSnapshot>): DockStateSnapshot {
  Object.assign(previewState, patch, { stateVersion: previewState.stateVersion + 1 });
  const snap: DockStateSnapshot = {
    ...previewState,
    enabledModules: [...previewState.enabledModules],
  };
  for (const listener of previewListeners) {
    listener(snap);
  }
  return snap;
}

export const dockBridge = {
  async getState(): Promise<DockStateSnapshot> {
    if (!isTauriRuntime()) {
      return { ...previewState, enabledModules: [...previewState.enabledModules] };
    }
    return invokeBridge<DockStateSnapshot>('dock_get_state');
  },

  async setExpanded(expanded: boolean): Promise<DockStateSnapshot> {
    if (!isTauriRuntime()) {
      return commitPreview({ expanded });
    }
    return invokeBridge<DockStateSnapshot>('dock_set_expanded', { expanded });
  },

  async setPinned(pinned: boolean): Promise<DockStateSnapshot> {
    if (!isTauriRuntime()) {
      return commitPreview({ pinned, expanded: pinned || previewState.expanded });
    }
    return invokeBridge<DockStateSnapshot>('dock_set_pinned', { pinned });
  },

  async setEdge(edge: DockEdge): Promise<DockStateSnapshot> {
    if (!isTauriRuntime()) {
      return commitPreview({ edge });
    }
    return invokeBridge<DockStateSnapshot>('dock_set_edge', { edge });
  },

  async setTheme(theme: DockTheme): Promise<DockStateSnapshot> {
    if (!isTauriRuntime()) {
      return commitPreview({ theme });
    }
    return invokeBridge<DockStateSnapshot>('dock_set_theme', { theme });
  },

  async setPalette(paletteId: string): Promise<DockStateSnapshot> {
    if (!isTauriRuntime()) return commitPreview({ paletteId });
    return invokeBridge<DockStateSnapshot>('dock_set_palette', { paletteId });
  },

  async setEnabledModules(enabledModules: string[]): Promise<DockStateSnapshot> {
    if (!isTauriRuntime()) {
      return commitPreview({ enabledModules: [...enabledModules] });
    }
    return invokeBridge<DockStateSnapshot>('dock_set_enabled_modules', { enabledModules });
  },

  async setDragActive(active: boolean): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('dock_set_drag_active', { active });
  },

  async beginDrag(): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('dock_begin_drag');
  },

  async beginResize(direction: ResizeDirection): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('dock_begin_resize', { direction });
  },

  async updateResize(): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('dock_update_resize');
  },

  async endResize(): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('dock_end_resize');
  },

  async setFocusable(focusable: boolean): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('dock_set_focusable', { focusable });
  },

  async saveBackground(
    theme: DockTheme,
    extension: string,
    base64Data: string,
  ): Promise<DockStateSnapshot> {
    if (!isTauriRuntime()) {
      const mime =
        extension === 'png' ? 'image/png' : extension === 'webp' ? 'image/webp' : 'image/jpeg';
      previewBgUrls[theme] = `data:${mime};base64,${base64Data}`;
      return commitPreview({
        hasLightBg: Boolean(previewBgUrls.light),
        hasDarkBg: Boolean(previewBgUrls.dark),
        bgRevision: previewState.bgRevision + 1,
      });
    }
    return invokeBridge<DockStateSnapshot>('dock_save_background', {
      theme,
      extension,
      base64Data,
    });
  },

  async clearBackground(theme: DockTheme): Promise<DockStateSnapshot> {
    if (!isTauriRuntime()) {
      previewBgUrls[theme] = null;
      return commitPreview({
        hasLightBg: Boolean(previewBgUrls.light),
        hasDarkBg: Boolean(previewBgUrls.dark),
        bgRevision: previewState.bgRevision + 1,
      });
    }
    return invokeBridge<DockStateSnapshot>('dock_clear_background', { theme });
  },

  async setBgOpacity(opacity: number): Promise<DockStateSnapshot> {
    if (!isTauriRuntime()) {
      return commitPreview({ bgOpacity: opacity });
    }
    return invokeBridge<DockStateSnapshot>('dock_set_bg_opacity', { opacity });
  },

  async readBackground(theme: DockTheme): Promise<string | null> {
    if (!isTauriRuntime()) {
      return previewBgUrls[theme];
    }
    return invokeBridge<string | null>('dock_read_background', { theme });
  },

  async getAutostart(): Promise<boolean> {
    if (!isTauriRuntime()) {
      return previewAutostart;
    }
    return invokeBridge<boolean>('dock_get_autostart');
  },

  async setAutostart(enabled: boolean): Promise<boolean> {
    if (!isTauriRuntime()) {
      previewAutostart = enabled;
      return previewAutostart;
    }
    return invokeBridge<boolean>('dock_set_autostart', { enabled });
  },

  async onStateChanged(handler: (snapshot: DockStateSnapshot) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      previewListeners.add(handler);
      return () => {
        previewListeners.delete(handler);
      };
    }
    return listen<DockStateSnapshot>(DOCK_STATE_EVENT, (event) => {
      handler(event.payload);
    });
  },
};
