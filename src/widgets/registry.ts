import { CheckSquare, ClipboardList, Clock, FolderKanban, Zap } from 'lucide-react';
import { type ComponentType, createElement, memo } from 'react';

import { buildPluginGradient, resolvePluginIcon } from '@/plugins/pluginIcons';
import {
  type InstalledPluginRecord,
  normalizePluginSettingsSchema,
  toPluginTabId,
} from '@/types/plugin';
import {
  fromPluginWidgetId,
  isPluginWidgetId,
  toPluginWidgetId,
  type WidgetComponentProps,
  type WidgetDefinition,
  type WidgetId,
} from '@/types/widget';
import { ClipboardWidget } from './ClipboardWidget';
import { ClockWidget } from './ClockWidget';
import { FilesWidget } from './FilesWidget';
import { LauncherWidget } from './LauncherWidget';
import { PluginWidgetBody } from './PluginWidget';
import { TodosWidget } from './TodosWidget';
import { useInstalledPlugins } from './useInstalledPlugins';

/**
 * DeskDock 统一微组件与专属设置注册中心：
 * 同一套微组件既可拼装在「自定义首页」的 Bento 面板中，也可一键「固定到桌面」作为独立桌面小组件运行；
 * 每个组件通过 `settingsSchema` 声明专属配置项，由通用 `AppSettingsView` 自动渲染并跨窗口持久化。
 */
export const WIDGET_REGISTRY: readonly WidgetDefinition[] = [
  {
    id: 'clock',
    name: '时钟问候',
    description: '实时时间、日期星期与时段问候',
    defaultSize: 'half',
    accentGradient: 'linear-gradient(135deg, #0ea5e9 0%, #2563eb 100%)',
    icon: Clock,
    component: ClockWidget,
    settingsSchema: [
      {
        id: 'clock-display',
        title: '时钟与问候显示',
        fields: [
          {
            key: 'hourFormat',
            type: 'segmented',
            label: '时间制式',
            options: [
              { value: '24h', label: '24 小时制' },
              { value: '12h', label: '12 小时制' },
            ],
            defaultValue: '24h',
          },
          {
            key: 'showSeconds',
            type: 'toggle',
            label: '显示秒数',
            description: '关闭后每分钟刷新一次，更加安静省电',
            defaultValue: true,
          },
          {
            key: 'showDate',
            type: 'toggle',
            label: '显示日期与星期',
            defaultValue: true,
          },
          {
            key: 'customSubtitle',
            type: 'text',
            label: '自定义问候语',
            description: '留空则按早/中/晚时段自动问候',
            placeholder: '例如：专注当下，高效完成今日目标',
            maxLength: 32,
            defaultValue: '',
          },
        ],
      },
    ],
  },
  {
    id: 'todos',
    name: '待办与便签',
    description: '同屏展示待办清单与便签卡片，支持快速勾选与录入',
    defaultSize: 'half',
    targetModuleId: 'quick-notes',
    accentGradient: 'linear-gradient(135deg, #f59e0b 0%, #ea580c 100%)',
    icon: CheckSquare,
    component: TodosWidget,
    settingsSchema: [
      {
        id: 'todos-display',
        title: '内容展示与录入',
        fields: [
          {
            key: 'displayMode',
            type: 'segmented',
            label: '展示范围',
            description: '自由控制首页卡片与桌面透明框展示的内容类型',
            options: [
              { value: 'all', label: '待办 + 便签' },
              { value: 'todo', label: '仅待办' },
              { value: 'note', label: '仅便签' },
            ],
            defaultValue: 'all',
          },
          {
            key: 'defaultAddKind',
            type: 'segmented',
            label: '快捷输入框默认类型',
            options: [
              { value: 'todo', label: '新建待办' },
              { value: 'note', label: '新建便签' },
            ],
            defaultValue: 'todo',
          },
          {
            key: 'showCompleted',
            type: 'toggle',
            label: '显示已完成待办',
            defaultValue: false,
          },
          {
            key: 'maxItems',
            type: 'slider',
            label: '最多显示条数',
            min: 3,
            max: 12,
            step: 1,
            unit: ' 条',
            defaultValue: 6,
          },
        ],
      },
    ],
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
    settingsSchema: [
      {
        id: 'launcher-layout',
        title: '排版与数量',
        fields: [
          {
            key: 'columns',
            type: 'segmented',
            label: '每行列数',
            options: [
              { value: '2', label: '2 列' },
              { value: '3', label: '3 列' },
              { value: '4', label: '4 列' },
            ],
            defaultValue: '3',
          },
          {
            key: 'maxItems',
            type: 'slider',
            label: '最多显示指令数',
            min: 2,
            max: 12,
            step: 1,
            unit: ' 个',
            defaultValue: 6,
          },
        ],
      },
    ],
  },
  {
    id: 'files',
    name: '常用文件格',
    description: '一键直达常用文件与文件夹索引',
    defaultSize: 'full',
    targetModuleId: 'file-shelf',
    accentGradient: 'linear-gradient(135deg, #0078d4 0%, #0ea5e9 100%)',
    icon: FolderKanban,
    component: FilesWidget,
    settingsSchema: [
      {
        id: 'files-display',
        title: '展示规则',
        fields: [
          {
            key: 'scope',
            type: 'segmented',
            label: '文件来源',
            options: [
              { value: 'activeGroup', label: '当前分组优先' },
              { value: 'all', label: '全部分组' },
            ],
            defaultValue: 'activeGroup',
          },
          {
            key: 'columns',
            type: 'segmented',
            label: '每行列数',
            options: [
              { value: '2', label: '2 列' },
              { value: '3', label: '3 列' },
            ],
            defaultValue: '3',
          },
          {
            key: 'maxItems',
            type: 'slider',
            label: '最多显示文件数',
            min: 2,
            max: 12,
            step: 1,
            unit: ' 个',
            defaultValue: 6,
          },
        ],
      },
    ],
  },
  {
    id: 'clipboard',
    name: '最近剪贴板',
    description: '展示最近复制内容，点击即刻粘贴或复制',
    defaultSize: 'full',
    targetModuleId: 'clipboard-history',
    accentGradient: 'linear-gradient(135deg, #0d9488 0%, #10b981 100%)',
    icon: ClipboardList,
    component: ClipboardWidget,
    settingsSchema: [
      {
        id: 'clipboard-behavior',
        title: '展示与点击行为',
        fields: [
          {
            key: 'clickAction',
            type: 'segmented',
            label: '点击条目动作',
            options: [
              { value: 'paste', label: '直接回贴' },
              { value: 'copy', label: '仅复制到剪贴板' },
            ],
            defaultValue: 'paste',
          },
          {
            key: 'showImages',
            type: 'toggle',
            label: '显示图片截图记录',
            defaultValue: true,
          },
          {
            key: 'maxItems',
            type: 'slider',
            label: '最多显示条数',
            min: 2,
            max: 10,
            step: 1,
            unit: ' 条',
            defaultValue: 5,
          },
        ],
      },
    ],
  },
];

