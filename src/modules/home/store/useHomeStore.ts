import { create } from 'zustand';

import { toBridgeError } from '@/bridge/runtime';
import { storageBridge } from '@/bridge/storageBridge';
import { widgetBridge } from '@/bridge/widgetBridge';
import type { ToastTone } from '@/types/module';
import {
  type DesktopWidgetState,
  isPluginWidgetId,
  toPluginWidgetId,
  type WidgetId,
  type WidgetSize,
} from '@/types/widget';
import { type DropPlacement, moveItemById } from '@/utils/usePointerGridSort';
import { isValidWidgetId, WIDGET_REGISTRY } from '@/widgets/registry';
import { DEFAULT_HOME_DATA, DEFAULT_HOME_SLOTS, HOME_MODULE_ID } from '../constants';
import type { HomeStoreData, HomeWidgetSlot } from '../types';

export interface HomeFeedback {
  id: number;
  message: string;
  tone: ToastTone;
}

interface HomeStoreState {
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
  moveWidget: (id: WidgetId, direction: -1 | 1) => Promise<void>;
  reorderWidgets: (fromId: WidgetId, toId: WidgetId, placement?: DropPlacement) => Promise<void>;
  persistCurrentLayout: () => Promise<void>;
  resetLayout: () => Promise<void>;
  togglePinToDesktop: (id: WidgetId) => Promise<void>;
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function sanitizeHomeData(raw: unknown): HomeStoreData | null {
  if (!isRecord(raw) || !Array.isArray(raw.slots)) {
    return null;
  }
  const seen = new Set<WidgetId>();
  const slots: HomeWidgetSlot[] = [];

  for (const item of raw.slots) {
    if (!isRecord(item) || typeof item.id !== 'string' || !isValidWidgetId(item.id)) {
      continue;
    }
    if (seen.has(item.id)) {
      continue;
    }
    seen.add(item.id);
    const size: WidgetSize = item.size === 'half' ? 'half' : 'full';
    slots.push({
      id: item.id,
      enabled: Boolean(item.enabled),
      size,
    });
  }

  // 自动补齐后续版本新增的微组件，避免老配置文件漏掉新组件
  for (const def of WIDGET_REGISTRY) {
    if (!seen.has(def.id)) {
      seen.add(def.id);
      slots.push({
        id: def.id,
        enabled: true,
        size: def.defaultSize,
      });
    }
  }

  return { version: 1, slots };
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
    const persistIfWritable = async (slots: HomeWidgetSlot[]) => {
      if (get().readOnlyError) {
        return;
      }
      try {
        await storageBridge.saveModule<HomeStoreData>(HOME_MODULE_ID, {
          version: 1,
          slots,
        });
      } catch {
        // Error toast emitted centrally by storageBridge.onSaveError.
      }
    };

    return {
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
          const validPluginWidgetIds = new Set(enabledPluginIds.map(toPluginWidgetId));
          let changed = false;
          const nextSlots: HomeWidgetSlot[] = [];
          const existing = new Set<WidgetId>();

          for (const slot of state.slots) {
            if (isPluginWidgetId(slot.id) && !validPluginWidgetIds.has(slot.id)) {
              // 保留已停用插件的排序偏好但仅在活跃列表展示时过滤；若被移除不影响持久化
              existing.add(slot.id);
              nextSlots.push(slot);
              continue;
            }
            existing.add(slot.id);
            nextSlots.push(slot);
          }

          for (const pid of enabledPluginIds) {
            const wid = toPluginWidgetId(pid);
            if (!existing.has(wid)) {
              existing.add(wid);
              nextSlots.push({ id: wid, enabled: false, size: 'full' });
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
        let nextSlots: HomeWidgetSlot[] = [];
        set((state) => {
          const exists = state.slots.some((slot) => slot.id === id);
          nextSlots = exists
            ? state.slots.map((slot) =>
                slot.id === id ? { ...slot, enabled: !slot.enabled } : slot,
              )
            : [...state.slots, { id, enabled: true, size: 'full' }];
          return { slots: nextSlots };
        });
        await persistIfWritable(nextSlots);
      },

      setWidgetEnabled: async (id, enabled) => {
        let nextSlots: HomeWidgetSlot[] = [];
        set((state) => {
          const exists = state.slots.some((slot) => slot.id === id);
          nextSlots = exists
            ? state.slots.map((slot) => (slot.id === id ? { ...slot, enabled } : slot))
            : [...state.slots, { id, enabled, size: 'full' }];
          return { slots: nextSlots };
        });
        await persistIfWritable(nextSlots);
      },

      toggleWidgetSize: async (id) => {
        let nextSlots: HomeWidgetSlot[] = [];
        set((state) => {
          const exists = state.slots.some((slot) => slot.id === id);
          nextSlots = exists
            ? state.slots.map((slot) =>
                slot.id === id ? { ...slot, size: slot.size === 'full' ? 'half' : 'full' } : slot,
              )
            : [...state.slots, { id, enabled: true, size: 'half' }];
          return { slots: nextSlots };
        });
        await persistIfWritable(nextSlots);
      },

      moveWidget: async (id, direction) => {
        let nextSlots: HomeWidgetSlot[] = [];
        let changed = false;
        set((state) => {
          const idx = state.slots.findIndex((s) => s.id === id);
          const targetIdx = idx + direction;
          if (idx < 0 || targetIdx < 0 || targetIdx >= state.slots.length) {
            return state;
          }
          changed = true;
          const copy = [...state.slots];
          const [moved] = copy.splice(idx, 1);
          if (!moved) {
            return state;
          }
          copy.splice(targetIdx, 0, moved);
          nextSlots = copy;
          return { slots: nextSlots };
        });
        if (changed) {
          await persistIfWritable(nextSlots);
        }
      },

      reorderWidgets: async (fromId, toId, placement = 'before') => {
        let nextSlots: HomeWidgetSlot[] = [];
        let changed = false;
        set((state) => {
          const moved = moveItemById(state.slots, fromId, toId, placement);
          if (!moved) {
            return state;
          }
          changed = true;
          nextSlots = moved;
          return { slots: nextSlots };
        });
        if (changed) {
          await persistIfWritable(nextSlots);
        }
      },

      persistCurrentLayout: async () => {
        await persistIfWritable(get().slots);
      },

      resetLayout: async () => {
        const defaults = DEFAULT_HOME_SLOTS.map((slot) => ({ ...slot }));
        set({
          slots: defaults,
          lastFeedback: makeFeedback('已恢复默认首页布局', 'info'),
        });
        await persistIfWritable(defaults);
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
    };
  });
}

export const useHomeStore = createHomeStore();
