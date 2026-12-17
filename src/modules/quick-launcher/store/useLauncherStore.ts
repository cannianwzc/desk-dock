import { create } from 'zustand';

import { fsBridge } from '@/bridge/fsBridge';
import { toBridgeError } from '@/bridge/runtime';
import { storageBridge } from '@/bridge/storageBridge';
import { systemBridge, type SystemQuickActionId } from '@/bridge/systemBridge';
import type { ToastTone } from '@/types/module';
import { type DropPlacement, moveItemById } from '@/utils/usePointerGridSort';
import {
  createDefaultPresetItems,
  DEFAULT_LAUNCHER_DATA,
  MAX_LAUNCHER_ITEMS,
  QUICK_LAUNCHER_MODULE_ID,
  SYSTEM_ACTION_ID_SET,
} from '../constants';
import type {
  LauncherAccent,
  LauncherActionKind,
  LauncherFilter,
  LauncherStoreData,
  QuickActionDraft,
  QuickActionItem,
} from '../types';

export interface LauncherFeedback {
  id: number;
  message: string;
  tone: ToastTone;
}

interface LauncherStoreState {
  items: QuickActionItem[];
  filter: LauncherFilter;
  searchQuery: string;
  lastExecutedId: string | null;
  readOnlyError: string | null;
  lastFeedback: LauncherFeedback | null;
  hydrated: boolean;

  init: (force?: boolean) => Promise<void>;
  addAction: (draft: QuickActionDraft) => Promise<boolean>;
  updateAction: (id: string, draft: QuickActionDraft) => Promise<boolean>;
  removeAction: (id: string) => Promise<void>;
  reorderActions: (fromId: string, toId: string, placement?: DropPlacement) => Promise<void>;
  persistCurrentItems: () => Promise<void>;
  togglePin: (id: string) => Promise<void>;
  restorePresets: () => Promise<void>;
  executeAction: (item: QuickActionItem) => Promise<void>;
  setFilter: (filter: LauncherFilter) => void;
  setSearchQuery: (query: string) => void;
}

