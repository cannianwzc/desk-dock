import type { DockModuleDefinition } from '@/types/module';
import { clipboardHistoryModule } from './clipboard-history';
import { desktopOrganizerModule } from './desktop-organizer';
import { fileShelfModule } from './file-shelf';
import { homeModule } from './home';
import { quickLauncherModule } from './quick-launcher';
import { quickNotesModule } from './quick-notes';

const VALID_MODULE_ID = /^[a-z0-9_-]{1,48}$/;
const WINDOWS_RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
]);

function assertValidRegistry(modules: readonly DockModuleDefinition[]): void {
  const seen = new Set<string>();
  for (const mod of modules) {
    if (!VALID_MODULE_ID.test(mod.id) || WINDOWS_RESERVED_NAMES.has(mod.id)) {
      throw new Error(`Invalid DeskDock module id "${mod.id}"`);
    }
    if (seen.has(mod.id)) {
      throw new Error(`Duplicate DeskDock module id "${mod.id}"`);
    }
    seen.add(mod.id);
  }
}

/**
 * 积木注册中心：后续新增积木（如快捷指令、待办便签、系统监控、AI 助手）
 * 只需在 src/modules/<name>/ 下按 DockModuleDefinition 实现并在此注册即可。
 */
export const REGISTERED_MODULES: readonly DockModuleDefinition[] = [
  homeModule,
  desktopOrganizerModule,
  fileShelfModule,
  clipboardHistoryModule,
  quickNotesModule,
  quickLauncherModule,
];

assertValidRegistry(REGISTERED_MODULES);

export function getModuleById(id: string): DockModuleDefinition | undefined {
  return REGISTERED_MODULES.find((mod) => mod.id === id);
}
