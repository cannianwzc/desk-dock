import { create } from 'zustand';

import { dockBridge } from '@/bridge/dockBridge';
import { toBridgeError } from '@/bridge/runtime';
import { storageBridge } from '@/bridge/storageBridge';
import { getModuleById, REGISTERED_MODULES } from '@/modules/registry';
import { useToastStore } from '@/store/useToastStore';
import type { DockStateSnapshot, DockTheme, ResizeDirection, ShellOverlay } from '@/types/dock';
import { fromPluginTabId } from '@/types/plugin';

export type { ShellOverlay };

const MAX_BG_FILE_BYTES = 12 * 1024 * 1024;
const MAX_BG_EDGE_PX = 1400;
const SKIP_RESIZE_BYTES = 450 * 1024;
const BG_ENCODE_QUALITY = 0.86;

const ALLOWED_BG_MIME_EXT: Record<string, 'png' | 'jpg' | 'webp'> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};
const SAFE_DATA_IMAGE_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

const DEFAULT_ENABLED_MODULES: string[] = (() => {
  const defaults = REGISTERED_MODULES.filter((mod) => mod.enabledByDefault || mod.core).map(
    (mod) => mod.id,
  );
  if (defaults.length > 0) {
    return defaults;
  }
  return REGISTERED_MODULES[0] ? [REGISTERED_MODULES[0].id] : [];
})();

const FALLBACK_MODULE_ID = DEFAULT_ENABLED_MODULES[0] ?? REGISTERED_MODULES[0]?.id ?? '';

function sanitizeEnabledModules(raw: string[]): string[] {
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const id of raw) {
    if (!seen.has(id) && getModuleById(id)) {
      seen.add(id);
      valid.push(id);
    }
  }
  for (const mod of REGISTERED_MODULES) {
    if (mod.core && !seen.has(mod.id)) {
      seen.add(mod.id);
      valid.unshift(mod.id);
    }
  }
  return valid.length > 0 ? valid : [...DEFAULT_ENABLED_MODULES];
}

export function sanitizeImageDataUrl(url: string | null | undefined): string | null {
  if (!url) {
    return null;
  }
  const trimmed = url.trim();
  return SAFE_DATA_IMAGE_PATTERN.test(trimmed) ? trimmed : null;
}

function validateAndResolveBackgroundFile(file: File): 'png' | 'jpg' | 'webp' {
  if (file.size <= 0 || file.size > MAX_BG_FILE_BYTES) {
    throw new Error('背景图片大小需在 12MB 以内');
  }
  const fromMime = ALLOWED_BG_MIME_EXT[file.type.toLowerCase()];
  if (fromMime) {
    return fromMime;
  }
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (ext === 'png') return 'png';
  if (ext === 'jpg' || ext === 'jpeg') return 'jpg';
  if (ext === 'webp') return 'webp';
  throw new Error('仅支持 PNG / JPG / WEBP 图片格式');
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('无法读取图片文件'));
      }
    };
    reader.onerror = () => reject(new Error('读取图片文件失败'));
    reader.readAsDataURL(file);
  });
}

/**
 * 将高分辨率壁纸（如 4K / 8MB+）在前端上传前等比缩放至长边 <= 1400px 并优先编码为 WebP，
 * 大幅降低 WebView2 解码纹理显存、IPC 负载与磁盘体积；小尺寸低体积图片保持原图无损上传。
 */
async function prepareBackgroundPayload(
  file: File,
  fallbackExt: 'png' | 'jpg' | 'webp',
): Promise<{ ext: 'png' | 'jpg' | 'webp'; dataUrl: string }> {
  if (typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file);
      const maxEdge = Math.max(bitmap.width, bitmap.height);
      if (maxEdge > MAX_BG_EDGE_PX || file.size > SKIP_RESIZE_BYTES) {
        const scale = maxEdge > MAX_BG_EDGE_PX ? MAX_BG_EDGE_PX / maxEdge : 1;
        const dstW = Math.max(1, Math.round(bitmap.width * scale));
        const dstH = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = dstW;
        canvas.height = dstH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(bitmap, 0, 0, dstW, dstH);

          const webpUrl = canvas.toDataURL('image/webp', BG_ENCODE_QUALITY);
          if (webpUrl.startsWith('data:image/webp;base64,')) {
            return { ext: 'webp', dataUrl: webpUrl };
          }
          const jpegUrl = canvas.toDataURL('image/jpeg', BG_ENCODE_QUALITY);
          if (jpegUrl.startsWith('data:image/jpeg;base64,')) {
            return { ext: 'jpg', dataUrl: jpegUrl };
          }
        }
      }
    } catch {
      // 降级为原图读取
    } finally {
      bitmap?.close();
    }
  }

  const rawUrl = await readFileAsDataUrl(file);
  return { ext: fallbackExt, dataUrl: rawUrl };
}

