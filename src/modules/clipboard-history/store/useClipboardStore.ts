import { create } from 'zustand';

import { clipboardBridge, type ClipboardCapturedEvent } from '@/bridge/clipboardBridge';
import { toBridgeError } from '@/bridge/runtime';
import { storageBridge } from '@/bridge/storageBridge';
import { systemBridge } from '@/bridge/systemBridge';
import type { ToastTone } from '@/types/module';
import { CLIPBOARD_MODULE_ID, DEFAULT_CLIPBOARD_DATA, MAX_UNPINNED_ENTRIES } from '../constants';
import type {
  ClipboardEntry,
  ClipboardFilter,
  ClipboardPreviewsStatus,
  ClipboardStoreData,
  FeedbackBadge,
} from '../types';
import { isWebUrl, parseSafeWebUrl } from '../utils/textMeta';

export interface ClipboardFeedback {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ClipboardStoreState {
  entries: ClipboardEntry[];
  imagePreviews: Record<string, string>;
  previewsStatus: ClipboardPreviewsStatus;
  searchQuery: string;
  filter: ClipboardFilter;
  feedback: FeedbackBadge | null;
  readOnlyError: string | null;
  lastFeedback: ClipboardFeedback | null;
  hydrated: boolean;

  init: (force?: boolean) => Promise<void>;
  loadMissingPreviews: () => Promise<void>;
  subscribeBackground: () => Promise<() => void>;
  recordText: (rawText: string, capturedAt?: number) => Promise<void>;
  recordCaptured: (event: ClipboardCapturedEvent) => Promise<void>;
  pasteEntry: (entry: ClipboardEntry) => Promise<void>;
  copyEntry: (entry: ClipboardEntry) => Promise<void>;
  openLink: (entry: ClipboardEntry) => Promise<void>;
  togglePin: (entryId: string) => Promise<void>;
  removeEntry: (entryId: string) => Promise<void>;
  clearUnpinned: () => Promise<void>;
  setSearchQuery: (query: string) => void;
  setFilter: (filter: ClipboardFilter) => void;
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function sanitizeClipboardData(raw: unknown): ClipboardStoreData | null {
  if (!isRecord(raw) || !Array.isArray(raw.entries)) {
    return null;
  }
  const entries: ClipboardEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw.entries) {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.text !== 'string') {
      continue;
    }
    if (!item.id || seen.has(item.id)) {
      continue;
    }
    seen.add(item.id);
    const kind = item.kind === 'image' ? 'image' : 'text';
    const imagePath =
      typeof item.imagePath === 'string' && item.imagePath ? item.imagePath : undefined;
    entries.push({
      id: item.id,
      kind,
      text: item.text,
      imagePath: kind === 'image' ? imagePath : undefined,
      imageWidth:
        kind === 'image' && typeof item.imageWidth === 'number' && Number.isFinite(item.imageWidth)
          ? item.imageWidth
          : undefined,
      imageHeight:
        kind === 'image' &&
        typeof item.imageHeight === 'number' &&
        Number.isFinite(item.imageHeight)
          ? item.imageHeight
          : undefined,
      imageHash:
        kind === 'image' && typeof item.imageHash === 'string' ? item.imageHash : undefined,
      pinned: Boolean(item.pinned),
      isUrl: kind === 'text' ? isWebUrl(item.text) : false,
      capturedAt:
        typeof item.capturedAt === 'number' && Number.isFinite(item.capturedAt)
          ? item.capturedAt
          : 0,
    });
  }
  return { version: 1, entries };
}

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function pruneEntries(entries: ClipboardEntry[]): {
  kept: ClipboardEntry[];
  evicted: ClipboardEntry[];
} {
  const pinned = entries.filter((e) => e.pinned);
  const unpinned = entries.filter((e) => !e.pinned);
  const keptUnpinned = unpinned.slice(0, MAX_UNPINNED_ENTRIES);
  const evicted = unpinned.slice(MAX_UNPINNED_ENTRIES);
  return { kept: [...pinned, ...keptUnpinned], evicted };
}

