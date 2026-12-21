import { listen, type UnlistenFn } from '@tauri-apps/api/event';

import type { DesktopEntry, DesktopScanSnapshot } from '@/types/desktopOrganizer';
import type { DesktopWidgetState, WidgetLayer } from '@/types/widget';
import { invokeBridge, isTauriRuntime } from './runtime';

const DESKTOP_CHANGED_EVENT = 'desktop-organizer://changed';
const DESKTOP_ICONS_CHANGED_EVENT = 'desktop-organizer://icons-changed';

let previewIconsVisible = true;
const previewIconListeners = new Set<(visible: boolean) => void>();

const PREVIEW_ENTRIES: readonly DesktopEntry[] = [
  {
    name: '微信.lnk',
    displayName: '微信',
    path: 'C:\\Users\\Public\\Desktop\\微信.lnk',
    isDir: false,
    extension: 'lnk',
    sizeBytes: 1840,
    modifiedMs: Date.now() - 86_400_000,
    source: 'public',
    defaultBoxId: 'apps',
  },
  {
    name: 'Chrome.lnk',
    displayName: 'Chrome',
    path: 'C:\\Users\\Public\\Desktop\\Chrome.lnk',
    isDir: false,
    extension: 'lnk',
    sizeBytes: 2048,
    modifiedMs: Date.now() - 172_800_000,
    source: 'public',
    defaultBoxId: 'apps',
  },
  {
    name: '2026Q4工作汇报.pptx',
    displayName: '2026Q4工作汇报.pptx',
    path: 'C:\\Users\\Demo\\Desktop\\2026Q4工作汇报.pptx',
    isDir: false,
    extension: 'pptx',
    sizeBytes: 3_420_000,
    modifiedMs: Date.now() - 3_600_000,
    source: 'user',
    defaultBoxId: 'docs',
  },
  {
    name: '差旅发票汇总.pdf',
    displayName: '差旅发票汇总.pdf',
    path: 'C:\\Users\\Demo\\Desktop\\差旅发票汇总.pdf',
    isDir: false,
    extension: 'pdf',
    sizeBytes: 512_000,
    modifiedMs: Date.now() - 7_200_000,
    source: 'user',
    defaultBoxId: 'docs',
  },
  {
    name: '项目资料',
    displayName: '项目资料',
    path: 'C:\\Users\\Demo\\Desktop\\项目资料',
    isDir: true,
    extension: '',
    sizeBytes: 0,
    modifiedMs: Date.now() - 10_800_000,
    source: 'user',
    defaultBoxId: 'folders',
  },
  {
    name: '设计草图.png',
    displayName: '设计草图.png',
    path: 'C:\\Users\\Demo\\Desktop\\设计草图.png',
    isDir: false,
    extension: 'png',
    sizeBytes: 1_240_000,
    modifiedMs: Date.now() - 14_400_000,
    source: 'user',
    defaultBoxId: 'media',
  },
  {
    name: '素材备份.zip',
    displayName: '素材备份.zip',
    path: 'C:\\Users\\Demo\\Desktop\\素材备份.zip',
    isDir: false,
    extension: 'zip',
    sizeBytes: 18_500_000,
    modifiedMs: Date.now() - 43_200_000,
    source: 'user',
    defaultBoxId: 'archives',
  },
];

export const desktopOrganizerBridge = {
  async scanDesktop(includePublic = true): Promise<DesktopScanSnapshot> {
    if (!isTauriRuntime()) {
      return {
        entries: includePublic
          ? [...PREVIEW_ENTRIES]
          : PREVIEW_ENTRIES.filter((e) => e.source === 'user'),
        userDesktopDir: 'C:\\Users\\Demo\\Desktop',
        publicDesktopDir: 'C:\\Users\\Public\\Desktop',
        iconsVisible: previewIconsVisible,
        scannedAt: Date.now(),
      };
    }
    return invokeBridge<DesktopScanSnapshot>('desktop_organizer_scan', { includePublic });
  },

  async getDesktopIconsVisible(): Promise<boolean> {
    if (!isTauriRuntime()) {
      return previewIconsVisible;
    }
    return invokeBridge<boolean>('desktop_icons_get_visible');
  },

  async setDesktopIconsVisible(visible: boolean, restoreOnExit?: boolean): Promise<boolean> {
    if (!isTauriRuntime()) {
      previewIconsVisible = visible;
      for (const listener of previewIconListeners) {
        listener(visible);
      }
      return visible;
    }
    return invokeBridge<boolean>('desktop_icons_set_visible', {
      visible,
      restoreOnExit: restoreOnExit ?? null,
    });
  },

  async setRestoreIconsOnExit(enabled: boolean): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('desktop_icons_set_restore_on_exit', { enabled });
  },

  async openBoxesGrid(
    boxIds: string[],
    layer?: WidgetLayer,
    resetLayout = false,
  ): Promise<DesktopWidgetState[]> {
    if (!isTauriRuntime()) {
      return [];
    }
    return invokeBridge<DesktopWidgetState[]>('desktop_boxes_open_grid', {
      boxIds,
      layer: layer ?? null,
      resetLayout,
    });
  },

  async closeAllBoxes(): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('desktop_boxes_close_all');
  },

  async removeDesktopBox(boxId: string): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('desktop_box_remove', { boxId });
  },

  async onDesktopChanged(handler: () => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<void>(DESKTOP_CHANGED_EVENT, () => {
      handler();
    });
  },

  async onDesktopIconsChanged(handler: (visible: boolean) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      previewIconListeners.add(handler);
      return () => {
        previewIconListeners.delete(handler);
      };
    }
    return listen<boolean>(DESKTOP_ICONS_CHANGED_EVENT, (event) => {
      handler(Boolean(event.payload));
    });
  },
};
