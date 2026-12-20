import { create } from 'zustand';

import { toBridgeError } from '@/bridge/runtime';
import { storageBridge } from '@/bridge/storageBridge';
import { systemBridge } from '@/bridge/systemBridge';
import type { ToastTone } from '@/types/module';
import { type DropPlacement, moveItemById } from '@/utils/usePointerGridSort';
import {
  DEFAULT_NOTES_DATA,
  MAX_NOTE_ITEMS,
  MAX_NOTE_LENGTH,
  QUICK_NOTES_MODULE_ID,
} from '../constants';
import type {
  NoteItem,
  NoteKind,
  NotePriority,
  NotesFilter,
  NotesStoreData,
  NoteSubtask,
} from '../types';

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
  addItem: (kind: NoteKind, rawContent: string, priority?: NotePriority) => Promise<string | null>;
  toggleDone: (id: string) => Promise<void>;
  togglePin: (id: string) => Promise<void>;
  toggleKind: (id: string) => Promise<void>;
  cyclePriority: (id: string) => Promise<void>;
  updateContent: (id: string, rawContent: string) => Promise<boolean>;
  updateDetail: (id: string, rawDetail: string) => Promise<void>;
  addSubtask: (itemId: string, rawText: string) => Promise<boolean>;
  toggleSubtask: (itemId: string, subtaskId: string) => Promise<void>;
  removeSubtask: (itemId: string, subtaskId: string) => Promise<void>;
  copyContent: (item: NoteItem) => Promise<boolean>;
  removeItem: (id: string) => Promise<void>;
  reorderItems: (fromId: string, toId: string, placement?: DropPlacement) => Promise<void>;
  persistCurrentItems: () => Promise<void>;
  clearCompleted: () => Promise<void>;
  setFilter: (filter: NotesFilter) => void;
  setSearchQuery: (query: string) => void;
}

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

