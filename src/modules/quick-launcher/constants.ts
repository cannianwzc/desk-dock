import type {
  LauncherAccent,
  LauncherStoreData,
  QuickActionItem,
  SystemActionPresetId,
} from './types';

export const QUICK_LAUNCHER_MODULE_ID = 'quick-launcher';
export const MAX_LAUNCHER_ITEMS = 120;

export interface SystemActionMeta {
  id: SystemActionPresetId;
  name: string;
  subtitle: string;
  accent: LauncherAccent;
}

export const SYSTEM_ACTION_CATALOG: readonly SystemActionMeta[] = [
  {
    id: 'snip-screen',
    name: '区域截图',
    subtitle: '系统截图工具',
    accent: 'cyan',
  },
  {
    id: 'lock-screen',
    name: '一键锁屏',
    subtitle: '离座保护屏幕',
    accent: 'rose',
  },
  {
    id: 'open-calc',
    name: '计算器',
    subtitle: '快速算账换算',
    accent: 'blue',
  },
  {
    id: 'open-explorer',
    name: '资源管理器',
    subtitle: '打开此电脑',
    accent: 'amber',
  },
  {
    id: 'open-settings',
    name: '系统设置',
    subtitle: 'Windows 设置',
    accent: 'violet',
  },
  {
    id: 'open-taskmgr',
    name: '任务管理器',
    subtitle: '进程与性能',
    accent: 'emerald',
  },
  {
    id: 'open-notepad',
    name: '记事本',
    subtitle: '纯文本速写',
    accent: 'blue',
  },
  {
    id: 'open-terminal',
    name: '终端命令行',
    subtitle: 'Terminal / PS',
    accent: 'violet',
  },
];

export const SYSTEM_ACTION_ID_SET = new Set<string>(SYSTEM_ACTION_CATALOG.map((item) => item.id));

export const ACCENT_OPTIONS: readonly { id: LauncherAccent; label: string; gradient: string }[] = [
  { id: 'blue', label: '海蓝', gradient: 'linear-gradient(135deg, #2563eb 0%, #3b82f6 100%)' },
  { id: 'emerald', label: '翠绿', gradient: 'linear-gradient(135deg, #059669 0%, #10b981 100%)' },
  { id: 'violet', label: '靛紫', gradient: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)' },
  { id: 'amber', label: '暖橙', gradient: 'linear-gradient(135deg, #d97706 0%, #f59e0b 100%)' },
  { id: 'rose', label: '玫红', gradient: 'linear-gradient(135deg, #e11d48 0%, #f43f5e 100%)' },
  { id: 'cyan', label: '青蓝', gradient: 'linear-gradient(135deg, #0891b2 0%, #06b6d4 100%)' },
];

export const ACCENT_GRADIENTS: Record<LauncherAccent, string> = {
  blue: 'linear-gradient(135deg, #2563eb 0%, #3b82f6 100%)',
  emerald: 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
  violet: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
  amber: 'linear-gradient(135deg, #d97706 0%, #f59e0b 100%)',
  rose: 'linear-gradient(135deg, #e11d48 0%, #f43f5e 100%)',
  cyan: 'linear-gradient(135deg, #0891b2 0%, #06b6d4 100%)',
};

export function createDefaultPresetItems(): QuickActionItem[] {
  const presets = SYSTEM_ACTION_CATALOG.slice(0, 6);
  return presets.map((preset, index) => ({
    id: `preset_${preset.id}`,
    name: preset.name,
    kind: 'system',
    target: preset.id,
    subtitle: preset.subtitle,
    accent: preset.accent,
    pinned: index < 2,
    runCount: 0,
    lastRunAt: 0,
    createdAt: index + 1,
  }));
}

export const DEFAULT_LAUNCHER_DATA: LauncherStoreData = {
  version: 1,
  items: createDefaultPresetItems(),
};
