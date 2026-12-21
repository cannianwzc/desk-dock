export type DesktopEntrySource = 'user' | 'public';

export interface DesktopEntry {
  name: string;
  displayName: string;
  path: string;
  isDir: boolean;
  extension: string;
  sizeBytes: number;
  modifiedMs: number;
  source: DesktopEntrySource;
  defaultBoxId: string;
}

export interface DesktopScanSnapshot {
  entries: DesktopEntry[];
  userDesktopDir: string | null;
  publicDesktopDir: string | null;
  iconsVisible: boolean;
  scannedAt: number;
}

export type VirtualBoxIconKey =
  'apps' | 'docs' | 'media' | 'archives' | 'folders' | 'other' | 'star' | 'briefcase' | 'tag';

export type VirtualBoxViewMode = 'grid' | 'list';

export interface VirtualBoxConfig {
  id: string;
  name: string;
  iconKey: VirtualBoxIconKey;
  accentGradient: string;
  /** 仅内置默认分类盒子使用，对应 Rust 返回的 defaultBoxId */
  builtinCategory?: string;
  /** 可选：文件名关键词匹配（命中后优先归入该虚拟盒子，不区分大小写） */
  keywords: string[];
  /** 可选：扩展名匹配（不含点，如 pdf / png） */
  extensions: string[];
  viewMode: VirtualBoxViewMode;
  enabled: boolean;
  isBuiltin: boolean;
}

export interface DesktopOrganizerConfig {
  version: number;
  /** 是否同时展示 Windows 公共桌面上的快捷方式 */
  includePublicDesktop: boolean;
  /** 若由 DeskDock 隐藏了原生桌面图标，退出软件时自动恢复显示 */
  restoreIconsOnExit: boolean;
  boxes: VirtualBoxConfig[];
  /** 手动调整的虚拟归属：key 为小写路径，value 为目标 boxId（无损，不移动磁盘文件） */
  itemOverrides: Record<string, string>;
  /** 仅在虚拟盒子视图中隐藏的路径（小写），不删除原文件 */
  hiddenPaths: string[];
}
