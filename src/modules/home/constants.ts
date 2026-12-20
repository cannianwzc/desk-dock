import type { WidgetId } from '@/types/widget';
import type { HomeContainer, HomeStoreData, HomeWidgetPlacement, HomeWidgetSlot } from './types';

export const HOME_MODULE_ID = 'home';

export const HOME_GRID_COLS = 12;
export const HOME_ROW_PX = 64;
export const MIN_CONTAINER_COLS = 4;
export const MIN_WIDGET_COLS = 3;
export const MIN_WIDGET_ROWS = 2;
export const MAX_WIDGET_ROWS = 8;

export const DEFAULT_WIDGET_SPANS: Record<string, { colSpan: number; rowSpan: number }> = {
  clock: { colSpan: 5, rowSpan: 2 },
  launcher: { colSpan: 7, rowSpan: 2 },
  todos: { colSpan: 8, rowSpan: 3 },
  notes: { colSpan: 4, rowSpan: 3 },
  files: { colSpan: 6, rowSpan: 3 },
  clipboard: { colSpan: 6, rowSpan: 3 },
};

export function getDefaultSpanForWidget(widgetId: WidgetId): { colSpan: number; rowSpan: number } {
  return DEFAULT_WIDGET_SPANS[widgetId] ?? { colSpan: 6, rowSpan: 3 };
}

export const DEFAULT_HOME_CONTAINERS: readonly HomeContainer[] = [
  {
    id: 'container_main',
    title: '常用工作区',
    colSpan: 12,
    compact: true,
    items: [
      { instanceId: 'inst_clock', widgetId: 'clock', colSpan: 5, rowSpan: 2 },
      { instanceId: 'inst_launcher', widgetId: 'launcher', colSpan: 7, rowSpan: 2 },
      { instanceId: 'inst_todos', widgetId: 'todos', colSpan: 8, rowSpan: 3 },
      { instanceId: 'inst_notes', widgetId: 'notes', colSpan: 4, rowSpan: 3 },
    ],
  },
  {
    id: 'container_assets',
    title: '文件与剪贴板',
    colSpan: 12,
    compact: true,
    items: [
      { instanceId: 'inst_files', widgetId: 'files', colSpan: 6, rowSpan: 3 },
      { instanceId: 'inst_clipboard', widgetId: 'clipboard', colSpan: 6, rowSpan: 3 },
    ],
  },
];

export const DEFAULT_HOME_SLOTS: readonly HomeWidgetSlot[] = [
  { id: 'clock', enabled: true, size: 'half' },
  { id: 'launcher', enabled: true, size: 'half' },
  { id: 'todos', enabled: true, size: 'full' },
  { id: 'notes', enabled: true, size: 'half' },
  { id: 'files', enabled: true, size: 'half' },
  { id: 'clipboard', enabled: true, size: 'half' },
];

export function cloneDefaultContainers(): HomeContainer[] {
  return DEFAULT_HOME_CONTAINERS.map((c) => ({
    ...c,
    items: c.items.map((it): HomeWidgetPlacement => ({
      ...it,
      ...(it.config ? { config: { ...it.config } } : {}),
    })),
  }));
}

export const DEFAULT_HOME_DATA: HomeStoreData = {
  version: 2,
  containers: cloneDefaultContainers(),
  slots: DEFAULT_HOME_SLOTS.map((slot) => ({ ...slot })),
};
