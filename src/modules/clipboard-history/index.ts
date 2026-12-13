import { ClipboardList } from 'lucide-react';
import { lazy } from 'react';

import type { DockModuleDefinition } from '@/types/module';
import { ClipboardBackground } from './components/ClipboardBackground';
import { CLIPBOARD_MODULE_ID } from './constants';

const ClipboardHistoryModuleLazy = lazy(() =>
  import('./ClipboardHistoryModule').then((m) => ({ default: m.ClipboardHistoryModule })),
);

export const clipboardHistoryModule: DockModuleDefinition = {
  id: CLIPBOARD_MODULE_ID,
  version: '0.1.0',
  name: '剪贴板历史',
  description: '自动记录近期复制文本、图片与链接，点选即粘贴，可固定常用内容',
  category: 'efficiency',
  icon: ClipboardList,
  accentGradient: 'linear-gradient(135deg, #0d9488 0%, #10b981 100%)',
  core: false,
  enabledByDefault: true,
  component: ClipboardHistoryModuleLazy,
  backgroundComponent: ClipboardBackground,
};
