export type LauncherActionKind = 'url' | 'app' | 'system';

export type LauncherAccent = 'blue' | 'emerald' | 'violet' | 'amber' | 'rose' | 'cyan';

export type LauncherFilter = 'all' | LauncherActionKind;

export type SystemActionPresetId =
  | 'lock-screen'
  | 'snip-screen'
  | 'open-calc'
  | 'open-notepad'
  | 'open-explorer'
  | 'open-settings'
  | 'open-taskmgr'
  | 'open-terminal';

export interface QuickActionItem {
  id: string;
  name: string;
  kind: LauncherActionKind;
  /** url: https://... | app: 本地文件/程序/目录路径 | system: SystemActionPresetId */
  target: string;
  subtitle: string;
  accent: LauncherAccent;
  pinned: boolean;
  runCount: number;
  lastRunAt: number;
  createdAt: number;
}

export interface LauncherStoreData {
  version: 1;
  items: QuickActionItem[];
}

export interface QuickActionDraft {
  name: string;
  kind: LauncherActionKind;
  target: string;
  subtitle?: string;
  accent: LauncherAccent;
}