const VALID_ACCENTS = new Set<LauncherAccent>([
  'blue',
  'emerald',
  'violet',
  'amber',
  'rose',
  'cyan',
]);

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function hasControlOrSpace(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function normalizeWebUrl(raw: string): string | null {
  let candidate = raw.trim();
  if (!candidate || candidate.length > 2048 || hasControlOrSpace(candidate)) {
    return null;
  }
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname || parsed.hostname.startsWith('.') || parsed.hostname.includes('\\')) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

function inferSubtitle(kind: LauncherActionKind, target: string, explicit?: string): string {
  const trimmed = explicit?.trim() ?? '';
  if (trimmed) {
    return trimmed.slice(0, 32);
  }
  if (kind === 'url') {
    try {
      return new URL(target).hostname.replace(/^www\./i, '');
    } catch {
      return '网页快捷入口';
    }
  }
  if (kind === 'app') {
    const parts = target.split(/[\\/]+/).filter(Boolean);
    return parts[parts.length - 1] ?? '本地路径';
  }
  return '系统快捷指令';
}

function validateAndNormalizeDraft(draft: QuickActionDraft):
  | {
      ok: true;
      value: {
        name: string;
        kind: LauncherActionKind;
        target: string;
        subtitle: string;
        accent: LauncherAccent;
      };
    }
  | { ok: false; error: string } {
  const name = draft.name.trim();
  if (!name || name.length > 24) {
    return { ok: false, error: '指令名称需为 1~24 个字符' };
  }
  const accent: LauncherAccent = VALID_ACCENTS.has(draft.accent) ? draft.accent : 'violet';

  if (draft.kind === 'url') {
    const url = normalizeWebUrl(draft.target);
    if (!url) {
      return { ok: false, error: '请输入有效的 http:// 或 https:// 网址' };
    }
    return {
      ok: true,
      value: {
        name,
        kind: 'url',
        target: url,
        subtitle: inferSubtitle('url', url, draft.subtitle),
        accent,
      },
    };
  }

  if (draft.kind === 'app') {
    const target = draft.target.trim().replace(/^"(.*)"$/, '$1');
    if (!target || target.includes('\0') || target.length > 1024) {
      return { ok: false, error: '请输入有效的本地程序、文件或文件夹路径' };
    }
    return {
      ok: true,
      value: {
        name,
        kind: 'app',
        target,
        subtitle: inferSubtitle('app', target, draft.subtitle),
        accent,
      },
    };
  }

  const sysId = draft.target.trim();
  if (!SYSTEM_ACTION_ID_SET.has(sysId)) {
    return { ok: false, error: '请选择受支持的内置系统快捷指令' };
  }
  return {
    ok: true,
    value: {
      name,
      kind: 'system',
      target: sysId,
      subtitle: inferSubtitle('system', sysId, draft.subtitle),
      accent,
    },
  };
}

function sanitizeLauncherData(raw: unknown): LauncherStoreData | null {
  if (!isRecord(raw) || !Array.isArray(raw.items)) {
    return null;
  }
  const items: QuickActionItem[] = [];
  const seen = new Set<string>();
  for (const entry of raw.items) {
    if (
      !isRecord(entry) ||
      typeof entry.id !== 'string' ||
      typeof entry.name !== 'string' ||
      typeof entry.target !== 'string' ||
      !entry.id ||
      seen.has(entry.id)
    ) {
      continue;
    }
    const kind: LauncherActionKind =
      entry.kind === 'url' || entry.kind === 'app' || entry.kind === 'system' ? entry.kind : 'url';
    if (kind === 'system' && !SYSTEM_ACTION_ID_SET.has(entry.target)) {
      continue;
    }
    const accent: LauncherAccent =
      typeof entry.accent === 'string' && VALID_ACCENTS.has(entry.accent as LauncherAccent)
        ? (entry.accent as LauncherAccent)
        : 'violet';
    seen.add(entry.id);
    items.push({
      id: entry.id,
      name: entry.name.trim().slice(0, 24) || '快捷指令',
      kind,
      target: entry.target.trim(),
      subtitle:
        typeof entry.subtitle === 'string'
          ? entry.subtitle.trim().slice(0, 32)
          : inferSubtitle(kind, entry.target),
      accent,
      pinned: Boolean(entry.pinned),
      runCount:
        typeof entry.runCount === 'number' && Number.isFinite(entry.runCount) && entry.runCount >= 0
          ? Math.floor(entry.runCount)
          : 0,
      lastRunAt:
        typeof entry.lastRunAt === 'number' && Number.isFinite(entry.lastRunAt)
          ? entry.lastRunAt
          : 0,
      createdAt:
        typeof entry.createdAt === 'number' && Number.isFinite(entry.createdAt)
          ? entry.createdAt
          : 0,
    });
    if (items.length >= MAX_LAUNCHER_ITEMS) {
      break;
    }
  }
  return { version: 1, items };
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `act_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `act_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function createLauncherStore() {
  let initPromise: Promise<void> | null = null;
  let crossWindowSubscribed = false;
  let statsSaveTimer: number | undefined;
  let executedClearTimer: number | undefined;
  let feedbackSeq = 0;

  const makeFeedback = (message: string, tone: ToastTone = 'info'): LauncherFeedback => ({
    id: ++feedbackSeq,
    message,
    tone,
  });

  return create<LauncherStoreState>((set, get) => {
    const persistIfWritable = async (items: QuickActionItem[]) => {
      if (statsSaveTimer !== undefined) {
        window.clearTimeout(statsSaveTimer);
        statsSaveTimer = undefined;
      }
      if (get().readOnlyError) {
        return;
      }
      try {
        await storageBridge.saveModule<LauncherStoreData>(QUICK_LAUNCHER_MODULE_ID, {
          version: 1,
          items,
        });
      } catch {
        // Error toast is emitted centrally by storageBridge.onSaveError.
      }
    };

    const scheduleStatsPersist = () => {
      if (statsSaveTimer !== undefined) {
        window.clearTimeout(statsSaveTimer);
      }
      statsSaveTimer = window.setTimeout(() => {
        statsSaveTimer = undefined;
        void persistIfWritable(get().items);
      }, 600);
    };

    return {
      items: [],
      filter: 'all',
      searchQuery: '',
      lastExecutedId: null,
      readOnlyError: null,
      lastFeedback: null,
      hydrated: false,

      init: async (force = false) => {
        if (!crossWindowSubscribed) {
          crossWindowSubscribed = true;
          void storageBridge.onModuleUpdated(QUICK_LAUNCHER_MODULE_ID, () => {
            void get().init(true);
          });
        }
        if (!force && get().hydrated && !get().readOnlyError) {
          return;
        }
        if (initPromise) {
          await initPromise;
          return;
        }
        initPromise = (async () => {
          try {
            const loaded = await storageBridge.loadModule<LauncherStoreData>(
              QUICK_LAUNCHER_MODULE_ID,
              DEFAULT_LAUNCHER_DATA,
              sanitizeLauncherData,
            );
            if (loaded.status === 'error') {
              const errMsg = loaded.error?.message ?? '加载快捷指令配置失败';
              set({
                readOnlyError: errMsg,
                hydrated: true,
                lastFeedback: makeFeedback(`${errMsg}（已进入只读保护）`, 'error'),
              });
              return;
            }
            const resolvedItems =
              loaded.status === 'empty' ? createDefaultPresetItems() : loaded.data.items;
            set({
              items: resolvedItems,
              readOnlyError: null,
              hydrated: true,
              lastFeedback:
                loaded.status === 'corrupted'
                  ? makeFeedback('快捷指令配置异常，原文件已备份为 .bak', 'warning')
                  : get().lastFeedback,
            });
          } finally {
            initPromise = null;
          }
        })();
        await initPromise;
      },

      addAction: async (draft) => {
        const checked = validateAndNormalizeDraft(draft);
        if (!checked.ok) {
          set({ lastFeedback: makeFeedback(checked.error, 'warning') });
          return false;
        }
        const now = Date.now();
        const created: QuickActionItem = {
          id: generateId(),
          name: checked.value.name,
          kind: checked.value.kind,
          target: checked.value.target,
          subtitle: checked.value.subtitle,
          accent: checked.value.accent,
          pinned: false,
          runCount: 0,
          lastRunAt: 0,
          createdAt: now,
        };
        let nextSnapshot: QuickActionItem[] = [];
        set((state) => {
          nextSnapshot = [...state.items, created].slice(0, MAX_LAUNCHER_ITEMS);
          return {
            items: nextSnapshot,
            lastFeedback: makeFeedback(`已添加「${created.name}」`, 'success'),
          };
        });
        await persistIfWritable(nextSnapshot);
        return true;
      },

      updateAction: async (id, draft) => {
        const checked = validateAndNormalizeDraft(draft);
        if (!checked.ok) {
          set({ lastFeedback: makeFeedback(checked.error, 'warning') });
          return false;
        }
        let nextSnapshot: QuickActionItem[] = [];
        let changed = false;
        set((state) => {
          if (!state.items.some((it) => it.id === id)) {
            return state;
          }
          changed = true;
          nextSnapshot = state.items.map((it) =>
            it.id === id
              ? {
                  ...it,
                  name: checked.value.name,
                  kind: checked.value.kind,
                  target: checked.value.target,
                  subtitle: checked.value.subtitle,
                  accent: checked.value.accent,
                }
              : it,
          );
          return {
            items: nextSnapshot,
            lastFeedback: makeFeedback(`已更新「${checked.value.name}」`, 'success'),
          };
        });
        if (changed) {
          await persistIfWritable(nextSnapshot);
        }
        return true;
      },

      removeAction: async (id) => {
        let nextSnapshot: QuickActionItem[] = [];
        set((state) => {
          nextSnapshot = state.items.filter((it) => it.id !== id);
          return { items: nextSnapshot };
        });
        await persistIfWritable(nextSnapshot);
      },

      reorderActions: async (fromId, toId, placement = 'before') => {
        let nextSnapshot: QuickActionItem[] = [];
        let changed = false;
        set((state) => {
          const moved = moveItemById(state.items, fromId, toId, placement);
          if (!moved) return state;
          changed = true;
          nextSnapshot = moved;
          return { items: nextSnapshot };
        });
        if (changed) {
          await persistIfWritable(nextSnapshot);
        }
      },

      persistCurrentItems: async () => {
        await persistIfWritable(get().items);
      },

      togglePin: async (id) => {
        let nextSnapshot: QuickActionItem[] = [];
        let changed = false;
        set((state) => {
          const idx = state.items.findIndex((it) => it.id === id);
          if (idx < 0) {
            return state;
          }
          changed = true;
          const copy = state.items.map((it) => (it.id === id ? { ...it, pinned: !it.pinned } : it));
          const toggled = copy[idx];
          if (toggled?.pinned && idx > 0) {
            copy.splice(idx, 1);
            copy.unshift(toggled);
          }
          nextSnapshot = copy;
          return { items: nextSnapshot };
        });
        if (changed) {
          await persistIfWritable(nextSnapshot);
        }
      },

      restorePresets: async () => {
        let nextSnapshot: QuickActionItem[] = [];
        let addedCount = 0;
        set((state) => {
          const existingSystemTargets = new Set(
            state.items.filter((it) => it.kind === 'system').map((it) => it.target),
          );
          const missing = createDefaultPresetItems().filter(
            (preset) => !existingSystemTargets.has(preset.target),
          );
          addedCount = missing.length;
          if (addedCount === 0) {
            return { lastFeedback: makeFeedback('内置系统指令均已在列表中', 'info') };
          }
          nextSnapshot = [...state.items, ...missing].slice(0, MAX_LAUNCHER_ITEMS);
          return {
            items: nextSnapshot,
            lastFeedback: makeFeedback(`已恢复 ${addedCount} 个内置快捷指令`, 'success'),
          };
        });
        if (addedCount > 0) {
          await persistIfWritable(nextSnapshot);
        }
      },

      executeAction: async (item) => {
        try {
          if (item.kind === 'url') {
            const safeUrl = normalizeWebUrl(item.target);
            if (!safeUrl) {
              set({ lastFeedback: makeFeedback('链接地址无效，请编辑后重试', 'warning') });
              return;
            }
            await systemBridge.openExternalUrl(safeUrl);
          } else if (item.kind === 'app') {
            await fsBridge.openPath(item.target);
          } else {
            if (!SYSTEM_ACTION_ID_SET.has(item.target)) {
              set({ lastFeedback: makeFeedback('不受支持的系统快捷指令', 'warning') });
              return;
            }
            await systemBridge.runQuickAction(item.target as SystemQuickActionId);
          }

          const now = Date.now();
          set((state) => ({
            items: state.items.map((it) =>
              it.id === item.id ? { ...it, runCount: it.runCount + 1, lastRunAt: now } : it,
            ),
            lastExecutedId: item.id,
            lastFeedback: makeFeedback(`已启动「${item.name}」`, 'success'),
          }));
          if (executedClearTimer !== undefined) {
            window.clearTimeout(executedClearTimer);
          }
          executedClearTimer = window.setTimeout(() => {
            executedClearTimer = undefined;
            set((state) => (state.lastExecutedId === item.id ? { lastExecutedId: null } : state));
          }, 1100);
          scheduleStatsPersist();
        } catch (err) {
          set({
            lastFeedback: makeFeedback(
              toBridgeError(err, `无法执行「${item.name}」`).message,
              'error',
            ),
          });
        }
      },

      setFilter: (filter) => {
        set({ filter });
      },

      setSearchQuery: (query) => {
        set({ searchQuery: query });
      },
    };
  });
}

export const useLauncherStore = createLauncherStore();
