import { FolderKanban } from 'lucide-react';

import type { DockModuleDefinition } from '@/types/module';
import { FILE_SHELF_MODULE_ID } from './constants';
import { FileShelfModule } from './FileShelfModule';

export const fileShelfModule: DockModuleDefinition = {
  id: FILE_SHELF_MODULE_ID,
  version: '0.1.0',
  name: '文件收纳盒',
  description: '拖拽文件与文件夹分组收纳，一键打开定位，不改原文件',
  category: 'file',
  icon: FolderKanban,
  accentGradient: 'linear-gradient(135deg, #2563eb 0%, #0ea5e9 100%)',
  core: true,
  enabledByDefault: true,
  component: FileShelfModule,
};
