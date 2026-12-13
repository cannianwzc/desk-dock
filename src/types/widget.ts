import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';

import type { ToastTone } from './module';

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
}
