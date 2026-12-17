import { AlertTriangle, ClipboardList, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';

import type { DockModuleProps } from '@/types/module';
import { ClipboardEntryCard } from './components/ClipboardEntryCard';
import { useClipboardStore } from './store/useClipboardStore';
import type { ClipboardEntry, ClipboardFilter } from './types';

const FILTER_OPTIONS: readonly { id: ClipboardFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'pinned', label: '已固定' },
  { id: 'images', label: '图片' },
  { id: 'links', label: '链接' },
];

export const ClipboardHistoryModule = memo(function ClipboardHistoryModule({
  host,
}: DockModuleProps) {
  const {
    entries,
    imagePreviews,
    previewsStatus,
    searchQuery,
    filter,
    feedback,
    readOnlyError,
    lastFeedback,
    hydrated,
  } = useClipboardStore(
    useShallow((s) => ({
      entries: s.entries,
      imagePreviews: s.imagePreviews,
      previewsStatus: s.previewsStatus,
      searchQuery: s.searchQuery,
      filter: s.filter,
      feedback: s.feedback,
      readOnlyError: s.readOnlyError,
      lastFeedback: s.lastFeedback,
      hydrated: s.hydrated,
    })),
  );

  const {
    init,
    loadMissingPreviews,
    pasteEntry,
    copyEntry,
    openLink,
    togglePin,
    removeEntry,
    clearUnpinned,
    setSearchQuery,
    setFilter,
  } = useClipboardStore(
    useShallow((s) => ({
      init: s.init,
      loadMissingPreviews: s.loadMissingPreviews,
      pasteEntry: s.pasteEntry,
      copyEntry: s.copyEntry,
      openLink: s.openLink,
      togglePin: s.togglePin,
      removeEntry: s.removeEntry,
      clearUnpinned: s.clearUnpinned,
      setSearchQuery: s.setSearchQuery,
      setFilter: s.setFilter,
    })),
  );

  const lastFeedbackIdRef = useRef<number>(0);
  const { isHorizontal, isVisible, notify } = host;
  const deferredSearchQuery = useDeferredValue(searchQuery);

  useEffect(() => {
    if (!hydrated) {
      void init();
    }
  }, [hydrated, init]);

  // 仅当剪贴板视图真正可见时才按需批量拉取缺失的图片缩略图，零后台 IPC/内存浪费
  useEffect(() => {
    if (hydrated && isVisible) {
      void loadMissingPreviews();
    }
  }, [hydrated, isVisible, entries.length, loadMissingPreviews]);

  useEffect(() => {
    if (!lastFeedback || lastFeedback.id === lastFeedbackIdRef.current) {
      return;
    }
    lastFeedbackIdRef.current = lastFeedback.id;
    notify(lastFeedback.message, lastFeedback.tone);
  }, [lastFeedback, notify]);

  const visibleEntries = useMemo(() => {
    const keyword = deferredSearchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (filter === 'pinned' && !entry.pinned) {
        return false;
      }
      if (filter === 'images' && entry.kind !== 'image') {
        return false;
      }
      if (filter === 'links' && !entry.isUrl) {
        return false;
      }
      if (!keyword) {
        return true;
      }
      return entry.text.toLowerCase().includes(keyword);
    });
  }, [entries, filter, deferredSearchQuery]);

  const unpinnedCount = useMemo(() => entries.filter((e) => !e.pinned).length, [entries]);

  const handlePaste = useCallback(
    (target: ClipboardEntry) => {
      void pasteEntry(target);
    },
    [pasteEntry],
  );

  const handleCopy = useCallback(
    (target: ClipboardEntry) => {
      void copyEntry(target);
    },
    [copyEntry],
  );

  const handleOpenLink = useCallback(
    (target: ClipboardEntry) => {
      void openLink(target);
    },
    [openLink],
  );

  const handleTogglePin = useCallback(
    (id: string) => {
      void togglePin(id);
    },
    [togglePin],
  );

  const handleRemove = useCallback(
    (id: string) => {
      void removeEntry(id);
    },
    [removeEntry],
  );

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2.5">
      {readOnlyError ? (
        <div
          className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs"
          style={{
            background: 'var(--danger-soft)',
            borderColor: 'var(--danger)',
            color: 'var(--danger)',
          }}
        >
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{readOnlyError}（只读保护）</span>
          </span>
          <button
            type="button"
            onClick={() => void init(true)}
            className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium"
            style={{ background: 'var(--surface-card)', color: 'var(--text-primary)' }}
          >
            <RotateCcw className="h-3 w-3" />
            重试
          </button>
        </div>
      ) : null}

      <div className="flex items-center gap-1.5">
        <div
          className="no-scrollbar flex shrink-0 items-center gap-0.5 overflow-x-auto rounded-xl p-0.5"
          style={{ background: 'var(--surface-subtle)' }}
        >
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className="fluent-pill shrink-0 cursor-pointer rounded-lg px-2 py-1 text-[11px] font-medium"
                style={
                  active
                    ? {
                        background: 'var(--surface-card-hover)',
                        color: 'var(--accent)',
                        boxShadow: 'var(--shadow-card)',
                      }
                    : { color: 'var(--text-secondary)' }
                }
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="relative flex min-w-0 flex-1 items-center">
          <Search
            className="pointer-events-none absolute left-2.5 h-3.5 w-3.5"
            style={{ color: 'var(--text-muted)' }}
          />
          <input
            type="text"
            aria-label="搜索剪贴板记录"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索记录…"
            className="w-full rounded-xl py-1.5 pr-7 pl-8 text-xs focus:outline-none"
            style={{
              background: 'var(--surface-input)',
              border: '1px solid var(--border-card)',
              color: 'var(--text-primary)',
            }}
          />
          {searchQuery ? (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setSearchQuery('')}
              title="清空搜索"
              className="fluent-icon-btn absolute right-1.5 cursor-pointer rounded-md p-0.5"
            >
              <X className="h-3 w-3" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="desk-scroll min-h-0 flex-1 overflow-y-auto pr-0.5">
        {visibleEntries.length === 0 ? (
          <div
            className={`flex h-full flex-col items-center justify-center rounded-2xl border border-dashed px-6 text-center ${
              isHorizontal ? 'min-h-36' : 'min-h-56'
            }`}
            style={{
              borderColor: 'var(--border-card)',
              background: 'var(--surface-subtle)',
            }}
          >
            <div
              className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <ClipboardList className="h-5 w-5" />
            </div>
            <p className="text-[13px] font-semibold">
              {searchQuery || filter !== 'all'
                ? '没有匹配的剪贴板记录'
                : '复制文字或截图即可自动记录'}
            </p>
            <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {searchQuery || filter !== 'all'
                ? '试试清空筛选条件或搜索关键词'
                : '支持文字、链接与截图原图，点卡片直接粘贴到当前窗口'}
            </p>
          </div>
        ) : (
          <div className={isHorizontal ? 'grid grid-cols-2 gap-2 pb-1' : 'space-y-1.5 pb-1'}>
            {visibleEntries.map((entry) => (
              <ClipboardEntryCard
                key={entry.id}
                entry={entry}
                previewDataUrl={
                  entry.imagePath && Object.hasOwn(imagePreviews, entry.imagePath)
                    ? imagePreviews[entry.imagePath]
                    : undefined
                }
                previewsStatus={previewsStatus}
                activeFeedback={feedback?.entryId === entry.id ? feedback.kind : null}
                isVisible={isVisible}
                onAcquireDragLock={host.acquireDragLock}
                onPaste={handlePaste}
                onCopy={handleCopy}
                onOpenLink={handleOpenLink}
                onTogglePin={handleTogglePin}
                onRemove={handleRemove}
              />
            ))}
          </div>
        )}
      </div>

      <footer
        className="flex items-center justify-between pt-2 text-[11px]"
        style={{
          borderTop: '1px solid var(--border-divider)',
          color: 'var(--text-muted)',
        }}
      >
        <span>点卡片直接粘贴（文字 / 截图）· 共 {entries.length} 条</span>
        {unpinnedCount > 0 ? (
          <button
            type="button"
            onClick={() => void clearUnpinned()}
            className="fluent-icon-btn inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px]"
          >
            <Trash2 className="h-3 w-3" />
            清空未固定
          </button>
        ) : null}
      </footer>
    </section>
  );
});
