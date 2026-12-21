import { LayoutGrid } from 'lucide-react';

import type { DockModuleDefinition } from '@/types/module';
import { DESKTOP_ORGANIZER_MODULE_ID } from '@/utils/desktopOrganizer';
import { DesktopOrganizerModule } from './DesktopOrganizerModule';

export const desktopOrganizerModule: DockModuleDefinition = {
  id: DESKTOP_ORGANIZER_MODULE_ID,
  version: '0.2.0',
  name: '桌面整理',
  description: '无损虚拟桌面盒子自动分类，支持一键隐藏/恢复原生桌面图标与双击卷起',
  category: 'file',
  icon: LayoutGrid,
  accentGradient: 'var(--icon-sage)',
  enabledByDefault: true,
  component: DesktopOrganizerModule,
};
