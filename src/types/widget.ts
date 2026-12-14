import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';

import type { ToastTone } from './module';
import type { SettingSectionSchema } from './settings';

export type WidgetId = 'clock' | 'todos' | 'launcher' | 'clipboard' | 'files';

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
  onOpenModule?: (moduleId: string) => void;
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
  /** 声明式应用专属设置项（未来新增 AI 积木等可直接使用 toggle/segmented/select/slider/text/secret） */
  settingsSchema?: readonly SettingSectionSchema[];
}
