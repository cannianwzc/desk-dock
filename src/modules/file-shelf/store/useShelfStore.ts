import { create } from 'zustand';

import { fsBridge } from '@/bridge/fsBridge';
import { BridgeError, toBridgeError } from '@/bridge/runtime';
import { storageBridge } from '@/bridge/storageBridge';
import { systemBridge } from '@/bridge/systemBridge';
import type { ToastTone } from '@/types/module';
import { DEFAULT_GROUP_IDS, DEFAULT_SHELF_DATA, FILE_SHELF_MODULE_ID } from '../constants';
import type { ShelfGroup, ShelfItem, ShelfStoreData, ShelfViewMode } from '../types';

export interface ShelfFeedback {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ShelfStoreState {
  groups: ShelfGroup[];
  items: ShelfItem[];
  activeGroupId: string;
  searchQuery: string;
  viewMode: ShelfViewMode;
  iconMap: Record<string, string>;
  missingItemIds: Record<string, boolean>;
  readOnlyError: string | null;
  lastFeedback: ShelfFeedback | null;
  hydrated: boolean;

  init: (force?: boolean) => Promise<void>;
  setActiveGroup: (groupId: string) => Promise<void>;
  setSearchQuery: (query: string) => void;
  setViewMode: (mode: ShelfViewMode) => Promise<void>;
  addGroup: (name: string) => Promise<void>;
  removeGroup: (groupId: string) => Promise<void>;
  addDroppedPaths: (paths: string[]) => Promise<number>;
  reorderItem: (
    draggedId: string,
    targetId: string,
    position?: 'before' | 'after',
  ) => Promise<void>;
  moveItemToGroup: (itemId: string, targetGroupId: string) => Promise<void>;
  removeItem: (itemId: string) => Promise<void>;
  clearActiveGroup: () => Promise<void>;
  openItem: (item: ShelfItem) => Promise<void>;
  revealItem: (item: ShelfItem) => Promise<void>;
  copyPath: (path: string) => Promise<boolean>;
  refreshExistence: (groupId?: string) => Promise<void>;
  loadIconsForPaths: (paths: string[]) => Promise<void>;
  subscribeNativeDrop: (
    onDraggingChange: (dragging: boolean) => void,
    isActive: () => boolean,
  ) => Promise<() => void>;
}

const LEGACY_VIEW_MODE_KEY = 'desk-dock:shelf-view-mode';

function readLegacyViewMode(): ShelfViewMode {
  try {
    const saved = window.localStorage.getItem(LEGACY_VIEW_MODE_KEY);
    if (saved === 'list' || saved === 'grid') {
      return saved;
    }
  } catch {
    // Ignore storage read errors.
  }
  return 'grid';
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function sanitizeShelfData(raw: unknown): ShelfStoreData | null {
  if (!isRecord(raw)) {
    return null;
  }
  const rawGroups = Array.isArray(raw.groups) ? raw.groups : [];
  const groups: ShelfGroup[] = [];
  const seenGroupIds = new Set<string>();
  for (const g of rawGroups) {
    if (!isRecord(g) || typeof g.id !== 'string' || typeof g.name !== 'string') {
      continue;
    }
    const id = g.id.trim();
    const name = g.name.trim();
    if (!id || !name || seenGroupIds.has(id)) {
      continue;
    }
    seenGroupIds.add(id);
    groups.push({
      id,
      name,
      createdAt: typeof g.createdAt === 'number' && Number.isFinite(g.createdAt) ? g.createdAt : 0,
    });
  }
  const finalGroups = groups.length > 0 ? groups : [...DEFAULT_SHELF_DATA.groups];
  const validGroupIds = new Set(finalGroups.map((g) => g.id));
  const fallbackGroupId = finalGroups[0]?.id ?? DEFAULT_SHELF_DATA.activeGroupId;

  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items: ShelfItem[] = [];
  const seenItemIds = new Set<string>();
  for (const it of rawItems) {
    if (
      !isRecord(it) ||
      typeof it.id !== 'string' ||
      typeof it.path !== 'string' ||
      typeof it.name !== 'string'
    ) {
      continue;
    }
    if (!it.id || !it.path || seenItemIds.has(it.id)) {
      continue;
    }
    seenItemIds.add(it.id);
    const groupId =
      typeof it.groupId === 'string' && validGroupIds.has(it.groupId)
        ? it.groupId
        : fallbackGroupId;
    items.push({
      id: it.id,
      groupId,
      name: it.name,
      path: it.path,
      isDir: Boolean(it.isDir),
      extension: typeof it.extension === 'string' ? it.extension : '',
      sizeBytes:
        typeof it.sizeBytes === 'number' && Number.isFinite(it.sizeBytes) ? it.sizeBytes : 0,
      addedAt: typeof it.addedAt === 'number' && Number.isFinite(it.addedAt) ? it.addedAt : 0,
    });
  }

  const activeGroupId =
    typeof raw.activeGroupId === 'string' && validGroupIds.has(raw.activeGroupId)
      ? raw.activeGroupId
      : fallbackGroupId;

  const viewMode = raw.viewMode === 'list' || raw.viewMode === 'grid' ? raw.viewMode : undefined;

  return {
    version: 1,
    activeGroupId,
    viewMode,
    groups: finalGroups,
    items,
  };
}

function buildPersistPayload(
  state: Pick<ShelfStoreState, 'activeGroupId' | 'viewMode' | 'groups' | 'items'>,
): ShelfStoreData {
  return {
    version: 1,
    activeGroupId: state.activeGroupId,
    viewMode: state.viewMode,
    groups: state.groups,
    items: state.items,
  };
}

function pruneTransientMaps(
  nextItems: ShelfItem[],
  iconMap: Record<string, string>,
  missingItemIds: Record<string, boolean>,
): { iconMap: Record<string, string>; missingItemIds: Record<string, boolean> } {
  const activePaths = new Set(nextItems.map((i) => i.path));
  const activeIds = new Set(nextItems.map((i) => i.id));

  let iconsChanged = false;
  for (const k of Object.keys(iconMap)) {
    if (!activePaths.has(k)) {
      iconsChanged = true;
      break;
    }
  }
  let nextIcons = iconMap;
  if (iconsChanged) {
    nextIcons = {};
    for (const [k, v] of Object.entries(iconMap)) {
      if (activePaths.has(k)) {
        nextIcons[k] = v;
      }
    }
  }

  let missingChanged = false;
  for (const [k, v] of Object.entries(missingItemIds)) {
    if (!v || !activeIds.has(k)) {
      missingChanged = true;
      break;
    }
  }
  let nextMissing = missingItemIds;
  if (missingChanged) {
    nextMissing = {};
    for (const [k, v] of Object.entries(missingItemIds)) {
      if (v && activeIds.has(k)) {
        nextMissing[k] = true;
      }
    }
  }

  return { iconMap: nextIcons, missingItemIds: nextMissing };
}

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function createShelfStore() {
  let shelfInitPromise: Promise<void> | null = null;
  let crossWindowSubscribed = false;
  let prefSaveTimer: number | undefined;
  let feedbackSeq = 0;

  const makeFeedback = (message: string, tone: ToastTone = 'info'): ShelfFeedback => ({
    id: ++feedbackSeq,
    message,
    tone,
  });

  return create<ShelfStoreState>((set, get) => {
    const persistIfWritable = async () => {
      if (prefSaveTimer !== undefined) {
        window.clearTimeout(prefSaveTimer);
        prefSaveTimer = undefined;
      }
      if (get().readOnlyError) {
        return;
      }
      try {
        await storageBridge.saveModule(FILE_SHELF_MODULE_ID, buildPersistPayload(get()));
      } catch {
        // Error toast is emitted centrally by storageBridge.onSaveError.
      }
    };

    const schedulePrefPersist = () => {
      if (prefSaveTimer !== undefined) {
        window.clearTimeout(prefSaveTimer);
      }
      prefSaveTimer = window.setTimeout(() => {
        prefSaveTimer = undefined;
        void persistIfWritable();
      }, 350);
    };

    return {
      groups: [...DEFAULT_SHELF_DATA.groups],
      items: [],
      activeGroupId: DEFAULT_SHELF_DATA.activeGroupId,
      searchQuery: '',
      viewMode: readLegacyViewMode(),
      iconMap: {},
      missingItemIds: {},
      readOnlyError: null,
      lastFeedback: null,
      hydrated: false,

      init: async (force = false) => {
        if (!crossWindowSubscribed) {
          crossWindowSubscribed = true;
          void storageBridge.onModuleUpdated(FILE_SHELF_MODULE_ID, () => {
            void get().init(true);
          });
        }
        if (!force && get().hydrated && !get().readOnlyError) {
          return;
        }
        if (shelfInitPromise) {
          await shelfInitPromise;
          return;
        }
        shelfInitPromise = (async () => {
          try {
            const loaded = await storageBridge.loadModule<ShelfStoreData>(
              FILE_SHELF_MODULE_ID,
              DEFAULT_SHELF_DATA,
              sanitizeShelfData,
            );

            if (loaded.status === 'error') {
              const errMsg = loaded.error?.message ?? '加载文件收纳数据失败';
              set({
                readOnlyError: errMsg,
                hydrated: true,
                lastFeedback: makeFeedback(`${errMsg}（已进入只读保护）`, 'error'),
              });
              return;
            }

            const data = loaded.data;
            const groups = data.groups.length > 0 ? data.groups : [...DEFAULT_SHELF_DATA.groups];
            const validActiveGroup = groups.some((g) => g.id === data.activeGroupId)
              ? data.activeGroupId
              : (groups[0]?.id ?? DEFAULT_SHELF_DATA.activeGroupId);
            const resolvedViewMode = data.viewMode ?? readLegacyViewMode();

            set({
              groups,
              items: data.items,
              activeGroupId: validActiveGroup,
              viewMode: resolvedViewMode,
              readOnlyError: null,
              hydrated: true,
              lastFeedback:
                loaded.status === 'corrupted'
                  ? makeFeedback('文件收纳数据异常，原文件已备份为 .bak', 'warning')
                  : get().lastFeedback,
            });

            // 优先仅加载当前激活分组的图标与文件存在性，避免非可见分组或网络盘路径拖慢首屏
            const activePaths = data.items
              .filter((item) => item.groupId === validActiveGroup)
              .map((item) => item.path);
            await Promise.all([
              get().refreshExistence(validActiveGroup),
              get().loadIconsForPaths(activePaths),
            ]);
          } finally {
            shelfInitPromise = null;
          }
        })();
        await shelfInitPromise;
      },

      setActiveGroup: async (groupId) => {
        if (get().activeGroupId === groupId) {
          return;
        }
        set({ activeGroupId: groupId });
        schedulePrefPersist();
        const groupPaths = get()
          .items.filter((item) => item.groupId === groupId)
          .map((item) => item.path);
        void Promise.all([get().refreshExistence(groupId), get().loadIconsForPaths(groupPaths)]);
      },

      setSearchQuery: (query) => {
        set({ searchQuery: query });
      },

      setViewMode: async (mode) => {
        if (get().viewMode === mode) {
          return;
        }
        set({ viewMode: mode });
        schedulePrefPersist();
      },

      addGroup: async (rawName) => {
        const name = rawName.trim();
        if (!name) {
          return;
        }
        const newGroup: ShelfGroup = {
          id: generateId('grp'),
          name,
          createdAt: Date.now(),
        };
        set((state) => ({
          groups: [...state.groups, newGroup],
          activeGroupId: newGroup.id,
          lastFeedback: makeFeedback(`已新建「${name}」`, 'success'),
        }));
        await persistIfWritable();
      },

      removeGroup: async (groupId) => {
        if (DEFAULT_GROUP_IDS.has(groupId)) {
          return;
        }
        set((state) => {
          const remainingGroups = state.groups.filter((g) => g.id !== groupId);
          const fallbackGroupId = remainingGroups[0]?.id ?? DEFAULT_SHELF_DATA.activeGroupId;
          const nextItems = state.items.filter((item) => item.groupId !== groupId);
          const pruned = pruneTransientMaps(nextItems, state.iconMap, state.missingItemIds);
          return {
            groups: remainingGroups,
            items: nextItems,
            activeGroupId: state.activeGroupId === groupId ? fallbackGroupId : state.activeGroupId,
            ...pruned,
            lastFeedback: makeFeedback('已移除分组（原文件不受影响）', 'info'),
          };
        });
        await persistIfWritable();
      },

      addDroppedPaths: async (paths) => {
        const uniquePaths = Array.from(new Set(paths.map((p) => p.trim()).filter(Boolean)));
        if (uniquePaths.length === 0) {
          return 0;
        }

        const targetGroupId = get().activeGroupId;
        let inspected;
        try {
          inspected = await fsBridge.inspectPaths(uniquePaths);
        } catch (err) {
          set({
            lastFeedback: makeFeedback(toBridgeError(err, '读取拖入文件信息失败').message, 'error'),
          });
          return 0;
        }

        const now = Date.now();
        let added: ShelfItem[] = [];

        set((state) => {
          const effectiveGroupId = state.groups.some((g) => g.id === targetGroupId)
            ? targetGroupId
            : state.activeGroupId;
          const existingInGroup = new Set(
            state.items
              .filter((item) => item.groupId === effectiveGroupId)
              .map((item) => item.path.toLowerCase()),
          );

          const batch: ShelfItem[] = [];
          for (const entry of inspected) {
            if (!entry.exists) {
              continue;
            }
            const key = entry.path.toLowerCase();
            if (existingInGroup.has(key)) {
              continue;
            }
            existingInGroup.add(key);
            batch.push({
              id: generateId('item'),
              groupId: effectiveGroupId,
              name: entry.name,
              path: entry.path,
              isDir: entry.isDir,
              extension: entry.extension,
              sizeBytes: entry.sizeBytes,
              addedAt: now,
            });
          }
          added = batch;

          if (batch.length === 0) {
            return { lastFeedback: makeFeedback('该文件已在当前分组中', 'info') };
          }
          return {
            items: [...batch, ...state.items],
            lastFeedback: makeFeedback(`已收纳 ${batch.length} 项`, 'success'),
          };
        });

        if (added.length === 0) {
          return 0;
        }

        await Promise.all([
          persistIfWritable(),
          get().loadIconsForPaths(added.map((item) => item.path)),
        ]);
        return added.length;
      },

      reorderItem: async (draggedId, targetId, position = 'before') => {
        if (draggedId === targetId) {
          return;
        }
        set((state) => {
          const items = [...state.items];
          const fromIdx = items.findIndex((item) => item.id === draggedId);
          if (fromIdx === -1) {
            return state;
          }
          const [moved] = items.splice(fromIdx, 1);
          if (!moved) {
            return state;
          }
          const targetIdxAfterRemove = items.findIndex((item) => item.id === targetId);
          if (targetIdxAfterRemove === -1) {
            return state;
          }
          const insertIdx = position === 'after' ? targetIdxAfterRemove + 1 : targetIdxAfterRemove;
          items.splice(insertIdx, 0, moved);
          return { items };
        });
        await persistIfWritable();
      },

      moveItemToGroup: async (itemId, targetGroupId) => {
        let changed = false;
        set((state) => {
          const targetItem = state.items.find((item) => item.id === itemId);
          const targetGroup = state.groups.find((g) => g.id === targetGroupId);
          if (!targetItem || !targetGroup || targetItem.groupId === targetGroupId) {
            return state;
          }
          changed = true;
          const duplicateInTarget = state.items.some(
            (item) =>
              item.groupId === targetGroupId &&
              item.path.toLowerCase() === targetItem.path.toLowerCase(),
          );
          const remaining = state.items.filter((item) => item.id !== itemId);
          const nextItems = duplicateInTarget
            ? remaining
            : [{ ...targetItem, groupId: targetGroupId }, ...remaining];

          return {
            items: nextItems,
            lastFeedback: makeFeedback(
              duplicateInTarget
                ? `「${targetGroup.name}」已有该文件，已合并`
                : `已移至「${targetGroup.name}」`,
              'info',
            ),
          };
        });
        if (changed) {
          await persistIfWritable();
        }
      },

      removeItem: async (itemId) => {
        set((state) => {
          const nextItems = state.items.filter((item) => item.id !== itemId);
          const pruned = pruneTransientMaps(nextItems, state.iconMap, state.missingItemIds);
          return {
            items: nextItems,
            ...pruned,
          };
        });
        await persistIfWritable();
      },

      clearActiveGroup: async () => {
        set((state) => {
          const nextItems = state.items.filter((item) => item.groupId !== state.activeGroupId);
          const pruned = pruneTransientMaps(nextItems, state.iconMap, state.missingItemIds);
          return {
            items: nextItems,
            ...pruned,
            lastFeedback: makeFeedback('已清空当前分组（原文件不受影响）', 'info'),
          };
        });
        await persistIfWritable();
      },

      openItem: async (item) => {
        try {
          await fsBridge.openPath(item.path);
        } catch (err) {
          const bridgeErr = toBridgeError(err, `无法打开「${item.name}」`);
          const isMissing = bridgeErr instanceof BridgeError && bridgeErr.code === 'PATH_NOT_FOUND';
          set((state) => ({
            missingItemIds: isMissing
              ? { ...state.missingItemIds, [item.id]: true }
              : state.missingItemIds,
            lastFeedback: makeFeedback(
              isMissing ? `「${item.name}」原文件可能已移动或删除` : bridgeErr.message,
              isMissing ? 'warning' : 'error',
            ),
          }));
        }
      },

      revealItem: async (item) => {
        try {
          await fsBridge.revealInExplorer(item.path);
        } catch (err) {
          const bridgeErr = toBridgeError(err, `无法定位「${item.name}」`);
          const isMissing = bridgeErr instanceof BridgeError && bridgeErr.code === 'PATH_NOT_FOUND';
          set((state) => ({
            missingItemIds: isMissing
              ? { ...state.missingItemIds, [item.id]: true }
              : state.missingItemIds,
            lastFeedback: makeFeedback(
              isMissing ? `找不到「${item.name}」所在路径` : bridgeErr.message,
              isMissing ? 'warning' : 'error',
            ),
          }));
        }
      },

      copyPath: async (path) => {
        try {
          await systemBridge.writeClipboardText(path);
          set({ lastFeedback: makeFeedback('已复制文件路径', 'success') });
          return true;
        } catch (err) {
          set({
            lastFeedback: makeFeedback(toBridgeError(err, '复制路径失败，请重试').message, 'error'),
          });
          return false;
        }
      },

      refreshExistence: async (groupId) => {
        const allItems = get().items;
        const snapshotItems = groupId
          ? allItems.filter((item) => item.groupId === groupId)
          : allItems;
        if (snapshotItems.length === 0) {
          return;
        }
        try {
          const results = await fsBridge.checkPathsExist(snapshotItems.map((item) => item.path));
          set((state) => {
            const liveIds = new Set(state.items.map((item) => item.id));
            const nextMissing: Record<string, boolean> = {};
            for (const [id, val] of Object.entries(state.missingItemIds)) {
              if (val && liveIds.has(id)) {
                nextMissing[id] = true;
              }
            }
            snapshotItems.forEach((item, idx) => {
              if (!liveIds.has(item.id)) {
                return;
              }
              if (results[idx] === false) {
                nextMissing[item.id] = true;
              } else if (results[idx] === true) {
                delete nextMissing[item.id];
              }
            });
            const prevKeys = Object.keys(state.missingItemIds);
            const nextKeys = Object.keys(nextMissing);
            if (
              prevKeys.length === nextKeys.length &&
              nextKeys.every((k) => Boolean(state.missingItemIds[k]) === Boolean(nextMissing[k]))
            ) {
              return state;
            }
            return { missingItemIds: nextMissing };
          });
        } catch (err) {
          console.warn('[useShelfStore] refreshExistence failed:', err);
        }
      },

      loadIconsForPaths: async (paths) => {
        const existing = get().iconMap;
        const needed = Array.from(new Set(paths)).filter((p) => !Object.hasOwn(existing, p));
        if (needed.length === 0) {
          return;
        }
        try {
          const fetched = await fsBridge.getIcons(needed);
          if (Object.keys(fetched).length > 0) {
            set((state) => ({
              iconMap: { ...state.iconMap, ...fetched },
            }));
          }
        } catch (err) {
          console.warn('[useShelfStore] loadIconsForPaths failed:', err);
        }
      },

      subscribeNativeDrop: async (onDraggingChange, isActive) => {
        return fsBridge.subscribeNativeFileDrop({
          onEnter: () => {
            if (isActive()) {
              onDraggingChange(true);
            }
          },
          onLeave: () => {
            if (isActive()) {
              onDraggingChange(false);
            }
          },
          onDrop: (paths) => {
            if (!isActive()) {
              return;
            }
            onDraggingChange(false);
            void get().addDroppedPaths(paths);
          },
        });
      },
    };
  });
}

export const useShelfStore = createShelfStore();
