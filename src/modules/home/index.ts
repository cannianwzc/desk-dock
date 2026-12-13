import { LayoutDashboard } from 'lucide-react';
import { lazy } from 'react';

import type { DockModuleDefinition } from '@/types/module';
import { HOME_MODULE_ID } from './constants';

const HomeModuleLazy = lazy(() => import('./HomeModule').then((m) => ({ default: m.HomeModule })));

export const homeModule: DockModuleDefinition = {
  id: HOME_MODULE_ID,
  version: '0.1.0',
  name: '自定义首页',
  description: '自由拼装各积木微组件，支持半宽/整行排版与一键固定到桌面',
  category: 'efficiency',
  icon: LayoutDashboard,
  accentGradient: 'linear-gradient(135deg, #0284c7 0%, #6366f1 100%)',
  core: false,
  enabledByDefault: true,
  component: HomeModuleLazy,
};
