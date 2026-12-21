import { listen, type UnlistenFn } from '@tauri-apps/api/event';

import type { ResizeDirection } from '@/types/dock';
import type { DesktopWidgetState, WidgetId, WidgetLayer } from '@/types/widget';
import { invokeBridge, isTauriRuntime } from './runtime';

const WIDGETS_CHANGED_EVENT = 'widgets://changed';
const DOCK_NAVIGATE_MODULE_EVENT = 'dock://navigate-module';

const PREVIEW_DEFAULTS: DesktopWidgetState[] = [
  {
    widgetId: 'clock',
    open: false,
    layer: 'desktop',
    opacity: 0.18,
    x: null,
    y: null,
    width: 264,
    height: 148,
  },
  {
    widgetId: 'todos',
    open: false,
    layer: 'desktop',
    opacity: 0.18,
    x: null,
    y: null,
    width: 304,
    height: 340,
  },
  {
    widgetId: 'launcher',
    open: false,
    layer: 'desktop',
    opacity: 0.18,
    x: null,
    y: null,
    width: 304,
    height: 276,
  },
  {
    widgetId: 'clipboard',
    open: false,
    layer: 'desktop',
    opacity: 0.18,
    x: null,
    y: null,
    width: 304,
    height: 320,
  },
  {
    widgetId: 'files',
    open: false,
    layer: 'desktop',
    opacity: 0.18,
    x: null,
    y: null,
    width: 304,
    height: 296,
  },
];

const previewListeners = new Set<(states: DesktopWidgetState[]) => void>();

function emitPreview() {
  const snapshot = PREVIEW_DEFAULTS.map((item) => ({ ...item }));
  for (const fn of previewListeners) {
    fn(snapshot);
  }
}

export const widgetBridge = {
  async listStates(): Promise<DesktopWidgetState[]> {
    if (!isTauriRuntime()) {
      return PREVIEW_DEFAULTS.map((item) => ({ ...item }));
    }
    return invokeBridge<DesktopWidgetState[]>('widget_list_states');
  },

  async openWidget(widgetId: WidgetId, layer?: WidgetLayer): Promise<DesktopWidgetState> {
    if (!isTauriRuntime()) {
      let target = PREVIEW_DEFAULTS.find((w) => w.widgetId === widgetId);
      if (!target) {
        target = {
          widgetId,
          open: true,
          layer: layer ?? 'desktop',
          opacity: 0.18,
          x: null,
          y: null,
          width: 312,
          height: 268,
          collapsed: false,
        };
        PREVIEW_DEFAULTS.push(target);
      } else {
        target.open = true;
        if (layer) target.layer = layer;
      }
      emitPreview();
      return { ...target };
    }
    return invokeBridge<DesktopWidgetState>('widget_open', {
      widgetId,
      layer: layer ?? null,
    });
  },

  async closeWidget(widgetId: WidgetId): Promise<void> {
    if (!isTauriRuntime()) {
      const target = PREVIEW_DEFAULTS.find((w) => w.widgetId === widgetId);
      if (target) {
        target.open = false;
        emitPreview();
      }
      return;
    }
    await invokeBridge<void>('widget_close', { widgetId });
  },

  async closeAllWidgets(): Promise<void> {
    if (!isTauriRuntime()) {
      for (const item of PREVIEW_DEFAULTS) {
        item.open = false;
      }
      emitPreview();
      return;
    }
    await invokeBridge<void>('widget_close_all');
  },

  async setLayer(widgetId: WidgetId, layer: WidgetLayer): Promise<DesktopWidgetState> {
    if (!isTauriRuntime()) {
      const target = PREVIEW_DEFAULTS.find((w) => w.widgetId === widgetId) ?? PREVIEW_DEFAULTS[0];
      if (!target) {
        throw new Error('Unknown widget');
      }
      target.layer = layer;
      emitPreview();
      return { ...target };
    }
    return invokeBridge<DesktopWidgetState>('widget_set_layer', { widgetId, layer });
  },

  async setOpacity(widgetId: WidgetId, opacity: number): Promise<DesktopWidgetState> {
    if (!isTauriRuntime()) {
      const target = PREVIEW_DEFAULTS.find((w) => w.widgetId === widgetId) ?? PREVIEW_DEFAULTS[0];
      if (!target) {
        throw new Error('Unknown widget');
      }
      target.opacity = Math.max(0.04, Math.min(0.96, opacity));
      emitPreview();
      return { ...target };
    }
    return invokeBridge<DesktopWidgetState>('widget_set_opacity', { widgetId, opacity });
  },

  async setCollapsed(widgetId: WidgetId, collapsed: boolean): Promise<DesktopWidgetState> {
    if (!isTauriRuntime()) {
      const target = PREVIEW_DEFAULTS.find((w) => w.widgetId === widgetId) ?? PREVIEW_DEFAULTS[0];
      if (!target) {
        throw new Error('Unknown widget');
      }
      target.collapsed = collapsed;
      emitPreview();
      return { ...target };
    }
    return invokeBridge<DesktopWidgetState>('widget_set_collapsed', { widgetId, collapsed });
  },

  async beginDrag(widgetId: WidgetId): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('widget_begin_drag', { widgetId });
  },

  async beginResize(widgetId: WidgetId, direction: ResizeDirection): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('widget_begin_resize', { widgetId, direction });
  },

  async updateResize(widgetId: WidgetId): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('widget_update_resize', { widgetId });
  },

  async endResize(widgetId: WidgetId): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('widget_end_resize', { widgetId });
  },

  async persistBounds(widgetId: WidgetId): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('widget_persist_bounds', { widgetId });
  },

  async setFocusable(widgetId: WidgetId, focusable: boolean): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('widget_set_focusable', { widgetId, focusable });
  },

  async openModuleInMain(moduleId: string): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('widget_open_in_main', { moduleId });
  },

  async onWidgetsChanged(handler: (states: DesktopWidgetState[]) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      previewListeners.add(handler);
      return () => {
        previewListeners.delete(handler);
      };
    }
    return listen<DesktopWidgetState[]>(WIDGETS_CHANGED_EVENT, (event) => {
      handler(event.payload);
    });
  },

  async onNavigateModule(handler: (moduleId: string) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<string>(DOCK_NAVIGATE_MODULE_EVENT, (event) => {
      handler(event.payload);
    });
  },
};
