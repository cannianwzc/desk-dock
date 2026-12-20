import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';

import type { DockTheme } from './dock';
import type { ToastTone } from './module';
import type { SettingSectionSchema, SettingValuesMap } from './settings';

export type BuiltinWidgetId = 'clock' | 'todos' | 'notes' | 'launcher' | 'clipboard' | 'files';

export type PluginWidgetId = `plugin:${string}`;

export type WidgetId = BuiltinWidgetId | PluginWidgetId;

export const PLUGIN_WIDGET_PREFIX = 'plugin:';

const PLUGIN_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,27}$/;

export function isPluginWidgetId(id: string | null | undefined): id is PluginWidgetId {
  if (typeof id !== 'string' || !id.startsWith(PLUGIN_WIDGET_PREFIX)) {
    return false;
  }
  return PLUGIN_SLUG_RE.test(id.slice(PLUGIN_WIDGET_PREFIX.length));
}

export function toPluginWidgetId(pluginId: string): PluginWidgetId {
  return `${PLUGIN_WIDGET_PREFIX}${pluginId}`;
}

export function fromPluginWidgetId(id: string | null | undefined): string | null {
  return isPluginWidgetId(id) ? id.slice(PLUGIN_WIDGET_PREFIX.length) : null;
}

export type WidgetLayer = 'desktop' | 'topmost';

export type WidgetSize = 'half' | 'full';

export type WidgetRuntimeMode = 'dashboard' | 'desktop';

export interface DesktopWidgetState {
  widgetId: WidgetId;
  open: boolean;
  layer: WidgetLayer;
  opacity: number;
  x: number | null;
  y: number | null;
  width: number;
  height: number;
}

export interface WidgetComponentProps {
  mode: WidgetRuntimeMode;
  isVisible: boolean;
  size: WidgetSize;
  theme?: DockTheme;
  styleRevision?: string;
  /** 首页多实例独立配置覆盖（缺省时自动读取组件全局默认配置） */
  instanceConfig?: SettingValuesMap;
  onOpenModule?: (moduleId: string) => void;
  onRequestFocus?: () => void;
  acquireDragLock?: () => () => void;
  notify: (message: string, tone?: ToastTone, durationMs?: number) => void;
}

export interface WidgetDefinition {
  id: WidgetId;
  name: string;
  description: string;
  defaultSize: WidgetSize;
  targetModuleId?: string;
  accentGradient: string;
  icon: LucideIcon;
  component: ComponentType<WidgetComponentProps>;
  /** 标识该微组件是否来自模块商店动态扩展 */
  isPlugin?: boolean;
  pluginId?: string;
  /** 声明式应用专属设置项（内置积木与商店扩展统一复用） */
  settingsSchema?: readonly SettingSectionSchema[];
}