function sortEntries(entries: ClipboardEntry[]): ClipboardEntry[] {
  return [...entries].sort((a, b) => {
    if (a.pinned !== b.pinned) {
      return a.pinned ? -1 : 1;
    }
    return b.capturedAt - a.capturedAt;
  });
}

function buildPersistPayload(entries: ClipboardEntry[]): ClipboardStoreData {
  return {
    version: 1,
    entries,
  };
}

function prunePreviewMap(
  previews: Record<string, string>,
  remaining: ClipboardEntry[],
  extraPath?: string,
  extraDataUrl?: string,
): Record<string, string> {
  const activePaths = new Set(
    remaining.map((e) => e.imagePath).filter((p): p is string => Boolean(p)),
  );
  const existingEntries = Object.entries(previews);
  let removedAny = false;
  for (const [path] of existingEntries) {
    if (!activePaths.has(path)) {
      removedAny = true;
      break;
    }
  }
  const hasExtra = Boolean(
    extraPath && extraDataUrl && activePaths.has(extraPath) && previews[extraPath] !== extraDataUrl,
  );
  if (!removedAny && !hasExtra) {
    return previews;
  }

  const next: Record<string, string> = {};
  for (const [path, url] of existingEntries) {
    if (activePaths.has(path)) {
      next[path] = url;
    }
  }
  if (extraPath && extraDataUrl && activePaths.has(extraPath)) {
    next[extraPath] = extraDataUrl;
  }
  return next;
}

function cleanupOrphanedImages(removed: ClipboardEntry[], remaining: ClipboardEntry[]) {
  const stillReferenced = new Set(
    remaining.map((e) => e.imagePath).filter((p): p is string => Boolean(p)),
  );
  for (const entry of removed) {
    if (entry.imagePath && !stillReferenced.has(entry.imagePath)) {
      void clipboardBridge.deleteImage(entry.imagePath).catch((err) => {
        console.warn('[useClipboardStore] deleteImage failed:', err);
      });
    }
  }
}

