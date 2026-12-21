import { CheckSquare, ClipboardList, Clock, FolderKanban, StickyNote, Zap } from 'lucide-react';
import { type ComponentType, createElement, memo } from 'react';

import { buildPluginGradient, resolvePluginIcon } from '@/plugins/pluginIcons';
import {
  type InstalledPluginRecord,
  normalizePluginSettingsSchema,
  toPluginTabId,
} from '@/types/plugin';
import {
  fromDesktopBoxWidgetId,
  fromPluginWidgetId,
  isDesktopBoxWidgetId,
  isPluginWidgetId,
  toDesktopBoxWidgetId,
  toPluginWidgetId,
  type WidgetComponentProps,
  type WidgetDefinition,
  type WidgetId,
} from '@/types/widget';
import { DEFAULT_VIRTUAL_BOXES, DESKTOP_ORGANIZER_MODULE_ID } from '@/utils/desktopOrganizer';
import { ClipboardWidget } from './ClipboardWidget';
import { ClockWidget } from './ClockWidget';
import { resolveDesktopBoxIcon } from './desktopBoxIcons';
import { DesktopBoxWidgetBody } from './DesktopBoxWidget';
import { FilesWidget } from './FilesWidget';
import { LauncherWidget } from './LauncherWidget';
import { NotesWidget } from './NotesWidget';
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
    accentGradient: 'var(--icon-rose)',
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
    name: '待办清单',
    description: '专注待办任务、优先级筛选与检查项进度，支持多卡片分视图配置',
    defaultSize: 'half',
    targetModuleId: 'quick-notes',
    accentGradient: 'var(--icon-rose)',
    icon: CheckSquare,
    component: TodosWidget,
    settingsSchema: [
      {
        id: 'todos-display',
        title: '内容筛选与录入',
        fields: [
          {
            key: 'displayMode',
            type: 'segmented',
            label: '展示范围',
            description: '默认仅展示待办；也可切为混排视图',
            options: [
              { value: 'todo', label: '仅待办' },
              { value: 'all', label: '待办 + 便签' },
              { value: 'note', label: '仅便签' },
            ],
            defaultValue: 'todo',
          },
          {
            key: 'priorityFilter',
            type: 'segmented',
            label: '优先级筛选',
            description: '可在首页放多个待办卡片，分别专注「紧急」或「全部」',
            options: [
              { value: 'all', label: '全部' },
              { value: 'important', label: '重要及以上' },
              { value: 'urgent', label: '仅紧急' },
            ],
            defaultValue: 'all',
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
            defaultValue: 8,
          },
        ],
      },
    ],
  },
  {
    id: 'notes',
    name: '随手便签',
    description: '独立便签卡片，支持多行速记、双击编辑、置顶与一键复制',
    defaultSize: 'half',
    targetModuleId: 'quick-notes',
    accentGradient: 'linear-gradient(135deg, var(--warning), var(--tone-glow))',
    icon: StickyNote,
    component: NotesWidget,
    settingsSchema: [
      {
        id: 'notes-display',
        title: '便签展示与录入',
        fields: [
          {
            key: 'scope',
            type: 'segmented',
            label: '展示范围',
            description: '可按需放一张「全部便签」和一张「置顶便签」卡片',
            options: [
              { value: 'all', label: '全部便签' },
              { value: 'pinned', label: '仅已置顶' },
            ],
            defaultValue: 'all',
          },
          {
            key: 'showComposer',
            type: 'toggle',
            label: '显示顶部速记输入框',
            defaultValue: true,
          },
          {
            key: 'maxItems',
            type: 'slider',
            label: '最多显示条数',
            min: 2,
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
    accentGradient: 'var(--icon-dusk)',
    icon: Zap,
    component: LauncherWidget,
    settingsSchema: [
      {
        id: 'launcher-layout',
        title: '排版与数量',
        fields: [
          {
            key: 'kindFilter',
            type: 'select',
            label: '指令分类筛选',
            description: '可拖出多个快捷指令卡片，分别展示网页、本地应用或系统动作',
            options: [
              { value: 'all', label: '全部指令' },
              { value: 'app', label: '仅本地应用 / 文件' },
              { value: 'url', label: '仅常用网页' },
              { value: 'system', label: '仅系统动作' },
            ],
            defaultValue: 'all',
          },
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
    accentGradient: 'var(--icon-dusk)',
    icon: FolderKanban,
    component: FilesWidget,
    settingsSchema: [
      {
        id: 'files-display',
        title: '展示规则',
        fields: [
          {
            key: 'groupId',
            type: 'select',
            label: '绑定文件分类 / 分组',
            description: '可在首页拖出多个文件格卡片，分别绑定不同的文件分组',
            options: [
              { value: '__active__', label: '跟随当前分组' },
              { value: '__all__', label: '全部分组' },
            ],
            defaultValue: '__active__',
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
    accentGradient: 'var(--icon-sage)',
    icon: ClipboardList,
    component: ClipboardWidget,
    settingsSchema: [
      {
        id: 'clipboard-behavior',
        title: '展示与点击行为',
        fields: [
          {
            key: 'kindFilter',
            type: 'select',
            label: '记录类型筛选',
            description: '可分别放纯文本剪贴板与截图剪贴板卡片',
            options: [
              { value: 'all', label: '全部记录' },
              { value: 'text', label: '仅文本记录' },
              { value: 'image', label: '仅图片截图' },
              { value: 'pinned', label: '仅已置顶' },
            ],
            defaultValue: 'all',
          },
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
  return (
    typeof raw === 'string' &&
    (VALID_BUILTIN_WIDGET_IDS.has(raw) || isDesktopBoxWidgetId(raw) || isPluginWidgetId(raw))
  );
}

export function getWidgetById(id: WidgetId): WidgetDefinition | undefined {
  return WIDGET_REGISTRY.find((w) => w.id === id);
}

export function getWidgetByModuleId(moduleId: string): WidgetDefinition | undefined {
  return WIDGET_REGISTRY.find((w) => w.targetModuleId === moduleId);
}

const pluginComponentCache = new Map<string, ComponentType<WidgetComponentProps>>();
const desktopBoxComponentCache = new Map<string, ComponentType<WidgetComponentProps>>();

function getDesktopBoxWidgetComponent(boxId: string): ComponentType<WidgetComponentProps> {
  const existing = desktopBoxComponentCache.get(boxId);
  if (existing) {
    return existing;
  }
  const BoundDesktopBoxWidget = memo(function BoundDesktopBoxWidget(props: WidgetComponentProps) {
    return createElement(DesktopBoxWidgetBody, { ...props, boxId });
  });
  BoundDesktopBoxWidget.displayName = `DesktopBoxWidget(${boxId})`;
  desktopBoxComponentCache.set(boxId, BoundDesktopBoxWidget);
  return BoundDesktopBoxWidget;
}

export function createDesktopBoxWidgetDefinition(box: {
  id: string;
  name?: string;
  iconKey?: Parameters<typeof resolveDesktopBoxIcon>[0];
  accentGradient?: string;
}): WidgetDefinition {
  const builtin = DEFAULT_VIRTUAL_BOXES.find((b) => b.id === box.id);
  const name = box.name ?? builtin?.name ?? box.id;
  const iconKey = box.iconKey ?? builtin?.iconKey ?? 'tag';
  const accentGradient = box.accentGradient ?? builtin?.accentGradient ?? 'var(--icon-dusk)';
  return {
    id: toDesktopBoxWidgetId(box.id),
    name,
    description: '桌面无损虚拟收纳盒子（不移动原文件）',
    defaultSize: 'full',
    targetModuleId: DESKTOP_ORGANIZER_MODULE_ID,
    accentGradient,
    icon: resolveDesktopBoxIcon(iconKey),
    component: getDesktopBoxWidgetComponent(box.id),
  };
}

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
  const boxId = fromDesktopBoxWidgetId(id);
  if (boxId) {
    return createDesktopBoxWidgetDefinition({ id: boxId });
  }
  const pluginId = fromPluginWidgetId(id);
  if (!pluginId) {
    return undefined;
  }
  const found = installedPlugins.find((item) => item.id === pluginId && item.enabled);
  return found ? createPluginWidgetDefinition(found) : undefined;
}