interface DockStoreState extends DockStateSnapshot {
  hydrated: boolean;
  activeModuleId: string;
  shellOverlay: ShellOverlay;
  lightBgUrl: string | null;
  darkBgUrl: string | null;
  autostart: boolean;
  init: () => Promise<() => void>;
  applySnapshot: (snapshot: DockStateSnapshot) => void;
  refreshAutostart: () => Promise<void>;
  toggleAutostart: () => Promise<void>;
  ensureBackgroundLoaded: (theme: DockTheme, force?: boolean) => Promise<void>;
  ensureAllBackgroundsLoaded: () => Promise<void>;
  refreshBackgrounds: () => Promise<void>;
  uploadBackgroundFile: (theme: DockTheme, file: File) => Promise<void>;
  clearBackground: (theme: DockTheme) => Promise<void>;
  setBgOpacity: (opacity: number) => void;
  setExpanded: (expanded: boolean) => Promise<void>;
  togglePinned: () => Promise<void>;
  toggleTheme: () => Promise<void>;
  setPalette: (id: string) => Promise<void>;
  setActiveModuleId: (id: string) => void;
  setShellOverlay: (overlay: ShellOverlay) => void;
  toggleShellOverlay: (overlay: Exclude<ShellOverlay, 'none'>) => void;
  toggleModuleEnabled: (moduleId: string) => Promise<void>;
  reorderEnabledModules: (fromId: string, toId: string) => Promise<void>;
  acquireDragLock: () => () => void;
  beginDrag: () => Promise<void>;
  beginResize: (direction: ResizeDirection) => Promise<void>;
  updateResize: () => Promise<void>;
  endResize: () => Promise<void>;
  setFocusable: (focusable: boolean) => Promise<void>;
}