function createClipboardStore() {
  let feedbackResetTimer: number | undefined;
  let clipboardInitPromise: Promise<void> | null = null;
  let crossWindowSubscribed = false;
  let previewLoadPromise: Promise<void> | null = null;
  let feedbackSeq = 0;

  const makeFeedback = (message: string, tone: ToastTone = 'info'): ClipboardFeedback => ({
    id: ++feedbackSeq,
    message,
    tone,
  });

  const clearFeedbackTimer = () => {
    if (feedbackResetTimer !== undefined) {
      window.clearTimeout(feedbackResetTimer);
      feedbackResetTimer = undefined;
    }
  };

  return create<ClipboardStoreState>((set, get) => {
    const persistIfWritable = async (entries: ClipboardEntry[]) => {
      if (get().readOnlyError) {
        return;
      }
      try {
        await storageBridge.saveModule(CLIPBOARD_MODULE_ID, buildPersistPayload(entries));
      } catch {
        // Error toast is emitted centrally by storageBridge.onSaveError.
      }
    };

    return {
      entries: [],
      imagePreviews: {},
      previewsStatus: 'loading',
      searchQuery: '',
      filter: 'all',
      feedback: null,
      readOnlyError: null,
      lastFeedback: null,
      hydrated: false,

      init: async (force = false) => {
        if (!crossWindowSubscribed) {
          crossWindowSubscribed = true;
          void storageBridge.onModuleUpdated(CLIPBOARD_MODULE_ID, () => {
            void get().init(true);
          });
        }
        if (!force && get().hydrated && !get().readOnlyError) {
          return;
        }
        if (clipboardInitPromise) {
          await clipboardInitPromise;
          return;
        }
        clipboardInitPromise = (async () => {
          try {
            const loaded = await storageBridge.loadModule<ClipboardStoreData>(
              CLIPBOARD_MODULE_ID,
              DEFAULT_CLIPBOARD_DATA,
              sanitizeClipboardData,
            );

            if (loaded.status === 'error') {
              const errMsg = loaded.error?.message ?? '加载剪贴板历史失败';
              set({
                readOnlyError: errMsg,
                previewsStatus: 'error',
                hydrated: true,
                lastFeedback: makeFeedback(`${errMsg}（已进入只读保护）`, 'error'),
              });
              return;
            }

            const { kept, evicted } = pruneEntries(loaded.data.entries);
            const normalized = sortEntries(kept);
            cleanupOrphanedImages(evicted, normalized);

            const hasImages = normalized.some((entry) => Boolean(entry.imagePath));
            set({
              entries: normalized,
              previewsStatus: hasImages ? 'loading' : 'loaded',
              readOnlyError: null,
              hydrated: true,
              lastFeedback:
                loaded.status === 'corrupted'
                  ? makeFeedback('剪贴板历史文件异常，原文件与截图缓存已保留备份', 'warning')
                  : get().lastFeedback,
            });

            if (!force) {
              try {
                const current = await clipboardBridge.readText();
                const trimmed = current?.trim();
                if (current && trimmed) {
                  const alreadyExists = get().entries.some(
                    (e) => (e.kind ?? 'text') === 'text' && e.text === current,
                  );
                  if (!alreadyExists) {
                    await get().recordText(current);
                  }
                }
              } catch (err) {
                console.warn('[useClipboardStore] startup readText failed:', err);
              }
            }
          } finally {
            clipboardInitPromise = null;
          }
        })();
        await clipboardInitPromise;
      },

      loadMissingPreviews: async () => {
        if (previewLoadPromise) {
          await previewLoadPromise;
          return;
        }
        const { entries, imagePreviews } = get();
        const missingPaths = Array.from(
          new Set(
            entries
              .map((entry) => entry.imagePath)
              .filter(
                (p): p is string =>
                  typeof p === 'string' && p.length > 0 && !Object.hasOwn(imagePreviews, p),
              ),
          ),
        );
        if (missingPaths.length === 0) {
          if (get().previewsStatus !== 'loaded') {
            set({ previewsStatus: 'loaded' });
          }
          return;
        }

        previewLoadPromise = (async () => {
          try {
            const previews = await clipboardBridge.getImagePreviews(missingPaths);
            set((state) => ({
              imagePreviews: prunePreviewMap(
                { ...state.imagePreviews, ...previews },
                state.entries,
              ),
              previewsStatus: 'loaded',
            }));
          } catch (err) {
            console.warn('[useClipboardStore] loadMissingPreviews failed:', err);
            set({ previewsStatus: 'error' });
          } finally {
            previewLoadPromise = null;
          }
        })();
        await previewLoadPromise;
      },

      subscribeBackground: async () => {
        let disposed = false;
        let readyForLiveEvents = false;
        const buffered: ClipboardCapturedEvent[] = [];

        // Subscribe BEFORE init() and keep buffering until init() + buffered replay complete
        // so live captures never overtake buffered captures.
        const unlisten = await clipboardBridge.onCaptured((event) => {
          if (disposed) {
            return;
          }
          if (!readyForLiveEvents) {
            buffered.push(event);
            return;
          }
          void get()
            .recordCaptured(event)
            .catch((err) => console.warn('[useClipboardStore] recordCaptured failed:', err));
        });

        if (disposed) {
          unlisten();
          return () => undefined;
        }

        await get().init();
        if (disposed) {
          unlisten();
          return () => undefined;
        }

        while (buffered.length > 0 && !disposed) {
          const nextEvent = buffered.shift();
          if (nextEvent) {
            await get().recordCaptured(nextEvent);
          }
        }
        readyForLiveEvents = true;

        return () => {
          disposed = true;
          clearFeedbackTimer();
          unlisten();
        };
      },

      recordCaptured: async (event) => {
        if (event.kind === 'text') {
          await get().recordText(event.text, event.capturedAt);
          return;
        }

        let nextEntriesSnapshot: ClipboardEntry[] = [];
        let evicted: ClipboardEntry[] = [];

        set((state) => {
          const currentEntries = state.entries;
          const existing = currentEntries.find(
            (entry) =>
              entry.kind === 'image' &&
              ((event.imageHash && entry.imageHash === event.imageHash) ||
                entry.imagePath === event.imagePath),
          );

          let nextEntries: ClipboardEntry[];
          if (existing) {
            const updated: ClipboardEntry = {
              ...existing,
              imagePath: event.imagePath,
              imageWidth: event.width,
              imageHeight: event.height,
              imageHash: event.imageHash,
              capturedAt: event.capturedAt,
            };
            nextEntries = sortEntries([
              updated,
              ...currentEntries.filter((entry) => entry.id !== existing.id),
            ]);
          } else {
            const created: ClipboardEntry = {
              id: generateId('img'),
              kind: 'image',
              text: `图片 ${event.width}×${event.height}`,
              imagePath: event.imagePath,
              imageWidth: event.width,
              imageHeight: event.height,
              imageHash: event.imageHash,
              pinned: false,
              isUrl: false,
              capturedAt: event.capturedAt,
            };
            const pruned = pruneEntries([created, ...currentEntries]);
            nextEntries = sortEntries(pruned.kept);
            evicted = pruned.evicted;
          }
          nextEntriesSnapshot = nextEntries;
          return {
            entries: nextEntries,
            imagePreviews: prunePreviewMap(
              state.imagePreviews,
              nextEntries,
              event.imagePath,
              event.previewDataUrl,
            ),
          };
        });

        cleanupOrphanedImages(evicted, nextEntriesSnapshot);
        await persistIfWritable(nextEntriesSnapshot);
      },

      recordText: async (rawText, capturedAt = Date.now()) => {
        const trimmed = rawText.trim();
        if (!trimmed) {
          return;
        }

        let nextEntriesSnapshot: ClipboardEntry[] = [];
        let evicted: ClipboardEntry[] = [];

        set((state) => {
          const currentEntries = state.entries;
          const existing = currentEntries.find(
            (entry) => (entry.kind ?? 'text') === 'text' && entry.text === rawText,
          );

          let nextEntries: ClipboardEntry[];
          if (existing) {
            const updated: ClipboardEntry = {
              ...existing,
              isUrl: isWebUrl(trimmed),
              capturedAt,
            };
            nextEntries = sortEntries([
              updated,
              ...currentEntries.filter((entry) => entry.id !== existing.id),
            ]);
          } else {
            const created: ClipboardEntry = {
              id: generateId('clip'),
              kind: 'text',
              text: rawText,
              pinned: false,
              isUrl: isWebUrl(trimmed),
              capturedAt,
            };
            const pruned = pruneEntries([created, ...currentEntries]);
            nextEntries = sortEntries(pruned.kept);
            evicted = pruned.evicted;
          }

          nextEntriesSnapshot = nextEntries;
          return {
            entries: nextEntries,
            imagePreviews: prunePreviewMap(state.imagePreviews, nextEntries),
          };
        });

        cleanupOrphanedImages(evicted, nextEntriesSnapshot);
        await persistIfWritable(nextEntriesSnapshot);
      },

      pasteEntry: async (entry) => {
        if (entry.kind === 'image' && !entry.imagePath) {
          set({ lastFeedback: makeFeedback('图片缓存路径缺失，无法粘贴', 'warning') });
          return;
        }
        try {
          const isImage = entry.kind === 'image';
          const pasted = isImage
            ? await clipboardBridge.pasteImage(entry.imagePath as string)
            : await clipboardBridge.pasteText(entry.text);

          clearFeedbackTimer();
          const kind = pasted ? 'pasted' : 'copied';
          set({
            feedback: { entryId: entry.id, kind },
            lastFeedback: makeFeedback(
              pasted
                ? isImage
                  ? '已直接粘贴图片到当前窗口'
                  : '已直接粘贴到当前输入框'
                : isImage
                  ? '图片已复制到剪贴板，可按 Ctrl+V 粘贴'
                  : '已复制到剪贴板，可按 Ctrl+V 粘贴',
              'success',
            ),
          });
          feedbackResetTimer = window.setTimeout(() => {
            feedbackResetTimer = undefined;
            set((state) => (state.feedback?.entryId === entry.id ? { feedback: null } : state));
          }, 1500);
        } catch (err) {
          const bridgeErr = toBridgeError(
            err,
            entry.kind === 'image'
              ? '图片写入剪贴板失败，可能缓存文件已缺失'
              : '写入剪贴板失败，请重试',
          );
          set({ lastFeedback: makeFeedback(bridgeErr.message, 'error') });
        }
      },

      copyEntry: async (entry) => {
        if (entry.kind === 'image' && !entry.imagePath) {
          set({ lastFeedback: makeFeedback('图片缓存路径缺失，无法复制', 'warning') });
          return;
        }
        try {
          if (entry.kind === 'image') {
            await clipboardBridge.writeImage(entry.imagePath as string);
          } else {
            await clipboardBridge.writeText(entry.text);
          }

          clearFeedbackTimer();
          set({
            feedback: { entryId: entry.id, kind: 'copied' },
            lastFeedback: makeFeedback(
              entry.kind === 'image' ? '图片已复制到系统剪贴板' : '已复制到系统剪贴板',
              'success',
            ),
          });
          feedbackResetTimer = window.setTimeout(() => {
            feedbackResetTimer = undefined;
            set((state) => (state.feedback?.entryId === entry.id ? { feedback: null } : state));
          }, 1500);
        } catch (err) {
          set({
            lastFeedback: makeFeedback(toBridgeError(err, '复制失败，请重试').message, 'error'),
          });
        }
      },

      openLink: async (entry) => {
        if (entry.kind === 'image') {
          return;
        }
        const safeUrl = parseSafeWebUrl(entry.text);
        if (!safeUrl) {
          set({ lastFeedback: makeFeedback('仅支持打开有效的 http/https 链接', 'warning') });
          return;
        }
        try {
          await systemBridge.openExternalUrl(safeUrl);
        } catch (err) {
          set({
            lastFeedback: makeFeedback(toBridgeError(err, '无法打开该链接').message, 'error'),
          });
        }
      },

      togglePin: async (entryId) => {
        let nextEntriesSnapshot: ClipboardEntry[] = [];
        let evicted: ClipboardEntry[] = [];

        set((state) => {
          const toggled = sortEntries(
            state.entries.map((entry) =>
              entry.id === entryId ? { ...entry, pinned: !entry.pinned } : entry,
            ),
          );
          const pruned = pruneEntries(toggled);
          nextEntriesSnapshot = pruned.kept;
          evicted = pruned.evicted;
          return {
            entries: nextEntriesSnapshot,
            imagePreviews: prunePreviewMap(state.imagePreviews, nextEntriesSnapshot),
          };
        });

        cleanupOrphanedImages(evicted, nextEntriesSnapshot);
        await persistIfWritable(nextEntriesSnapshot);
      },

      removeEntry: async (entryId) => {
        let removed: ClipboardEntry[] = [];
        let nextEntriesSnapshot: ClipboardEntry[] = [];

        set((state) => {
          removed = state.entries.filter((entry) => entry.id === entryId);
          nextEntriesSnapshot = state.entries.filter((entry) => entry.id !== entryId);
          return {
            entries: nextEntriesSnapshot,
            imagePreviews: prunePreviewMap(state.imagePreviews, nextEntriesSnapshot),
          };
        });

        cleanupOrphanedImages(removed, nextEntriesSnapshot);
        await persistIfWritable(nextEntriesSnapshot);
      },

      clearUnpinned: async () => {
        let removed: ClipboardEntry[] = [];
        let remaining: ClipboardEntry[] = [];

        set((state) => {
          removed = state.entries.filter((entry) => !entry.pinned);
          remaining = state.entries.filter((entry) => entry.pinned);
          return {
            entries: remaining,
            imagePreviews: prunePreviewMap(state.imagePreviews, remaining),
            lastFeedback: makeFeedback('已清空未固定记录（已固定项保留）', 'info'),
          };
        });

        cleanupOrphanedImages(removed, remaining);
        await persistIfWritable(remaining);
      },

      setSearchQuery: (query) => {
        set({ searchQuery: query });
      },

      setFilter: (filter) => {
        set({ filter });
      },
    };
  });
}

export const useClipboardStore = createClipboardStore();
