import { create } from 'zustand';

import { toBridgeError } from '@/bridge/runtime';
import { storageBridge } from '@/bridge/storageBridge';
import { systemBridge } from '@/bridge/systemBridge';
import type { ToastTone } from '@/types/module';
import {
  DEFAULT_NOTES_DATA,
  MAX_NOTE_ITEMS,
  MAX_NOTE_LENGTH,
  QUICK_NOTES_MODULE_ID,
} from '../constants';
import type { NoteItem, NoteKind, NotePriority, NotesFilter, NotesStoreData } from '../types';

export interface NotesFeedback {
  id: number;
  message: string;
  tone: ToastTone;
}

interface NotesStoreState {
  items: NoteItem[];
  filter: NotesFilter;
  searchQuery: string;
  readOnlyError: string | null;
  lastFeedback: NotesFeedback | null;
  hydrated: boolean;

  init: (force?: boolean) => Promise<void>;
  addItem: (kind: NoteKind, rawContent: string, priority?: NotePriority) => Promise<boolean>;
  toggleDone: (id: string) => Promise<void>;
  togglePin: (id: string) => Promise<void>;
  cyclePriority: (id: string) => Promise<void>;
  updateContent: (id: string, rawContent: string) => Promise<boolean>;
  copyContent: (item: NoteItem) => Promise<boolean>;
  removeItem: (id: string) => Promise<void>;
  clearCompleted: () => Promise<void>;
  setFilter: (filter: NotesFilter) => void;
  setSearchQuery: (query: string) => void;
}

const PRIORITY_WEIGHT: Record<NotePriority, number> = {
  urgent: 2,
  high: 1,
  normal: 0,
};

const NEXT_PRIORITY: Record<NotePriority, NotePriority> = {
  normal: 'high',
  high: 'urgent',
  urgent: 'normal',
};

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function sanitizePriority(val: unknown): NotePriority {
  if (val === 'urgent' || val === 'high' || val === 'normal') {
    return val;
  }
  return 'normal';
}

function sanitizeNotesData(raw: unknown): NotesStoreData | null {
  if (!isRecord(raw) || !Array.isArray(raw.items)) {
    return null;
  }
  const items: NoteItem[] = [];
  const seen = new Set<string>();
  for (const entry of raw.items) {
    if (
      !isRecord(entry) ||
      typeof entry.id !== 'string' ||
      typeof entry.content !== 'string' ||
      !entry.id ||
      seen.has(entry.id)
    ) {
      continue;
    }
    const content = entry.content.trim();
    if (!content) {
      continue;
    }
    seen.add(entry.id);
    const kind: NoteKind = entry.kind === 'note' ? 'note' : 'todo';
    const createdAt =
      typeof entry.createdAt === 'number' && Number.isFinite(entry.createdAt) ? entry.createdAt : 0;
    const updatedAt =
      typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt)
        ? entry.updatedAt
        : createdAt;
    items.push({
      id: entry.id,
      kind,
      content: content.slice(0, MAX_NOTE_LENGTH),
      done: kind === 'todo' ? Boolean(entry.done) : false,
      pinned: Boolean(entry.pinned),
      priority: sanitizePriority(entry.priority),
      createdAt,
      updatedAt,
    });
    if (items.length >= MAX_NOTE_ITEMS) {
      break;
    }
  }
  return { version: 1, items };
}

function sortItems(items: NoteItem[]): NoteItem[] {
  return [...items].sort((a, b) => {
    // 1. 置顶优先（未完成置顶 > 已完成置顶）
    if (a.pinned !== b.pinned) {
      return a.pinned ? -1 : 1;
    }
    // 2. 未完成优先于已完成
    if (a.done !== b.done) {
      return a.done ? 1 : -1;
    }
    // 3. 未完成项按优先级排序（紧急 > 重要 > 普通）
    if (!a.done && a.priority !== b.priority) {
      return PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
    }
    // 4. 最近更新时间倒序
    return b.updatedAt - a.updatedAt;
  });
}