const VALID_BUILTIN_WIDGET_IDS = new Set<string>(WIDGET_REGISTRY.map((w) => w.id));

export function isValidWidgetId(raw: string | null | undefined): raw is WidgetId {
  return typeof raw === 'string' && (VALID_BUILTIN_WIDGET_IDS.has(raw) || isPluginWidgetId(raw));
}

export function getWidgetById(id: WidgetId): WidgetDefinition | undefined {
  return WIDGET_REGISTRY.find((w) => w.id === id);
}

export function getWidgetByModuleId(moduleId: string): WidgetDefinition | undefined {
  return WIDGET_REGISTRY.find((w) => w.targetModuleId === moduleId);
}

const pluginComponentCache = new Map<string, ComponentType<WidgetComponentProps>>();

function getPluginWidgetComponent(pluginId: string): ComponentType<WidgetComponentProps> {
  const existing = pluginComponentCache.get(pluginId);
  if (existing) {
    return existing;
  }
  const BoundPluginWidget = memo(function BoundPluginWidget(props: WidgetComponentProps) {
    const { plugins } = useInstalledPlugins();
    const plugin = plugins.find((item) => item.id === pluginId && item.enabled);
    if (!plugin) {
      return null;
    }
    return createElement(PluginWidgetBody, { ...props, plugin });
  });
  BoundPluginWidget.displayName = `PluginWidget(${pluginId})`;
  pluginComponentCache.set(pluginId, BoundPluginWidget);
  return BoundPluginWidget;
}

export function createPluginWidgetDefinition(plugin: InstalledPluginRecord): WidgetDefinition {
  return {
    id: toPluginWidgetId(plugin.id),
    name: plugin.manifest.name,
    description: plugin.manifest.description,
    defaultSize: 'full',
    targetModuleId: toPluginTabId(plugin.id),
    accentGradient: buildPluginGradient(
      plugin.manifest.accentColor,
      plugin.manifest.accentGradient,
    ),
    icon: resolvePluginIcon(plugin.manifest.iconName),
    component: getPluginWidgetComponent(plugin.id),
    isPlugin: true,
    pluginId: plugin.id,
    settingsSchema: normalizePluginSettingsSchema(plugin.manifest.settingsSchema),
  };
}

export function resolveWidgetDefinition(
  id: WidgetId,
  installedPlugins: readonly InstalledPluginRecord[],
): WidgetDefinition | undefined {
  const builtin = getWidgetById(id);
  if (builtin) {
    return builtin;
  }
  const pluginId = fromPluginWidgetId(id);
  if (!pluginId) {
    return undefined;
  }
  const found = installedPlugins.find((item) => item.id === pluginId && item.enabled);
  return found ? createPluginWidgetDefinition(found) : undefined;
}
