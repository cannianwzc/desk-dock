import { StickyNote } from 'lucide-react';
import { lazy } from 'react';

import type { DockModuleDefinition } from '@/types/module';
import { QUICK_NOTES_MODULE_ID } from './constants';

const QuickNotesModuleLazy = lazy(() =>
  import('./QuickNotesModule').then((m) => ({ default: m.QuickNotesModule })),
);

export const quickNotesModule: DockModuleDefinition = {
  id: QUICK_NOTES_MODULE_ID,
  version: '0.1.0',
  name: '待办便签',
  description: '轻量化今日待办与随手便签，回车即记、支持优先级置顶与一键复制',
  category: 'efficiency',
  icon: StickyNote,
  accentGradient: 'linear-gradient(135deg, #f59e0b 0%, #ea580c 100%)',
  core: false,
  enabledByDefault: true,
  component: QuickNotesModuleLazy,
};
