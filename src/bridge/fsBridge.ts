import { type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';

import type { InspectedPath } from '@/types/fs';
import { invokeBridge, isTauriRuntime } from './runtime';

export interface NativeDropCallbacks {
  onEnter: () => void;
  onLeave: () => void;
  onDrop: (paths: string[]) => void;
}

/**
 * 宿主文件系统与本地拖拽桥接层。
 */
export const fsBridge = {
  async inspectPaths(paths: string[]): Promise<InspectedPath[]> {
    if (!isTauriRuntime()) {
      return paths.map((p) => {
        const parts = p.split(/[\\/]/).filter(Boolean);
        const name = parts[parts.length - 1] ?? p;
        const dotIdx = name.lastIndexOf('.');
        const extension = dotIdx > 0 ? name.slice(dotIdx + 1).toLowerCase() : '';
        return {
          name,
          path: p,
          isDir: extension.length === 0,
          extension,
          sizeBytes: 0,
          modifiedMs: Date.now(),
          exists: true,
        };
      });
    }
    return invokeBridge<InspectedPath[]>('shelf_inspect_paths', { paths });
  },

  async checkPathsExist(paths: string[]): Promise<boolean[]> {
    if (!isTauriRuntime()) {
      return paths.map(() => true);
    }
    return invokeBridge<boolean[]>('shelf_check_paths_exist', { paths });
  },

  async getIcons(paths: string[]): Promise<Record<string, string>> {
    if (!isTauriRuntime() || paths.length === 0) {
      return {};
    }
    return invokeBridge<Record<string, string>>('shelf_get_icons', { paths });
  },

  async openPath(path: string): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('shelf_open_path', { path });
  },

  async revealInExplorer(path: string): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('shelf_reveal_in_explorer', { path });
  },

  async subscribeNativeFileDrop(callbacks: NativeDropCallbacks): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    const webview = getCurrentWebview();
    return webview.onDragDropEvent((event) => {
      const payload = event.payload;
      if (payload.type === 'enter' || payload.type === 'over') {
        callbacks.onEnter();
      } else if (payload.type === 'drop') {
        callbacks.onLeave();
        if (payload.paths.length > 0) {
          callbacks.onDrop(payload.paths);
        }
      } else {
        callbacks.onLeave();
      }
    });
  },
};
