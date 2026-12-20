import { create } from 'zustand';

import { toBridgeError } from '@/bridge/runtime';
import { storageBridge } from '@/bridge/storageBridge';
import { widgetBridge } from '@/bridge/widgetBridge';
import type { ToastTone } from '@/types/module';
import type { SettingPrimitiveValue, SettingValuesMap } from '@/types/settings';
import {
  type DesktopWidgetState,
  isPluginWidgetId,
  toPluginWidgetId,
  type WidgetId,
  type WidgetSize,
} from '@/types/widget';
import { type DropPlacement, moveItemById } from '@/utils/usePointerGridSort';
import { isValidWidgetId, WIDGET_REGISTRY } from '@/widgets/registry';
import {
  cloneDefaultContainers,
  DEFAULT_HOME_DATA,
  DEFAULT_HOME_SLOTS,
  getDefaultSpanForWidget,
  HOME_GRID_COLS,
  HOME_MODULE_ID,
  MAX_WIDGET_ROWS,
  MIN_CONTAINER_COLS,
  MIN_WIDGET_COLS,
  MIN_WIDGET_ROWS,
} from '../constants';
import type { HomeContainer, HomeStoreData, HomeWidgetPlacement, HomeWidgetSlot } from '../types';

export interface HomeFeedback {
  id: number;
  message: string;
  tone: ToastTone;
}

interface HomeStoreState {
  containers: HomeContainer[];
  slots: HomeWidgetSlot[];
  desktopStates: DesktopWidgetState[];
  editMode: boolean;
  readOnlyError: string | null;
  lastFeedback: HomeFeedback | null;
  hydrated: boolean;

  init: (force?: boolean) => Promise<void>;
  subscribeDesktopWidgets: () => Promise<() => void>;
  syncInstalledPlugins: (enabledPluginIds: readonly string[]) => void;
  setEditMode: (editing: boolean) => void;
  toggleWidgetEnabled: (id: WidgetId) => Promise<void>;
  setWidgetEnabled: (id: WidgetId, enabled: boolean) => Promise<void>;
  toggleWidgetSize: (id: WidgetId) => Promise<void>;
  persistCurrentLayout: () => Promise<void>;
  resetLayout: () => Promise<void>;
  togglePinToDesktop: (id: WidgetId) => Promise<void>;

  // 容器与多实例自由栅格能力
  addContainer: (
    title?: string,
    options?: { moveInstanceId?: string; newWidgetId?: WidgetId },
  ) => Promise<string>;
  removeContainer: (containerId: string) => Promise<void>;
  renameContainer: (containerId: string, title: string) => Promise<void>;
  resizeContainer: (containerId: string, colSpan: number) => Promise<void>;
  toggleContainerCompact: (containerId: string) => Promise<void>;
  toggleContainerHeader: (containerId: string) => Promise<void>;
  setAllHeadersVisible: (visible: boolean) => Promise<void>;
  reorderContainers: (
    fromContainerId: string,
    toContainerId: string,
    placement?: DropPlacement,
  ) => Promise<void>;

  addWidgetInstance: (
    containerId: string,
    widgetId: WidgetId,
    targetInstanceId?: string,
    placement?: DropPlacement,
  ) => Promise<string>;
  removeWidgetInstance: (instanceId: string) => Promise<void>;
  resizeWidgetInstance: (instanceId: string, colSpan: number, rowSpan: number) => Promise<void>;
  toggleWidgetInstanceHeader: (instanceId: string) => Promise<void>;
  updateWidgetInstanceTitle: (instanceId: string, title: string) => Promise<void>;
  updateWidgetInstanceConfig: (
    instanceId: string,
    key: string,
    value: SettingPrimitiveValue,
  ) => Promise<void>;
  resetWidgetInstanceConfig: (instanceId: string) => Promise<void>;
  moveWidgetInstance: (
    instanceId: string,
    targetContainerId: string,
    targetInstanceId?: string,
    placement?: DropPlacement,
  ) => Promise<void>;
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function sanitizeConfigMap(raw: unknown): SettingValuesMap | undefined {
  if (!isRecord(raw)) return undefined;
  const clean: SettingValuesMap = {};
  let hasAny = false;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string') {
      clean[k] = v;
      hasAny = true;
    }
  }
  return hasAny ? clean : undefined;
}

