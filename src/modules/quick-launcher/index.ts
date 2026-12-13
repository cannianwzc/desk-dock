import { Zap } from 'lucide-react';
import { lazy } from 'react';

import type { DockModuleDefinition } from '@/types/module';
import { QUICK_LAUNCHER_MODULE_ID } from './constants';

const QuickLauncherModuleLazy = lazy(() =>
  import('./QuickLauncherModule').then((m) => ({ default: m.QuickLauncherModule })),
);

export const quickLauncherModule: DockModuleDefinition = {
  id: QUICK_LAUNCHER_MODULE_ID,
  version: '0.1.0',
  name: '快捷指令',
  description: '一键直达常用网页、本地程序目录与安全系统动作（锁屏/截图/计算器等）',
  category: 'utility',
  icon: Zap,
  accentGradient: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
  core: false,
  enabledByDefault: true,
  component: QuickLauncherModuleLazy,
};