function createDockStore() {
  const bgFetchSeq: Record<DockTheme, number> = { light: 0, dark: 0 };
  let inFlightBgOps = 0;
  let opacityDebounceTimer: number | undefined;
  let pendingOpacityValue: number | null = null;
  let lastConfirmedOpacity = 0.42;
  let modulesMutationChain: Promise<void> = Promise.resolve();
  const dragLockTokens = new Set<symbol>();

  const resetRuntimeRefs = () => {
    if (opacityDebounceTimer !== undefined) {
      window.clearTimeout(opacityDebounceTimer);
      opacityDebounceTimer = undefined;
    }
    pendingOpacityValue = null;
    if (dragLockTokens.size > 0) {
      dragLockTokens.clear();
      void dockBridge.setDragActive(false).catch(() => undefined);
    }
  };

  return create<DockStoreState>((set, get) => ({
    stateVersion: 0,
    expanded: true,
    pinned: false,
    edge: 'right',
    theme: 'dark',
    paletteId: 'wine',
    nativeBackdrop: false,
    hasLightBg: false,
    hasDarkBg: false,
    bgOpacity: 0.42,
    bgRevision: 0,
    enabledModules: [...DEFAULT_ENABLED_MODULES],
    hydrated: false,
    activeModuleId: FALLBACK_MODULE_ID,
    shellOverlay: 'none',
    lightBgUrl: null,
    darkBgUrl: null,
    autostart: false,

    init: async () => {
      let disposed = false;

      const unsubscribeSaveErrors = storageBridge.onSaveError((_moduleId, error) => {
        useToastStore.getState().notify(`数据保存失败：${error.message}`, 'error', 3600);
      });

      const listenPromise = dockBridge.onStateChanged((snapshot) => {
        if (disposed) {
          return;
        }
        const prevRevision = get().bgRevision;
        get().applySnapshot(snapshot);
        if (snapshot.bgRevision !== prevRevision && inFlightBgOps === 0) {
          void get().refreshBackgrounds();
        }
      });

      const statePromise = dockBridge.getState();

      let unlisten: () => void = () => undefined;
      try {
        const [unlistenFn, initial] = await Promise.all([listenPromise, statePromise]);
        unlisten = unlistenFn;
        if (disposed) {
          unlisten();
          unsubscribeSaveErrors();
          return () => undefined;
        }

        lastConfirmedOpacity = initial.bgOpacity;
        const sanitizedModules = sanitizeEnabledModules(initial.enabledModules);
        set({
          ...initial,
          enabledModules: sanitizedModules,
          hydrated: true,
          activeModuleId: sanitizedModules[0] ?? FALLBACK_MODULE_ID,
        });

        // 仅按需懒加载当前激活主题的背景图，非激活主题延迟到切主题或打开设置时再加载
        void get().ensureBackgroundLoaded(initial.theme);
      } catch (err) {
        unlisten = await listenPromise.catch(() => () => undefined);
        const bridgeErr = toBridgeError(err, '初始化工作台状态失败');
        console.warn('[useDockStore] init failed:', bridgeErr);
        useToastStore.getState().notify(bridgeErr.message, 'error', 3200);
      }

      return () => {
        disposed = true;
        resetRuntimeRefs();
        unsubscribeSaveErrors();
        unlisten();
      };
    },

    applySnapshot: (snapshot) => {
      set((state) => {
        // Ignore stale out-of-order IPC events when monotonic stateVersion is older.
        if (snapshot.stateVersion > 0 && snapshot.stateVersion < state.stateVersion) {
          return state;
        }
        lastConfirmedOpacity = snapshot.bgOpacity;
        const sanitizedModules = sanitizeEnabledModules(snapshot.enabledModules);
        const nextActive =
          Boolean(fromPluginTabId(state.activeModuleId)) ||
          sanitizedModules.includes(state.activeModuleId)
            ? state.activeModuleId
            : (sanitizedModules[0] ?? FALLBACK_MODULE_ID);
        return {
          ...snapshot,
          enabledModules: sanitizedModules,
          bgOpacity: pendingOpacityValue !== null ? state.bgOpacity : snapshot.bgOpacity,
          activeModuleId: nextActive,
          lightBgUrl: snapshot.hasLightBg ? state.lightBgUrl : null,
          darkBgUrl: snapshot.hasDarkBg ? state.darkBgUrl : null,
        };
      });
    },

    refreshAutostart: async () => {
      try {
        const enabled = await dockBridge.getAutostart();
        set({ autostart: enabled });
      } catch (err) {
        console.warn('[useDockStore] getAutostart failed:', err);
      }
    },

    toggleAutostart: async () => {
      const previous = get().autostart;
      const target = !previous;
      set({ autostart: target });
      try {
        const confirmed = await dockBridge.setAutostart(target);
        set({ autostart: confirmed });
        useToastStore
          .getState()
          .notify(confirmed ? '已开启开机自动启动' : '已关闭开机自动启动', 'success');
      } catch (err) {
        set({ autostart: previous });
        useToastStore
          .getState()
          .notify(toBridgeError(err, '更新开机自启设置失败').message, 'error');
      }
    },

    ensureBackgroundLoaded: async (targetTheme, force = false) => {
      const state = get();
      const hasBg = targetTheme === 'light' ? state.hasLightBg : state.hasDarkBg;
      const existingUrl = targetTheme === 'light' ? state.lightBgUrl : state.darkBgUrl;

      if (!hasBg) {
        if (existingUrl !== null) {
          set(targetTheme === 'light' ? { lightBgUrl: null } : { darkBgUrl: null });
        }
        return;
      }
      if (!force && existingUrl !== null) {
        return;
      }

      const seq = ++bgFetchSeq[targetTheme];
      const raw = await dockBridge.readBackground(targetTheme).catch((err) => {
        console.warn(`[useDockStore] read ${targetTheme} background failed:`, err);
        return null;
      });
      if (seq !== bgFetchSeq[targetTheme]) {
        return;
      }
      const safe = sanitizeImageDataUrl(raw);
      set(targetTheme === 'light' ? { lightBgUrl: safe } : { darkBgUrl: safe });
    },

    ensureAllBackgroundsLoaded: async () => {
      await Promise.all([
        get().ensureBackgroundLoaded('light'),
        get().ensureBackgroundLoaded('dark'),
      ]);
    },

    refreshBackgrounds: async () => {
      const state = get();
      const tasks: Promise<void>[] = [get().ensureBackgroundLoaded(state.theme, true)];
      const otherTheme: DockTheme = state.theme === 'light' ? 'dark' : 'light';
      const otherLoaded =
        otherTheme === 'light' ? state.lightBgUrl !== null : state.darkBgUrl !== null;
      if (state.shellOverlay === 'settings' || otherLoaded) {
        tasks.push(get().ensureBackgroundLoaded(otherTheme, true));
      }
      await Promise.all(tasks);
    },

    uploadBackgroundFile: async (theme, file) => {
      const rawExt = validateAndResolveBackgroundFile(file);
      const { ext, dataUrl } = await prepareBackgroundPayload(file, rawExt);
      const safeUrl = sanitizeImageDataUrl(dataUrl);
      if (!safeUrl) {
        throw new Error('仅支持有效 PNG / JPG / WEBP 图片');
      }
      const commaIdx = safeUrl.indexOf(',');
      const base64Data = commaIdx >= 0 ? safeUrl.slice(commaIdx + 1) : safeUrl;

      inFlightBgOps += 1;
      const seq = ++bgFetchSeq[theme];
      try {
        const next = await dockBridge.saveBackground(theme, ext, base64Data);
        get().applySnapshot(next);
        if (seq === bgFetchSeq[theme]) {
          set(theme === 'light' ? { lightBgUrl: safeUrl } : { darkBgUrl: safeUrl });
        }
      } finally {
        inFlightBgOps = Math.max(0, inFlightBgOps - 1);
      }
    },

    clearBackground: async (theme) => {
      inFlightBgOps += 1;
      const seq = ++bgFetchSeq[theme];
      try {
        const next = await dockBridge.clearBackground(theme);
        get().applySnapshot(next);
        if (seq === bgFetchSeq[theme]) {
          set(theme === 'light' ? { lightBgUrl: null } : { darkBgUrl: null });
        }
      } finally {
        inFlightBgOps = Math.max(0, inFlightBgOps - 1);
      }
    },

    setBgOpacity: (opacity) => {
      const clamped = Math.max(0.1, Math.min(0.85, opacity));
      pendingOpacityValue = clamped;
      set({ bgOpacity: clamped });

      if (opacityDebounceTimer !== undefined) {
        window.clearTimeout(opacityDebounceTimer);
      }

      opacityDebounceTimer = window.setTimeout(() => {
        opacityDebounceTimer = undefined;
        const toFlush = pendingOpacityValue;
        if (toFlush === null) {
          return;
        }
        void dockBridge
          .setBgOpacity(toFlush)
          .then((next) => {
            if (pendingOpacityValue === toFlush) {
              pendingOpacityValue = null;
            }
            get().applySnapshot(next);
          })
          .catch((err) => {
            if (pendingOpacityValue === toFlush) {
              pendingOpacityValue = null;
              set({ bgOpacity: lastConfirmedOpacity });
            }
            useToastStore
              .getState()
              .notify(toBridgeError(err, '保存背景透明度失败').message, 'error');
          });
      }, 180);
    },

    setExpanded: async (expanded) => {
      try {
        const next = await dockBridge.setExpanded(expanded);
        get().applySnapshot(next);
      } catch (err) {
        console.warn('[useDockStore] setExpanded failed:', err);
      }
    },

    togglePinned: async () => {
      try {
        const next = await dockBridge.setPinned(!get().pinned);
        get().applySnapshot(next);
      } catch (err) {
        useToastStore.getState().notify(toBridgeError(err, '切换固定状态失败').message, 'error');
      }
    },

    setPalette: async (id) => {
      try {
        get().applySnapshot(await dockBridge.setPalette(id));
      } catch (err) {
        useToastStore.getState().notify(toBridgeError(err, '切换配色失败').message, 'error');
      }
    },

    toggleTheme: async () => {
      const nextTheme: DockTheme = get().theme === 'light' ? 'dark' : 'light';
      try {
        const next = await dockBridge.setTheme(nextTheme);
        get().applySnapshot(next);
        void get().ensureBackgroundLoaded(next.theme);
      } catch (err) {
        useToastStore.getState().notify(toBridgeError(err, '切换主题失败').message, 'error');
      }
    },

    setActiveModuleId: (id) => {
      if (!fromPluginTabId(id) && (!getModuleById(id) || !get().enabledModules.includes(id))) {
        return;
      }
      set({ activeModuleId: id, shellOverlay: 'none' });
    },

    setShellOverlay: (overlay) => {
      set({ shellOverlay: overlay });
    },

    toggleShellOverlay: (overlay) => {
      set((state) => ({
        shellOverlay: state.shellOverlay === overlay ? 'none' : overlay,
      }));
    },

    toggleModuleEnabled: async (moduleId) => {
      const mod = getModuleById(moduleId);
      if (!mod || mod.core) {
        return;
      }
      const run = async () => {
        const previous = get().enabledModules;
        const exists = previous.includes(moduleId);
        const updated = exists ? previous.filter((id) => id !== moduleId) : [...previous, moduleId];
        if (updated.length === 0) {
          return;
        }
        set({ enabledModules: updated });
        try {
          const next = await dockBridge.setEnabledModules(updated);
          get().applySnapshot(next);
        } catch (err) {
          set({ enabledModules: previous });
          useToastStore
            .getState()
            .notify(toBridgeError(err, '更新积木启用状态失败').message, 'error');
        }
      };
      modulesMutationChain = modulesMutationChain.then(run, run);
      await modulesMutationChain;
    },

    reorderEnabledModules: async (fromId, toId) => {
      if (fromId === toId) {
        return;
      }
      const run = async () => {
        const previous = get().enabledModules;
        const fromIndex = previous.indexOf(fromId);
        const toIndex = previous.indexOf(toId);
        if (fromIndex < 0 || toIndex < 0) {
          return;
        }
        const reordered = [...previous];
        const [moved] = reordered.splice(fromIndex, 1);
        if (!moved) {
          return;
        }
        reordered.splice(toIndex, 0, moved);
        set({ enabledModules: reordered });
        try {
          const next = await dockBridge.setEnabledModules(reordered);
          get().applySnapshot(next);
        } catch (err) {
          set({ enabledModules: previous });
          useToastStore.getState().notify(toBridgeError(err, '保存积木排序失败').message, 'error');
        }
      };
      modulesMutationChain = modulesMutationChain.then(run, run);
      await modulesMutationChain;
    },

    acquireDragLock: () => {
      const token = Symbol('dragLock');
      const wasEmpty = dragLockTokens.size === 0;
      dragLockTokens.add(token);
      if (wasEmpty) {
        void dockBridge.setDragActive(true).catch(() => {
          dragLockTokens.delete(token);
        });
      }
      let released = false;
      return () => {
        if (released) {
          return;
        }
        released = true;
        if (!dragLockTokens.delete(token)) {
          return;
        }
        if (dragLockTokens.size === 0) {
          void dockBridge.setDragActive(false).catch((err) => {
            console.warn('[useDockStore] release drag lock failed:', err);
          });
        }
      };
    },

    beginDrag: async () => {
      try {
        await dockBridge.beginDrag();
      } catch (err) {
        console.warn('[useDockStore] beginDrag failed:', err);
      }
    },

    beginResize: async (direction) => {
      try {
        await dockBridge.beginResize(direction);
      } catch (err) {
        console.warn('[useDockStore] beginResize failed:', err);
      }
    },

    updateResize: async () => {
      try {
        await dockBridge.updateResize();
      } catch {
        // Ignore transient resize frame errors.
      }
    },

    endResize: async () => {
      try {
        await dockBridge.endResize();
      } catch (err) {
        console.warn('[useDockStore] endResize failed:', err);
      }
    },

    setFocusable: async (focusable) => {
      try {
        await dockBridge.setFocusable(focusable);
      } catch (err) {
        console.warn('[useDockStore] setFocusable failed:', err);
      }
    },
  }));
}

export const useDockStore = createDockStore();