function generateInstanceId(widgetId: WidgetId): string {
  const safePrefix = widgetId.replace(/[^a-z0-9-]/gi, '_').slice(0, 14);
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `inst_${safePrefix}_${crypto.randomUUID().slice(0, 6)}`;
  }
  return `inst_${safePrefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
}

function generateContainerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `cnt_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `cnt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
}

function deriveSlotsFromContainers(
  containers: readonly HomeContainer[],
  existingSlots: readonly HomeWidgetSlot[] = [],
): HomeWidgetSlot[] {
  const placedMap = new Map<WidgetId, HomeWidgetPlacement>();
  const placedOrder: WidgetId[] = [];
  for (const container of containers) {
    for (const item of container.items) {
      if (!placedMap.has(item.widgetId)) {
        placedMap.set(item.widgetId, item);
        placedOrder.push(item.widgetId);
      }
    }
  }

  const slots: HomeWidgetSlot[] = [];
  const seen = new Set<WidgetId>();

  for (const wid of placedOrder) {
    const placement = placedMap.get(wid);
    if (!placement) continue;
    seen.add(wid);
    slots.push({
      id: wid,
      enabled: true,
      size: placement.colSpan >= 8 ? 'full' : 'half',
    });
  }

  for (const old of existingSlots) {
    if (!seen.has(old.id)) {
      seen.add(old.id);
      slots.push({ ...old, enabled: false });
    }
  }

  for (const def of WIDGET_REGISTRY) {
    if (!seen.has(def.id)) {
      seen.add(def.id);
      slots.push({ id: def.id, enabled: false, size: def.defaultSize });
    }
  }

  return slots;
}

function migrateLegacySlotsToContainers(rawSlots: unknown[]): HomeContainer[] {
  const enabledIds: WidgetId[] = [];
  const seen = new Set<WidgetId>();

  for (const entry of rawSlots) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !isValidWidgetId(entry.id)) {
      continue;
    }
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    if (entry.enabled) {
      enabledIds.push(entry.id);
    }
  }

  for (const def of WIDGET_REGISTRY) {
    if (!seen.has(def.id)) {
      seen.add(def.id);
      enabledIds.push(def.id);
    }
  }

  const mainItems: HomeWidgetPlacement[] = [];
  const assetItems: HomeWidgetPlacement[] = [];
  const assetIds = new Set<WidgetId>(['files', 'clipboard']);

  for (const wid of enabledIds) {
    const span = getDefaultSpanForWidget(wid);
    const placement: HomeWidgetPlacement = {
      instanceId: `inst_${wid.replace(/[^a-z0-9-]/gi, '_')}`,
      widgetId: wid,
      colSpan: span.colSpan,
      rowSpan: span.rowSpan,
    };
    if (assetIds.has(wid) || isPluginWidgetId(wid)) {
      assetItems.push(placement);
    } else {
      mainItems.push(placement);
    }
  }

  const containers: HomeContainer[] = [];
  if (mainItems.length > 0) {
    containers.push({
      id: 'container_main',
      title: '常用工作区',
      colSpan: 12,
      compact: true,
      items: mainItems,
    });
  }
  if (assetItems.length > 0) {
    containers.push({
      id: 'container_assets',
      title: '文件与剪贴板',
      colSpan: 12,
      compact: true,
      items: assetItems,
    });
  }
  if (containers.length === 0) {
    containers.push({
      id: 'container_main',
      title: '常用工作区',
      colSpan: 12,
      compact: true,
      items: [],
    });
  }
  return containers;
}

function sanitizeHomeData(raw: unknown): HomeStoreData | null {
  if (!isRecord(raw)) {
    return null;
  }

  if (raw.version === 2 && Array.isArray(raw.containers)) {
    const containers: HomeContainer[] = [];
    const seenContainerIds = new Set<string>();
    const seenInstanceIds = new Set<string>();

    for (const c of raw.containers) {
      if (!isRecord(c) || typeof c.id !== 'string' || !c.id.trim() || seenContainerIds.has(c.id)) {
        continue;
      }
      seenContainerIds.add(c.id);
      const items: HomeWidgetPlacement[] = [];
      if (Array.isArray(c.items)) {
        for (const it of c.items) {
          if (!isRecord(it) || typeof it.widgetId !== 'string' || !isValidWidgetId(it.widgetId)) {
            continue;
          }
          const rawInst =
            typeof it.instanceId === 'string' && it.instanceId.trim()
              ? it.instanceId.trim().slice(0, 48)
              : `inst_${it.widgetId.replace(/[^a-z0-9-]/gi, '_')}`;
          const instanceId = seenInstanceIds.has(rawInst)
            ? generateInstanceId(it.widgetId)
            : rawInst;
          seenInstanceIds.add(instanceId);

          const defSpan = getDefaultSpanForWidget(it.widgetId);
          const customTitle =
            typeof it.customTitle === 'string' && it.customTitle.trim()
              ? it.customTitle.trim().slice(0, 24)
              : undefined;
          const config = sanitizeConfigMap(it.config);
          items.push({
            instanceId,
            widgetId: it.widgetId,
            ...(customTitle ? { customTitle } : {}),
            ...(config ? { config } : {}),
            colSpan: clampInt(it.colSpan, MIN_WIDGET_COLS, HOME_GRID_COLS, defSpan.colSpan),
            rowSpan: clampInt(it.rowSpan, MIN_WIDGET_ROWS, MAX_WIDGET_ROWS, defSpan.rowSpan),
            ...(it.showHeader === false ? { showHeader: false } : {}),
          });
        }
      }
      containers.push({
        id: c.id.trim().slice(0, 48),
        title: typeof c.title === 'string' ? c.title.slice(0, 24) : '',
        colSpan: clampInt(c.colSpan, MIN_CONTAINER_COLS, HOME_GRID_COLS, HOME_GRID_COLS),
        compact: c.compact !== false,
        ...(c.showHeader === false ? { showHeader: false } : {}),
        items,
      });
    }

    const legacySlots: HomeWidgetSlot[] = [];
    if (Array.isArray(raw.slots)) {
      for (const s of raw.slots) {
        if (!isRecord(s) || typeof s.id !== 'string' || !isValidWidgetId(s.id)) continue;
        const size: WidgetSize = s.size === 'half' ? 'half' : 'full';
        legacySlots.push({ id: s.id, enabled: Boolean(s.enabled), size });
      }
    }

    return {
      version: 2,
      containers,
      slots: deriveSlotsFromContainers(containers, legacySlots),
    };
  }

  if (Array.isArray(raw.slots)) {
    const containers = migrateLegacySlotsToContainers(raw.slots);
    return {
      version: 2,
      containers,
      slots: deriveSlotsFromContainers(containers),
    };
  }

  return null;
}

function extractInstance(
  containers: readonly HomeContainer[],
  instanceId: string,
): { next: HomeContainer[]; removed: HomeWidgetPlacement | null } {
  let removed: HomeWidgetPlacement | null = null;
  const next = containers.map((c) => {
    const idx = c.items.findIndex((it) => it.instanceId === instanceId);
    if (idx < 0) return c;
    removed = c.items[idx] ?? null;
    return {
      ...c,
      items: c.items.filter((it) => it.instanceId !== instanceId),
    };
  });
  return { next, removed };
}

function createHomeStore() {
  let initPromise: Promise<void> | null = null;
  let feedbackSeq = 0;

  const makeFeedback = (message: string, tone: ToastTone = 'info'): HomeFeedback => ({
    id: ++feedbackSeq,
    message,
    tone,
  });

  return create<HomeStoreState>((set, get) => {
    const persistIfWritable = async (containers: HomeContainer[], slots: HomeWidgetSlot[]) => {
      if (get().readOnlyError) {
        return;
      }
      try {
        await storageBridge.saveModule<HomeStoreData>(HOME_MODULE_ID, {
          version: 2,
          containers,
          slots,
        });
      } catch {
        // Error toast emitted centrally by storageBridge.onSaveError.
      }
    };

    const commitContainers = async (
      updater: (prev: HomeContainer[]) => {
        containers: HomeContainer[];
        changed?: boolean;
        feedback?: HomeFeedback;
      },
    ) => {
      let nextContainers: HomeContainer[] = [];
      let nextSlots: HomeWidgetSlot[] = [];
      let shouldPersist = false;
      set((state) => {
        const res = updater(state.containers);
        if (res.changed === false) {
          return state;
        }
        shouldPersist = true;
        nextContainers = res.containers;
        nextSlots = deriveSlotsFromContainers(nextContainers, state.slots);
        return {
          containers: nextContainers,
          slots: nextSlots,
          ...(res.feedback ? { lastFeedback: res.feedback } : {}),
        };
      });
      if (shouldPersist) {
        await persistIfWritable(nextContainers, nextSlots);
      }
    };

    return {
      containers: cloneDefaultContainers(),
      slots: DEFAULT_HOME_SLOTS.map((slot) => ({ ...slot })),
      desktopStates: [],
      editMode: false,
      readOnlyError: null,
      lastFeedback: null,
      hydrated: false,

      init: async (force = false) => {
        if (!force && get().hydrated && !get().readOnlyError) {
          return;
        }
        if (initPromise) {
          await initPromise;
          return;
        }
        initPromise = (async () => {
          try {
            const [loaded, desktopStates] = await Promise.all([
              storageBridge.loadModule<HomeStoreData>(
                HOME_MODULE_ID,
                DEFAULT_HOME_DATA,
                sanitizeHomeData,
              ),
              widgetBridge.listStates().catch(() => []),
            ]);

            if (loaded.status === 'error') {
              const errMsg = loaded.error?.message ?? '加载首页布局配置失败';
              set({
                desktopStates,
                readOnlyError: errMsg,
                hydrated: true,
                lastFeedback: makeFeedback(`${errMsg}（已进入只读保护）`, 'error'),
              });
              return;
            }

            set({
              containers: loaded.data.containers,
              slots: loaded.data.slots,
              desktopStates,
              readOnlyError: null,
              hydrated: true,
            });
          } finally {
            initPromise = null;
          }
        })();
        await initPromise;
      },

      subscribeDesktopWidgets: async () => {
        const unlisten = await widgetBridge.onWidgetsChanged((states) => {
          set({ desktopStates: states });
        });
        return unlisten;
      },

      syncInstalledPlugins: (enabledPluginIds) => {
        set((state) => {
          const existing = new Set<WidgetId>(state.slots.map((s) => s.id));
          let changed = false;
          const nextSlots = [...state.slots];

          for (const pid of enabledPluginIds) {
            const wid = toPluginWidgetId(pid);
            if (!existing.has(wid)) {
              existing.add(wid);
              nextSlots.push({ id: wid, enabled: false, size: 'half' });
              changed = true;
            }
          }

          return changed ? { slots: nextSlots } : state;
        });
      },

      setEditMode: (editMode) => {
        set({ editMode });
      },

      toggleWidgetEnabled: async (id) => {
        const currentlyPlaced = get().containers.some((c) =>
          c.items.some((it) => it.widgetId === id),
        );
        if (currentlyPlaced) {
          await commitContainers((prev) => ({
            containers: prev.map((c) => ({
              ...c,
              items: c.items.filter((it) => it.widgetId !== id),
            })),
          }));
        } else {
          const firstId = get().containers[0]?.id;
          if (firstId) {
            await get().addWidgetInstance(firstId, id);
          } else {
            await get().addContainer('新容器', { newWidgetId: id });
          }
        }
      },

      setWidgetEnabled: async (id, enabled) => {
        const currentlyPlaced = get().containers.some((c) =>
          c.items.some((it) => it.widgetId === id),
        );
        if (enabled === currentlyPlaced) return;
        await get().toggleWidgetEnabled(id);
      },

      toggleWidgetSize: async (id) => {
        await commitContainers((prev) => {
          let found = false;
          const containers = prev.map((c) => ({
            ...c,
            items: c.items.map((it) => {
              if (it.widgetId !== id) return it;
              found = true;
              return { ...it, colSpan: it.colSpan >= 8 ? 6 : 12 };
            }),
          }));
          return { containers, changed: found };
        });
      },

      persistCurrentLayout: async () => {
        await persistIfWritable(get().containers, get().slots);
      },

      resetLayout: async () => {
        const containers = cloneDefaultContainers();
        const slots = deriveSlotsFromContainers(containers, get().slots);
        set({
          containers,
          slots,
          lastFeedback: makeFeedback('已恢复默认首页容器布局', 'info'),
        });
        await persistIfWritable(containers, slots);
      },

      togglePinToDesktop: async (id) => {
        const current = get().desktopStates.find((w) => w.widgetId === id);
        const isOpen = Boolean(current?.open);
        try {
          if (isOpen) {
            await widgetBridge.closeWidget(id);
            set({ lastFeedback: makeFeedback('已从桌面收回该小组件', 'info') });
          } else {
            await widgetBridge.openWidget(id, 'desktop');
            set({
              lastFeedback: makeFeedback('已固定到桌面（支持拖放位置与置底/置顶切换）', 'success'),
            });
          }
          const latest = await widgetBridge.listStates().catch(() => get().desktopStates);
          set({ desktopStates: latest });
        } catch (err) {
          set({
            lastFeedback: makeFeedback(
              toBridgeError(err, '操作桌面小组件失败，请重试').message,
              'error',
            ),
          });
        }
      },

      addContainer: async (title, options) => {
        const id = generateContainerId();
        await commitContainers((prev) => {
          const cleanTitle = (title ?? `容器 ${prev.length + 1}`).trim().slice(0, 24);
          let base = [...prev];
          let items: HomeWidgetPlacement[] = [];

          if (options?.moveInstanceId) {
            const { next, removed } = extractInstance(base, options.moveInstanceId);
            base = next;
            if (removed) {
              items = [{ ...removed }];
            }
          } else if (options?.newWidgetId) {
            const span = getDefaultSpanForWidget(options.newWidgetId);
            items = [
              {
                instanceId: generateInstanceId(options.newWidgetId),
                widgetId: options.newWidgetId,
                colSpan: span.colSpan,
                rowSpan: span.rowSpan,
              },
            ];
          }

          const created: HomeContainer = {
            id,
            title: cleanTitle,
            colSpan: HOME_GRID_COLS,
            compact: true,
            items,
          };
          return {
            containers: [...base, created],
            feedback: makeFeedback(
              options?.moveInstanceId || options?.newWidgetId
                ? `已放入新建容器「${cleanTitle}」`
                : `已新增容器「${cleanTitle}」`,
              'success',
            ),
          };
        });
        return id;
      },

      removeContainer: async (containerId) => {
        await commitContainers((prev) => {
          if (!prev.some((c) => c.id === containerId)) {
            return { containers: prev, changed: false };
          }
          return {
            containers: prev.filter((c) => c.id !== containerId),
            feedback: makeFeedback('已删除该容器（组件可随时从组件库拖入）', 'info'),
          };
        });
      },

      renameContainer: async (containerId, title) => {
        const trimmed = title.trim().slice(0, 24);
        await commitContainers((prev) => {
          let changed = false;
          const containers = prev.map((c) => {
            if (c.id !== containerId || c.title === trimmed) return c;
            changed = true;
            return { ...c, title: trimmed };
          });
          return { containers, changed };
        });
      },

      resizeContainer: async (containerId, colSpan) => {
        const clamped = clampInt(colSpan, MIN_CONTAINER_COLS, HOME_GRID_COLS, HOME_GRID_COLS);
        await commitContainers((prev) => {
          let changed = false;
          const containers = prev.map((c) => {
            if (c.id !== containerId || c.colSpan === clamped) return c;
            changed = true;
            return { ...c, colSpan: clamped };
          });
          return { containers, changed };
        });
      },

      toggleContainerCompact: async (containerId) => {
        await commitContainers((prev) => {
          let changed = false;
          const containers = prev.map((c) => {
            if (c.id !== containerId) return c;
            changed = true;
            return { ...c, compact: !c.compact };
          });
          return { containers, changed };
        });
      },

      toggleContainerHeader: async (containerId) => {
        await commitContainers((prev) => {
          let changed = false;
          const containers = prev.map((c) => {
            if (c.id !== containerId) return c;
            changed = true;
            return { ...c, showHeader: c.showHeader === false };
          });
          return { containers, changed };
        });
      },

      setAllHeadersVisible: async (visible) => {
        await commitContainers((prev) => ({
          containers: prev.map((c) => ({
            ...c,
            showHeader: visible,
            items: c.items.map((it) => ({ ...it, showHeader: visible })),
          })),
          feedback: makeFeedback(
            visible
              ? '已显示全部容器与组件标题'
              : '已隐藏全部容器与组件标题（进入「布局」可随时恢复）',
            'info',
          ),
        }));
      },

      reorderContainers: async (fromContainerId, toContainerId, placement = 'before') => {
        await commitContainers((prev) => {
          const moved = moveItemById(prev, fromContainerId, toContainerId, placement);
          if (!moved) return { containers: prev, changed: false };
          return { containers: moved };
        });
      },

      addWidgetInstance: async (containerId, widgetId, targetInstanceId, placement = 'after') => {
        const instanceId = generateInstanceId(widgetId);
        const span = getDefaultSpanForWidget(widgetId);
        const created: HomeWidgetPlacement = {
          instanceId,
          widgetId,
          colSpan: span.colSpan,
          rowSpan: span.rowSpan,
        };
        await commitContainers((prev) => {
          if (!prev.some((c) => c.id === containerId)) {
            return { containers: prev, changed: false };
          }
          const containers = prev.map((c) => {
            if (c.id !== containerId) return c;
            const copy = [...c.items];
            if (targetInstanceId) {
              const targetIdx = copy.findIndex((it) => it.instanceId === targetInstanceId);
              if (targetIdx >= 0) {
                const insertIdx = placement === 'after' ? targetIdx + 1 : targetIdx;
                copy.splice(insertIdx, 0, created);
                return { ...c, items: copy };
              }
            }
            copy.push(created);
            return { ...c, items: copy };
          });
          return {
            containers,
            feedback: makeFeedback('已拖入新组件卡片，点击标题可独立配置', 'success'),
          };
        });
        return instanceId;
      },

      removeWidgetInstance: async (instanceId) => {
        await commitContainers((prev) => {
          const { next, removed } = extractInstance(prev, instanceId);
          return { containers: next, changed: Boolean(removed) };
        });
      },

      resizeWidgetInstance: async (instanceId, colSpan, rowSpan) => {
        const nextCols = clampInt(colSpan, MIN_WIDGET_COLS, HOME_GRID_COLS, 6);
        const nextRows = clampInt(rowSpan, MIN_WIDGET_ROWS, MAX_WIDGET_ROWS, 3);
        await commitContainers((prev) => {
          let changed = false;
          const containers = prev.map((c) => ({
            ...c,
            items: c.items.map((it) => {
              if (it.instanceId !== instanceId) return it;
              if (it.colSpan === nextCols && it.rowSpan === nextRows) return it;
              changed = true;
              return { ...it, colSpan: nextCols, rowSpan: nextRows };
            }),
          }));
          return { containers, changed };
        });
      },

      toggleWidgetInstanceHeader: async (instanceId) => {
        await commitContainers((prev) => {
          let changed = false;
          const containers = prev.map((c) => ({
            ...c,
            items: c.items.map((it) => {
              if (it.instanceId !== instanceId) return it;
              changed = true;
              return { ...it, showHeader: it.showHeader === false };
            }),
          }));
          return { containers, changed };
        });
      },

      updateWidgetInstanceTitle: async (instanceId, title) => {
        const trimmed = title.trim().slice(0, 24);
        await commitContainers((prev) => {
          let changed = false;
          const containers = prev.map((c) => ({
            ...c,
            items: c.items.map((it) => {
              if (it.instanceId !== instanceId) return it;
              if ((it.customTitle ?? '') === trimmed) return it;
              changed = true;
              if (!trimmed) {
                const rest = { ...it };
                delete rest.customTitle;
                return rest;
              }
              return { ...it, customTitle: trimmed };
            }),
          }));
          return { containers, changed };
        });
      },

      updateWidgetInstanceConfig: async (instanceId, key, value) => {
        await commitContainers((prev) => {
          let changed = false;
          const containers = prev.map((c) => ({
            ...c,
            items: c.items.map((it) => {
              if (it.instanceId !== instanceId) return it;
              if (it.config?.[key] === value) return it;
              changed = true;
              return {
                ...it,
                config: {
                  ...(it.config ?? {}),
                  [key]: value,
                },
              };
            }),
          }));
          return { containers, changed };
        });
      },

      resetWidgetInstanceConfig: async (instanceId) => {
        await commitContainers((prev) => {
          let changed = false;
          const containers = prev.map((c) => ({
            ...c,
            items: c.items.map((it) => {
              if (it.instanceId !== instanceId) return it;
              if (!it.config && !it.customTitle) return it;
              changed = true;
              const rest = { ...it };
              delete rest.config;
              delete rest.customTitle;
              return rest;
            }),
          }));
          return { containers, changed };
        });
      },

      moveWidgetInstance: async (
        instanceId,
        targetContainerId,
        targetInstanceId,
        placement = 'before',
      ) => {
        if (targetInstanceId && targetInstanceId === instanceId) return;
        await commitContainers((prev) => {
          if (!prev.some((c) => c.id === targetContainerId)) {
            return { containers: prev, changed: false };
          }
          const { next, removed } = extractInstance(prev, instanceId);
          if (!removed) {
            return { containers: prev, changed: false };
          }
          const containers = next.map((c) => {
            if (c.id !== targetContainerId) return c;
            const copy = [...c.items];
            if (targetInstanceId) {
              const targetIdx = copy.findIndex((it) => it.instanceId === targetInstanceId);
              if (targetIdx >= 0) {
                const insertIdx = placement === 'after' ? targetIdx + 1 : targetIdx;
                copy.splice(insertIdx, 0, removed);
                return { ...c, items: copy };
              }
            }
            copy.push(removed);
            return { ...c, items: copy };
          });
          return { containers };
        });
      },
    };
  });
}

export const useHomeStore = createHomeStore();