function generateId(kind: NoteKind): string {
  const prefix = kind === 'todo' ? 'todo' : 'note';
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function buildPersistPayload(items: NoteItem[]): NotesStoreData {
  return {
    version: 1,
    items,
  };
}

function createNotesStore() {
  let initPromise: Promise<void> | null = null;
  let crossWindowSubscribed = false;
  let feedbackSeq = 0;

  const makeFeedback = (message: string, tone: ToastTone = 'info'): NotesFeedback => ({
    id: ++feedbackSeq,
    message,
    tone,
  });

  return create<NotesStoreState>((set, get) => {
    const persistIfWritable = async (items: NoteItem[]) => {
      if (get().readOnlyError) {
        return;
      }
      try {
        await storageBridge.saveModule(QUICK_NOTES_MODULE_ID, buildPersistPayload(items));
      } catch {
        // Error toast is emitted centrally by storageBridge.onSaveError.
      }
    };

    return {
      items: [],
      filter: 'all',
      searchQuery: '',
      readOnlyError: null,
      lastFeedback: null,
      hydrated: false,

      init: async (force = false) => {
        if (!crossWindowSubscribed) {
          crossWindowSubscribed = true;
          void storageBridge.onModuleUpdated(QUICK_NOTES_MODULE_ID, () => {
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
            const loaded = await storageBridge.loadModule<NotesStoreData>(
              QUICK_NOTES_MODULE_ID,
              DEFAULT_NOTES_DATA,
              sanitizeNotesData,
            );
            if (loaded.status === 'error') {
              const errMsg = loaded.error?.message ?? '加载待办便签数据失败';
              set({
                readOnlyError: errMsg,
                hydrated: true,
                lastFeedback: makeFeedback(`${errMsg}（已进入只读保护）`, 'error'),
              });
              return;
            }
            set({
              items: sortItems(loaded.data.items),
              readOnlyError: null,
              hydrated: true,
              lastFeedback:
                loaded.status === 'corrupted'
                  ? makeFeedback('待办便签文件异常，原文件已备份为 .bak', 'warning')
                  : get().lastFeedback,
            });
          } finally {
            initPromise = null;
          }
        })();
        await initPromise;
      },

      addItem: async (kind, rawContent, priority = 'normal') => {
        const trimmed = rawContent.trim();
        if (!trimmed) {
          return false;
        }
        if (trimmed.length > MAX_NOTE_LENGTH) {
          set({
            lastFeedback: makeFeedback(`单条内容不能超过 ${MAX_NOTE_LENGTH} 字`, 'warning'),
          });
          return false;
        }
        const now = Date.now();
        const created: NoteItem = {
          id: generateId(kind),
          kind,
          content: trimmed,
          done: false,
          pinned: false,
          priority,
          createdAt: now,
          updatedAt: now,
        };

        let nextSnapshot: NoteItem[] = [];
        set((state) => {
          const combined = sortItems([created, ...state.items]).slice(0, MAX_NOTE_ITEMS);
          nextSnapshot = combined;
          return {
            items: combined,
            lastFeedback: makeFeedback(kind === 'todo' ? '已添加待办' : '已记录便签', 'success'),
          };
        });
        await persistIfWritable(nextSnapshot);
        return true;
      },

      toggleDone: async (id) => {
        let nextSnapshot: NoteItem[] = [];
        let changed = false;
        const now = Date.now();
        set((state) => {
          const target = state.items.find((it) => it.id === id);
          if (!target || target.kind !== 'todo') {
            return state;
          }
          changed = true;
          nextSnapshot = sortItems(
            state.items.map((it) =>
              it.id === id ? { ...it, done: !it.done, updatedAt: now } : it,
            ),
          );
          return { items: nextSnapshot };
        });
        if (changed) {
          await persistIfWritable(nextSnapshot);
        }
      },

      togglePin: async (id) => {
        let nextSnapshot: NoteItem[] = [];
        let changed = false;
        set((state) => {
          if (!state.items.some((it) => it.id === id)) {
            return state;
          }
          changed = true;
          nextSnapshot = sortItems(
            state.items.map((it) => (it.id === id ? { ...it, pinned: !it.pinned } : it)),
          );
          return { items: nextSnapshot };
        });
        if (changed) {
          await persistIfWritable(nextSnapshot);
        }
      },

      cyclePriority: async (id) => {
        let nextSnapshot: NoteItem[] = [];
        let changed = false;
        set((state) => {
          if (!state.items.some((it) => it.id === id)) {
            return state;
          }
          changed = true;
          nextSnapshot = sortItems(
            state.items.map((it) =>
              it.id === id ? { ...it, priority: NEXT_PRIORITY[it.priority] } : it,
            ),
          );
          return { items: nextSnapshot };
        });
        if (changed) {
          await persistIfWritable(nextSnapshot);
        }
      },

      updateContent: async (id, rawContent) => {
        const trimmed = rawContent.trim();
        if (!trimmed) {
          return false;
        }
        if (trimmed.length > MAX_NOTE_LENGTH) {
          set({
            lastFeedback: makeFeedback(`单条内容不能超过 ${MAX_NOTE_LENGTH} 字`, 'warning'),
          });
          return false;
        }
        let nextSnapshot: NoteItem[] = [];
        let changed = false;
        const now = Date.now();
        set((state) => {
          const existing = state.items.find((it) => it.id === id);
          if (!existing || existing.content === trimmed) {
            return state;
          }
          changed = true;
          nextSnapshot = sortItems(
            state.items.map((it) =>
              it.id === id ? { ...it, content: trimmed, updatedAt: now } : it,
            ),
          );
          return { items: nextSnapshot, lastFeedback: makeFeedback('已保存修改', 'success') };
        });
        if (changed) {
          await persistIfWritable(nextSnapshot);
        }
        return true;
      },

      copyContent: async (item) => {
        try {
          await systemBridge.writeClipboardText(item.content);
          set({ lastFeedback: makeFeedback('已复制到系统剪贴板', 'success') });
          return true;
        } catch (err) {
          set({
            lastFeedback: makeFeedback(toBridgeError(err, '复制内容失败，请重试').message, 'error'),
          });
          return false;
        }
      },

      removeItem: async (id) => {
        let nextSnapshot: NoteItem[] = [];
        set((state) => {
          nextSnapshot = state.items.filter((it) => it.id !== id);
          return { items: nextSnapshot };
        });
        await persistIfWritable(nextSnapshot);
      },

      clearCompleted: async () => {
        let nextSnapshot: NoteItem[] = [];
        let removedCount = 0;
        set((state) => {
          const remaining = state.items.filter((it) => !(it.kind === 'todo' && it.done));
          removedCount = state.items.length - remaining.length;
          nextSnapshot = remaining;
          if (removedCount === 0) {
            return state;
          }
          return {
            items: remaining,
            lastFeedback: makeFeedback(`已清理 ${removedCount} 条已完成待办`, 'info'),
          };
        });
        if (removedCount > 0) {
          await persistIfWritable(nextSnapshot);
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

export const useNotesStore = createNotesStore();
