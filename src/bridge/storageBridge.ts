import { listen } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';

import { type BridgeError, invokeBridge, isTauriRuntime, toBridgeError } from './runtime';

const LOCAL_STORAGE_PREFIX = 'desk-dock:module:';
const STORAGE_UPDATED_EVENT = 'storage://module-updated';

interface StorageUpdatedEventPayload {
  moduleId: string;
  sourceWindow: string;
}

interface RustModuleLoadResponse {
  status: 'loaded' | 'empty' | 'corrupted';
  data: unknown;
  backupPath?: string | null;
}

export interface LoadModuleResult<T> {
  status: 'loaded' | 'empty' | 'corrupted' | 'error';
  data: T;
  backupPath?: string | null;
  error?: BridgeError;
}

interface ModuleWriteQueue {
  running: Promise<void> | null;
  latest: unknown;
  hasPending: boolean;
}

type SaveErrorListener = (moduleId: string, error: BridgeError) => void;

const writeQueues = new Map<string, ModuleWriteQueue>();
const saveErrorListeners = new Set<SaveErrorListener>();
const localModuleListeners = new Map<string, Set<() => void>>();

function notifyLocalModuleListeners(moduleId: string) {
  const set = localModuleListeners.get(moduleId);
  if (!set) return;
  for (const fn of set) {
    fn();
  }
}

async function performSave(moduleId: string, data: unknown): Promise<void> {
  if (!isTauriRuntime()) {
    try {
      window.localStorage.setItem(`${LOCAL_STORAGE_PREFIX}${moduleId}`, JSON.stringify(data));
    } catch (err) {
      throw toBridgeError(err, '浏览器本地存储空间不足');
    }
    return;
  }

  await invokeBridge<void>('storage_save_module', { moduleId, data });
}

/**
 * 通用模块持久化桥接层：每个积木按 moduleId 拥有独立 JSON 文件、串行写队列、
 * 损坏状态识别与写失败通知机制。
 */
export const storageBridge = {
  onSaveError(listener: SaveErrorListener): () => void {
    saveErrorListeners.add(listener);
    return () => {
      saveErrorListeners.delete(listener);
    };
  },

  /**
   * 监听同窗口其他视图或跨窗口（主侧边栏 ↔ 桌面独立小组件）对同一模块数据的保存事件。
   */
  async onModuleUpdated(moduleId: string, handler: () => void): Promise<() => void> {
    let localSet = localModuleListeners.get(moduleId);
    if (!localSet) {
      localSet = new Set();
      localModuleListeners.set(moduleId, localSet);
    }
    localSet.add(handler);

    let unlistenCrossWindow: (() => void) | undefined;
    if (isTauriRuntime()) {
      const ownLabel = getCurrentWebviewWindow().label;
      unlistenCrossWindow = await listen<StorageUpdatedEventPayload>(
        STORAGE_UPDATED_EVENT,
        (event) => {
          if (event.payload.moduleId === moduleId && event.payload.sourceWindow !== ownLabel) {
            handler();
          }
        },
      );
    }

    return () => {
      localSet?.delete(handler);
      if (localSet && localSet.size === 0) {
        localModuleListeners.delete(moduleId);
      }
      unlistenCrossWindow?.();
    };
  },

  async loadModule<T>(
    moduleId: string,
    fallback: T,
    sanitize?: (raw: unknown) => T | null,
  ): Promise<LoadModuleResult<T>> {
    if (!isTauriRuntime()) {
      try {
        const raw = window.localStorage.getItem(`${LOCAL_STORAGE_PREFIX}${moduleId}`);
        if (!raw) {
          return { status: 'empty', data: structuredClone(fallback) };
        }
        const parsed = JSON.parse(raw) as unknown;
        if (sanitize) {
          const clean = sanitize(parsed);
          if (!clean) {
            return { status: 'corrupted', data: structuredClone(fallback) };
          }
          return { status: 'loaded', data: clean };
        }
        return { status: 'loaded', data: parsed as T };
      } catch (err) {
        return {
          status: 'corrupted',
          data: structuredClone(fallback),
          error: toBridgeError(err, '本地预览数据解析失败'),
        };
      }
    }

    try {
      const resp = await invokeBridge<RustModuleLoadResponse>('storage_load_module', { moduleId });
      if (resp.status === 'empty') {
        return { status: 'empty', data: structuredClone(fallback) };
      }
      if (resp.status === 'corrupted') {
        return {
          status: 'corrupted',
          data: structuredClone(fallback),
          backupPath: resp.backupPath ?? null,
        };
      }
      if (sanitize) {
        const clean = sanitize(resp.data);
        if (!clean) {
          return {
            status: 'corrupted',
            data: structuredClone(fallback),
            backupPath: resp.backupPath ?? null,
          };
        }
        return { status: 'loaded', data: clean };
      }
      return { status: 'loaded', data: (resp.data as T) ?? structuredClone(fallback) };
    } catch (err) {
      return {
        status: 'error',
        data: structuredClone(fallback),
        error: toBridgeError(err, '读取本地模块数据失败'),
      };
    }
  },

  /**
   * 同一 moduleId 串行落盘并合并中间高频写入；发生落盘失败时不再静默吞错，
   * 会通知已注册错误监听器并向上抛错。
   */
  async saveModule<T>(moduleId: string, data: T): Promise<void> {
    let queue = writeQueues.get(moduleId);
    if (!queue) {
      queue = { running: null, latest: undefined, hasPending: false };
      writeQueues.set(moduleId, queue);
    }

    // Zustand 状态快照本身按不可变语义构造，直接持有引用避免每次落盘执行整树深拷贝
    queue.latest = data;
    queue.hasPending = true;

    let lastError: BridgeError | null = null;

    if (!queue.running) {
      const drain = async () => {
        try {
          while (queue.hasPending) {
            const payload = queue.latest;
            queue.hasPending = false;
            try {
              await performSave(moduleId, payload);
              notifyLocalModuleListeners(moduleId);
            } catch (err) {
              const bridgeErr = toBridgeError(err, '保存数据失败');
              lastError = bridgeErr;
              console.warn(`[storageBridge] saveModule(${moduleId}) failed:`, bridgeErr);
              for (const listener of saveErrorListeners) {
                listener(moduleId, bridgeErr);
              }
            }
          }
        } finally {
          queue.running = null;
        }
      };
      queue.running = drain();
    }

    await queue.running;
    if (lastError) {
      throw lastError;
    }
  },
};
