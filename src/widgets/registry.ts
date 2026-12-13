import { CheckSquare, ClipboardList, Clock, FolderKanban, Zap } from 'lucide-react';

import type { WidgetDefinition, WidgetId } from '@/types/widget';
import { ClipboardWidget } from './ClipboardWidget';
import { ClockWidget } from './ClockWidget';
import { FilesWidget } from './FilesWidget';
import { LauncherWidget } from './LauncherWidget';
import { TodosWidget } from './TodosWidget';

/**
 * DeskDock 统一微组件注册中心：
 * 同一套微组件既可拼装在「自定义首页」的 Bento 面板中，也可一键「固定到桌面」作为独立桌面小组件运行。
 */
export const WIDGET_REGISTRY: readonly WidgetDefinition[] = [
  {
    id: 'clock',
    name: '时钟问候',
    description: '实时时间、日期星期与时段问候',
    defaultSize: 'full',
    accentGradient: 'linear-gradient(135deg, #0ea5e9 0%, #2563eb 100%)',
    icon: Clock,
    component: ClockWidget,
  },
  {
    id: 'todos',
    name: '今日待办',
    description: '快速勾选完成与内联新增待办事项',
    defaultSize: 'full',
    targetModuleId: 'quick-notes',
    accentGradient: 'linear-gradient(135deg, #f59e0b 0%, #ea580c 100%)',
    icon: CheckSquare,
    component: TodosWidget,
  },
  {
    id: 'launcher',
    name: '高频快捷指令',
    description: '一键触发截图、锁屏、常用网页与本地应用',
    defaultSize: 'full',
    targetModuleId: 'quick-launcher',
    accentGradient: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
    icon: Zap,
    component: LauncherWidget,
  },
  {
    id: 'files',
    name: '常用文件格',
    description: '一键直达当前分组的常用文件与目录',
    defaultSize: 'full',
    targetModuleId: 'file-shelf',
    accentGradient: 'linear-gradient(135deg, #0078d4 0%, #0ea5e9 100%)',
    icon: FolderKanban,
    component: FilesWidget,
  },
  {
    id: 'clipboard',
    name: '最近剪贴板',
    description: '展示最近复制内容，点击即刻粘贴',
    defaultSize: 'full',
    targetModuleId: 'clipboard-history',
    accentGradient: 'linear-gradient(135deg, #0d9488 0%, #10b981 100%)',
    icon: ClipboardList,
    component: ClipboardWidget,
  },
];

const VALID_WIDGET_IDS = new Set<string>(WIDGET_REGISTRY.map((w) => w.id));

export function isValidWidgetId(raw: string | null | undefined): raw is WidgetId {
  return typeof raw === 'string' && VALID_WIDGET_IDS.has(raw);
}

export function getWidgetById(id: WidgetId): WidgetDefinition | undefined {
  return WIDGET_REGISTRY.find((w) => w.id === id);
}
