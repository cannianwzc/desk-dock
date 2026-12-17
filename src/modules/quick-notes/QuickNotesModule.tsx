import { AlertTriangle, RotateCcw, Search, StickyNote, Trash2, X } from 'lucide-react';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';

import type { DockModuleProps } from '@/types/module';
import { usePointerGridSort } from '@/utils/usePointerGridSort';
import { NoteCard } from './components/NoteCard';
import { QuickComposer } from './components/QuickComposer';
import { useNotesStore } from './store/useNotesStore';
import type { NoteItem, NoteKind, NotePriority, NotesFilter } from './types';

const FILTER_OPTIONS: readonly { id: NotesFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'todo', label: '待办' },
  { id: 'note', label: '便签' },
  { id: 'done', label: '已完成' },
];

export const QuickNotesModule = memo(function QuickNotesModule({ host }: DockModuleProps) {
  const { items, filter, searchQuery, readOnlyError, lastFeedback, hydrated } = useNotesStore(
    useShallow((s) => ({
      items: s.items,
      filter: s.filter,
      searchQuery: s.searchQuery,
      readOnlyError: s.readOnlyError,
      lastFeedback: s.lastFeedback,
      hydrated: s.hydrated,
    })),
  );

  const {
    init,
    addItem,
    toggleDone,
    togglePin,
    cyclePriority,
    updateContent,
    copyContent,
    removeItem,
    reorderItems,
    clearCompleted,
    setFilter,
    setSearchQuery,
  } = useNotesStore(
    useShallow((s) => ({
      init: s.init,
      addItem: s.addItem,
      toggleDone: s.toggleDone,
      togglePin: s.togglePin,
      cyclePriority: s.cyclePriority,
      updateContent: s.updateContent,
      copyContent: s.copyContent,
      removeItem: s.removeItem,
      reorderItems: s.reorderItems,
      clearCompleted: s.clearCompleted,
      setFilter: s.setFilter,
      setSearchQuery: s.setSearchQuery,
    })),
  );

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastFeedbackIdRef = useRef<number>(0);
  const { isHorizontal, notify, acquireDragLock } = host;
  const deferredSearchQuery = useDeferredValue(searchQuery);

  const sortEnabled = !searchQuery.trim();
  const { draggingId, hoverTargetId, hoverPlacement, ghostPos, startSortPointer } =
    usePointerGridSort<string>({
      containerRef: scrollRef,
      acquireDragLock,
      disabled: !sortEnabled,
      axis: isHorizontal || filter === 'note' ? 'grid' : 'vertical',
      onDrop: (fromId, toId, placement) => {
        void reorderItems(fromId, toId, placement);
      },
    });

  const draggingItem = draggingId ? items.find((it) => it.id === draggingId) : null;

  useEffect(() => {
    if (!hydrated) {
      void init();
    }
  }, [hydrated, init]);

  useEffect(() => {
    if (!lastFeedback || lastFeedback.id === lastFeedbackIdRef.current) {
      return;
    }
    lastFeedbackIdRef.current = lastFeedback.id;
    notify(lastFeedback.message, lastFeedback.tone);
  }, [lastFeedback, notify]);

  const counts = useMemo(() => {
    let activeTodos = 0;
    let doneTodos = 0;
    let notes = 0;
    for (const item of items) {
      if (item.kind === 'note') {
        notes += 1;
      } else if (item.done) {
        doneTodos += 1;
      } else {
        activeTodos += 1;
      }
    }
    return { activeTodos, doneTodos, notes };
  }, [items]);

  const visibleItems = useMemo(() => {
    const keyword = deferredSearchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (filter === 'todo' && (item.kind !== 'todo' || item.done)) {
        return false;
      }
      if (filter === 'note' && item.kind !== 'note') {
        return false;
      }
      if (filter === 'done' && !(item.kind === 'todo' && item.done)) {
        return false;
      }
      if (!keyword) {
        return true;
      }
      return item.content.toLowerCase().includes(keyword);
    });
  }, [items, filter, deferredSearchQuery]);

  const handleAdd = useCallback(
    (kind: NoteKind, content: string, priority: NotePriority) => addItem(kind, content, priority),
    [addItem],
  );

  const handleToggleDone = useCallback(
    (id: string) => {
      void toggleDone(id);
    },
    [toggleDone],
  );

  const handleTogglePin = useCallback(
    (id: string) => {
      void togglePin(id);
    },
    [togglePin],
  );

  const handleCyclePriority = useCallback(
    (id: string) => {
      void cyclePriority(id);
    },
    [cyclePriority],
  );

  const handleUpdateContent = useCallback(
    (id: string, content: string) => updateContent(id, content),
    [updateContent],
  );

  const handleCopy = useCallback((item: NoteItem) => copyContent(item), [copyContent]);

  const handleRemove = useCallback(
    (id: string) => {
      void removeItem(id);
    },
    [removeItem],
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

      <QuickComposer onSubmit={handleAdd} />

      <div className="flex items-center gap-1.5">
        <div
          className="no-scrollbar flex shrink-0 items-center gap-0.5 overflow-x-auto rounded-xl p-0.5"
          style={{ background: 'var(--surface-subtle)' }}
        >
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id;
            const badgeCount =
              opt.id === 'todo' && counts.activeTodos > 0 ? counts.activeTodos : null;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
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
                <span>{opt.label}</span>
                {badgeCount !== null ? (
                  <span
                    className="rounded-full px-1 text-[9.5px] font-semibold"
                    style={{
                      background: active ? 'var(--accent-soft)' : 'var(--surface-subtle-hover)',
                      color: active ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                  >
                    {badgeCount}
                  </span>
                ) : null}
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
            aria-label="搜索待办或便签"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索…"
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

      <div ref={scrollRef} className="desk-scroll min-h-0 flex-1 overflow-y-auto pr-0.5">
        {visibleItems.length === 0 ? (
          <div
            className={`flex h-full flex-col items-center justify-center rounded-2xl border border-dashed px-6 text-center ${
              isHorizontal ? 'min-h-28' : 'min-h-48'
            }`}
            style={{
              borderColor: 'var(--border-card)',
              background: 'var(--surface-subtle)',
            }}
          >
            <div
              className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl"
              style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}
            >
              <StickyNote className="h-5 w-5" />
            </div>
            <p className="text-[13px] font-semibold">
              {searchQuery || filter !== 'all' ? '没有匹配的待办或便签' : '随手记一条待办或便签'}
            </p>
            <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {searchQuery || filter !== 'all'
                ? '试试清空搜索关键词或切换筛选标签'
                : '顶部输入回车即存，支持优先级、置顶、双击编辑与一键复制'}
            </p>
          </div>
        ) : (
          <div
            className={
              isHorizontal || filter === 'note' ? 'grid grid-cols-2 gap-2.5 pb-1' : 'space-y-2 pb-1'
            }
          >
            {visibleItems.map((item) => (
              <NoteCard
                key={item.id}
                item={item}
                sortEnabled={sortEnabled}
                dragging={draggingId === item.id}
                dropHighlight={
                  hoverTargetId === item.id && draggingId !== item.id ? hoverPlacement : null
                }
                onDragHandlePointerDown={startSortPointer(item.id)}
                onToggleDone={handleToggleDone}
                onTogglePin={handleTogglePin}
                onCyclePriority={handleCyclePriority}
                onUpdateContent={handleUpdateContent}
                onCopy={handleCopy}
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
        <span>
          待办 {counts.activeTodos} 项 · 便签 {counts.notes} 条
        </span>
        {counts.doneTodos > 0 ? (
          <button
            type="button"
            onClick={() => void clearCompleted()}
            className="fluent-icon-btn inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px]"
          >
            <Trash2 className="h-3 w-3" />
            清理已完成 ({counts.doneTodos})
          </button>
        ) : null}
      </footer>
      {draggingItem && ghostPos
        ? createPortal(
            <div
              className="pointer-events-none fixed z-50 flex max-w-[210px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 shadow-lg backdrop-blur-md"
              style={{
                left: Math.max(12, Math.min(window.innerWidth - 216, ghostPos.x - 48)),
                top: Math.max(12, Math.min(window.innerHeight - 44, ghostPos.y - 16)),
                background: 'var(--surface-panel-solid)',
                borderColor: 'var(--accent-ring)',
                color: 'var(--text-primary)',
              }}
            >
              <StickyNote className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--warning)' }} />
              <span className="truncate text-[11.5px] font-medium">{draggingItem.content}</span>
            </div>,
            document.body,
          )
        : null}
    </section>
  );
});