function sanitizeSubtasks(raw: unknown): NoteSubtask[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const out: NoteSubtask[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (
      !isRecord(entry) ||
      typeof entry.id !== 'string' ||
      typeof entry.text !== 'string' ||
      !entry.id ||
      seen.has(entry.id)
    ) {
      continue;
    }
    const text = entry.text.trim();
    if (!text) continue;
    seen.add(entry.id);
    out.push({
      id: entry.id,
      text: text.slice(0, 240),
      done: Boolean(entry.done),
    });
    if (out.length >= 30) break;
  }
  return out.length > 0 ? out : undefined;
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
    const detail =
      typeof entry.detail === 'string' && entry.detail.trim().length > 0
        ? entry.detail.slice(0, MAX_NOTE_LENGTH)
        : undefined;
    const subtasks = sanitizeSubtasks(entry.subtasks);
    items.push({
      id: entry.id,
      kind,
      content: content.slice(0, MAX_NOTE_LENGTH),
      ...(detail !== undefined ? { detail } : {}),
      ...(subtasks !== undefined ? { subtasks } : {}),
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
              items: loaded.data.items,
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
          return null;
        }
        if (trimmed.length > MAX_NOTE_LENGTH) {
          set({
            lastFeedback: makeFeedback(`单条内容不能超过 ${MAX_NOTE_LENGTH} 字`, 'warning'),
          });
          return null;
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
          const firstUnpinned = state.items.findIndex((it) => !it.pinned);
          const copy = [...state.items];
          if (firstUnpinned < 0) {
            copy.push(created);
          } else {
            copy.splice(firstUnpinned, 0, created);
          }
          const combined = copy.slice(0, MAX_NOTE_ITEMS);
          nextSnapshot = combined;
          return {
            items: combined,
            lastFeedback: makeFeedback(kind === 'todo' ? '已添加待办' : '已记录便签', 'success'),
          };
        });
        await persistIfWritable(nextSnapshot);
        return created.id;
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
          nextSnapshot = state.items.map((it) =>
            it.id === id ? { ...it, done: !it.done, updatedAt: now } : it,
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
          const idx = state.items.findIndex((it) => it.id === id);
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

      toggleKind: async (id) => {
        let nextSnapshot: NoteItem[] = [];
        let changed = false;
        const now = Date.now();
        set((state) => {
          if (!state.items.some((it) => it.id === id)) {
            return state;
          }
          changed = true;
          nextSnapshot = state.items.map((it) => {
            if (it.id !== id) return it;
            const nextKind: NoteKind = it.kind === 'todo' ? 'note' : 'todo';
            return {
              ...it,
              kind: nextKind,
              done: nextKind === 'note' ? false : it.done,
              updatedAt: now,
            };
          });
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
          nextSnapshot = state.items.map((it) =>
            it.id === id ? { ...it, priority: NEXT_PRIORITY[it.priority] } : it,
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
          nextSnapshot = state.items.map((it) =>
            it.id === id ? { ...it, content: trimmed, updatedAt: now } : it,
          );
          return { items: nextSnapshot, lastFeedback: makeFeedback('已保存修改', 'success') };
        });
        if (changed) {
          await persistIfWritable(nextSnapshot);
        }
        return true;
      },

      updateDetail: async (id, rawDetail) => {
        const normalized = rawDetail.slice(0, MAX_NOTE_LENGTH);
        const trimmed = normalized.trim();
        let nextSnapshot: NoteItem[] = [];
        let changed = false;
        const now = Date.now();
        set((state) => {
          const existing = state.items.find((it) => it.id === id);
          if (!existing || (existing.detail ?? '') === normalized) {
            return state;
          }
          changed = true;
          nextSnapshot = state.items.map((it) => {
            if (it.id !== id) return it;
            if (!trimmed) {
              const rest = { ...it };
              delete rest.detail;
              return { ...rest, updatedAt: now };
            }
            return { ...it, detail: normalized, updatedAt: now };
          });
          return { items: nextSnapshot };
        });
        if (changed) {
          await persistIfWritable(nextSnapshot);
        }
      },

      addSubtask: async (itemId, rawText) => {
        const text = rawText.trim().slice(0, 240);
        if (!text) return false;
        let nextSnapshot: NoteItem[] = [];
        let changed = false;
        const now = Date.now();
        const subId = `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        set((state) => {
          const existing = state.items.find((it) => it.id === itemId);
          if (!existing || (existing.subtasks?.length ?? 0) >= 30) {
            return state;
          }
          changed = true;
          nextSnapshot = state.items.map((it) =>
            it.id === itemId
              ? {
                  ...it,
                  subtasks: [...(it.subtasks ?? []), { id: subId, text, done: false }],
                  updatedAt: now,
                }
              : it,
          );
          return { items: nextSnapshot };
        });
        if (changed) {
          await persistIfWritable(nextSnapshot);
        }
        return changed;
      },

      toggleSubtask: async (itemId, subtaskId) => {
        let nextSnapshot: NoteItem[] = [];
        let changed = false;
        const now = Date.now();
        set((state) => {
          const existing = state.items.find((it) => it.id === itemId);
          if (!existing?.subtasks?.some((s) => s.id === subtaskId)) {
            return state;
          }
          changed = true;
          nextSnapshot = state.items.map((it) =>
            it.id === itemId
              ? {
                  ...it,
                  subtasks: it.subtasks?.map((s) =>
                    s.id === subtaskId ? { ...s, done: !s.done } : s,
                  ),
                  updatedAt: now,
                }
              : it,
          );
          return { items: nextSnapshot };
        });
        if (changed) {
          await persistIfWritable(nextSnapshot);
        }
      },

      removeSubtask: async (itemId, subtaskId) => {
        let nextSnapshot: NoteItem[] = [];
        let changed = false;
        const now = Date.now();
        set((state) => {
          const existing = state.items.find((it) => it.id === itemId);
          if (!existing?.subtasks?.some((s) => s.id === subtaskId)) {
            return state;
          }
          changed = true;
          nextSnapshot = state.items.map((it) => {
            if (it.id !== itemId) return it;
            const remaining = (it.subtasks ?? []).filter((s) => s.id !== subtaskId);
            if (remaining.length === 0) {
              const rest = { ...it };
              delete rest.subtasks;
              return { ...rest, updatedAt: now };
            }
            return { ...it, subtasks: remaining, updatedAt: now };
          });
          return { items: nextSnapshot };
        });
        if (changed) {
          await persistIfWritable(nextSnapshot);
        }
      },

      copyContent: async (item) => {
        try {
          const parts = [item.content];
          if (item.detail?.trim()) {
            parts.push(item.detail.trim());
          }
          if (item.subtasks && item.subtasks.length > 0) {
            parts.push(item.subtasks.map((s) => `${s.done ? '[x]' : '[ ]'} ${s.text}`).join('\n'));
          }
          await systemBridge.writeClipboardText(parts.join('\n\n'));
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

      reorderItems: async (fromId, toId, placement = 'before') => {
        let nextSnapshot: NoteItem[] = [];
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
