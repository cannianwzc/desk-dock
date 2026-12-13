import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';

import type { DockEdge, DockTheme } from './dock';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

/**
 * 宿主向每个功能积木注入的标准运行上下文。
 * 积木只依赖这一份契约，不耦合宿主内部 Store 与窗口实现。
 */
export interface DockModuleHostContext {
  edge: DockEdge;
  isHorizontal: boolean;
  theme: DockTheme;
  isVisible: boolean;
  /** 获取一次性令牌拖拽锁，返回幂等释放函数，避免多次释放造成计数漂移。 */
  acquireDragLock: () => () => void;
  /** 统一宿主级轻提示通知（支持严重度配色与 aria-live 无障碍播报）。 */
  notify: (message: string, tone?: ToastTone, durationMs?: number) => void;
  /** 由宿主切换到指定已启用积木视图（供首页微组件等安全跨积木跳转）。 */
  openModule: (moduleId: string) => void;
}

export interface DockModuleProps {
  host: DockModuleHostContext;
}

export type DockModuleCategory = 'file' | 'efficiency' | 'utility';

export const MODULE_CATEGORIES: Record<DockModuleCategory, { label: string }> = {
  file: { label: '文件' },
  efficiency: { label: '效率' },
  utility: { label: '工具' },
};

/**
 * DeskDock 功能积木标准注册协议。
 * 未来任何扩展能力只需实现此契约并在 registry 中声明即可即插即用。
 */
export interface DockModuleDefinition {
  id: string;
  name: string;
  description: string;
  version: string;
  category: DockModuleCategory;
  accentGradient: string;
  icon: LucideIcon;
  /** 是否为核心底座积木（默认不可关闭） */
  core?: boolean;
  /** 首次启动是否默认启用 */
  enabledByDefault: boolean;
  /** 主视图组件 */
  component: ComponentType<DockModuleProps>;
  /** 可选：积木启用期间常驻挂载的后台监听组件（如剪贴板监听、提醒调度） */
  backgroundComponent?: ComponentType;
}
