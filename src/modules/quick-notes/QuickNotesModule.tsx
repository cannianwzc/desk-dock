import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  Flag,
  Inbox,
  Pin,
  RotateCcw,
  Search,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';

import type { DockModuleProps } from '@/types/module';
import { usePointerGridSort } from '@/utils/usePointerGridSort';
import { NoteDetailPane } from './components/NoteDetailPane';
import { NoteListRow } from './components/NoteListRow';
import { QuickComposer } from './components/QuickComposer';
import { useNotesStore } from './store/useNotesStore';
import type { NoteItem, NoteKind, NotePriority, NotesFilter } from './types';

const PRIMARY_NAV: readonly {
  id: NotesFilter;
  label: string;
  icon: typeof Inbox;
}[] = [
  { id: 'all', label: '全部任务', icon: Inbox },
  { id: 'todo', label: '待办', icon: CheckSquare },
  { id: 'note', label: '便签', icon: StickyNote },
  { id: 'done', label: '已完成', icon: CheckCircle2 },
];

const SECONDARY_NAV: readonly {
  id: NotesFilter;
  label: string;
  icon: typeof Flag;
  color: string;
}[] = [
  { id: 'urgent', label: '紧急', icon: Flag, color: 'var(--danger)' },
  { id: 'high', label: '重要', icon: Flag, color: 'var(--warning)' },
  { id: 'pinned', label: '已置顶', icon: Pin, color: 'var(--accent)' },
];

const FILTER_TITLES: Record<NotesFilter, string> = {
  all: '全部任务',
  todo: '待办',
  note: '便签',
  done: '已完成',
  urgent: '紧急事项',
  high: '重要事项',
  pinned: '已置顶',
};

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

function formatTodayBadge(): string {
  const now = new Date();
  return `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()] ?? ''}`;
}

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
    toggleKind,
    cyclePriority,
    updateContent,
    updateDetail,
    addSubtask,
    toggleSubtask,
    removeSubtask,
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
      toggleKind: s.toggleKind,
      cyclePriority: s.cyclePriority,
      updateContent: s.updateContent,
      updateDetail: s.updateDetail,
      addSubtask: s.addSubtask,
      toggleSubtask: s.toggleSubtask,
      removeSubtask: s.removeSubtask,
      copyContent: s.copyContent,
      removeItem: s.removeItem,
      reorderItems: s.reorderItems,
      clearCompleted: s.clearCompleted,
      setFilter: s.setFilter,
      setSearchQuery: s.setSearchQuery,
    })),
  );

  const sectionRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastFeedbackIdRef = useRef<number>(0);
  const [containerWidth, setContainerWidth] = useState(580);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [narrowDetailOpen, setNarrowDetailOpen] = useState(false);

  const { notify, acquireDragLock } = host;
  const deferredSearchQuery = useDeferredValue(searchQuery);

  // 监测容器宽度，自适应 3 栏（对齐参考图）/ 2 栏 / 窄屏抽屉
  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const update = () => setContainerWidth(el.clientWidth || 580);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const showLeftNav = containerWidth >= 520;
  const showSplitDetail = containerWidth >= 420;

  const sortEnabled = !searchQuery.trim();
  const { draggingId, hoverTargetId, hoverPlacement, ghostPos, startSortPointer } =
    usePointerGridSort<string>({
      containerRef: scrollRef,
      acquireDragLock,
      disabled: !sortEnabled,
      axis: 'vertical',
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
    let allActive = 0;
    let activeTodos = 0;
    let doneTodos = 0;
    let notes = 0;
    let urgent = 0;
    let high = 0;
    let pinned = 0;
    for (const item of items) {
      if (item.pinned) pinned += 1;
      if (item.kind === 'note') {
        notes += 1;
        allActive += 1;
      } else if (item.done) {
        doneTodos += 1;
      } else {
        activeTodos += 1;
        allActive += 1;
      }
      if (!item.done) {
        if (item.priority === 'urgent') urgent += 1;
        if (item.priority === 'high') high += 1;
      }
    }
    return {
      all: allActive,
      todo: activeTodos,
      note: notes,
      done: doneTodos,
      urgent,
      high,
      pinned,
    };
  }, [items]);

  const visibleItems = useMemo(() => {
    const keyword = deferredSearchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (filter === 'all' && item.kind === 'todo' && item.done) {
        return false;
      }
      if (filter === 'todo' && (item.kind !== 'todo' || item.done)) {
        return false;
      }
      if (filter === 'note' && item.kind !== 'note') {
        return false;
      }
      if (filter === 'done' && !(item.kind === 'todo' && item.done)) {
        return false;
      }
      if (filter === 'urgent' && (item.priority !== 'urgent' || item.done)) {
        return false;
      }
      if (filter === 'high' && (item.priority !== 'high' || item.done)) {
        return false;
      }
      if (filter === 'pinned' && !item.pinned) {
        return false;
      }
      if (!keyword) {
        return true;
      }
      const inContent = item.content.toLowerCase().includes(keyword);
      const inDetail = (item.detail ?? '').toLowerCase().includes(keyword);
      const inSubtasks = (item.subtasks ?? []).some((s) => s.text.toLowerCase().includes(keyword));
      return inContent || inDetail || inSubtasks;
    });
  }, [items, filter, deferredSearchQuery]);

  // 保证分栏模式下始终有有效选中项
  const effectiveSelectedItem = useMemo(() => {
    if (selectedId) {
      const exact = visibleItems.find((it) => it.id === selectedId);
      if (exact) return exact;
      const anyMatch = items.find((it) => it.id === selectedId);
      if (anyMatch && !showSplitDetail && narrowDetailOpen) return anyMatch;
    }
    return showSplitDetail ? (visibleItems[0] ?? null) : null;
  }, [items, narrowDetailOpen, selectedId, showSplitDetail, visibleItems]);

  const handleSelectRow = useCallback(
    (id: string) => {
      setSelectedId(id);
      if (!showSplitDetail) {
        setNarrowDetailOpen(true);
      }
    },
    [showSplitDetail],
  );

  const handleAdd = useCallback(
    async (kind: NoteKind, content: string, priority: NotePriority) => {
      const createdId = await addItem(kind, content, priority);
      if (createdId) {
        setSelectedId(createdId);
      }
      return createdId;
    },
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

  const handleToggleKind = useCallback(
    (id: string) => {
      void toggleKind(id);
    },
    [toggleKind],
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

  const handleUpdateDetail = useCallback(
    (id: string, detail: string) => updateDetail(id, detail),
    [updateDetail],
  );

  const handleAddSubtask = useCallback(
    (itemId: string, text: string) => addSubtask(itemId, text),
    [addSubtask],
  );

  const handleToggleSubtask = useCallback(
    (itemId: string, subtaskId: string) => {
      void toggleSubtask(itemId, subtaskId);
    },
    [toggleSubtask],
  );

  const handleRemoveSubtask = useCallback(
    (itemId: string, subtaskId: string) => {
      void removeSubtask(itemId, subtaskId);
    },
    [removeSubtask],
  );

  const handleCopy = useCallback((item: NoteItem) => copyContent(item), [copyContent]);

  const handleRemove = useCallback(
    (id: string) => {
      void removeItem(id);
      if (selectedId === id) {
        setSelectedId(null);
        setNarrowDetailOpen(false);
      }
    },
    [removeItem, selectedId],
  );

  const todayLabel = useMemo(() => formatTodayBadge(), []);

  return (
    <section ref={sectionRef} className="flex min-h-0 flex-1 flex-col gap-2">
      {readOnlyError ? (
        <div
          className="flex shrink-0 items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs"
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

      {/* 窄屏顶部筛选条（宽屏时由左侧清单导航替代） */}
      {!showLeftNav && !(narrowDetailOpen && !showSplitDetail) ? (
        <div
          className="no-scrollbar flex shrink-0 items-center gap-1 overflow-x-auto rounded-xl p-1"
          style={{ background: 'var(--surface-subtle)' }}
        >
          {[...PRIMARY_NAV, ...SECONDARY_NAV].map((nav) => {
            const active = filter === nav.id;
            const count = counts[nav.id];
            return (
              <button
                key={nav.id}
                type="button"
                onClick={() => setFilter(nav.id)}
                className={`fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium ${
                  active ? 'todo-nav-active' : ''
                }`}
                style={!active ? { color: 'var(--text-secondary)' } : undefined}
              >
                <span>{nav.label}</span>
                {count > 0 ? (
                  <span
                    className="text-[10px] tabular-nums"
                    style={{ color: active ? 'var(--accent)' : 'var(--text-muted)' }}
                  >
                    {count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* 主体：三栏 / 两栏 / 窄屏视图 */}
      <div className="flex min-h-0 flex-1 gap-2">
        {/* 左栏：参考图清单与分组侧栏 */}
        {showLeftNav ? (
          <nav
            aria-label="待办清单分类"
            className="dock-glass-pane flex w-[112px] shrink-0 flex-col justify-between rounded-xl border border-[var(--border-card)] bg-[var(--surface-card)] p-1.5"
          >
            <div className="space-y-2.5">
              <div className="space-y-0.5">
                {PRIMARY_NAV.map((nav) => {
                  const Icon = nav.icon;
                  const active = filter === nav.id;
                  const count = counts[nav.id];
                  return (
                    <button
                      key={nav.id}
                      type="button"
                      onClick={() => setFilter(nav.id)}
                      className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] transition-colors ${
                        active ? 'todo-nav-active font-medium' : 'hover:bg-[var(--surface-subtle)]'
                      }`}
                      style={!active ? { color: 'var(--text-secondary)' } : undefined}
                    >
                      <Icon
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: active ? 'var(--accent)' : 'var(--text-muted)' }}
                      />
                      <span className="min-w-0 flex-1 truncate">{nav.label}</span>
                      {count > 0 ? (
                        <span
                          className="shrink-0 text-[10.5px] tabular-nums"
                          style={{ color: active ? 'var(--accent)' : 'var(--text-muted)' }}
                        >
                          {count}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <div className="pt-1.5" style={{ borderTop: '1px solid var(--border-divider)' }}>
                <p
                  className="mb-1 px-2 text-[10px] font-medium"
                  style={{ color: 'var(--text-muted)' }}
                >
                  标签筛选
                </p>
                <div className="space-y-0.5">
                  {SECONDARY_NAV.map((nav) => {
                    const Icon = nav.icon;
                    const active = filter === nav.id;
                    const count = counts[nav.id];
                    return (
                      <button
                        key={nav.id}
                        type="button"
                        onClick={() => setFilter(nav.id)}
                        className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] transition-colors ${
                          active
                            ? 'todo-nav-active font-medium'
                            : 'hover:bg-[var(--surface-subtle)]'
                        }`}
                        style={!active ? { color: 'var(--text-secondary)' } : undefined}
                      >
                        <Icon className="h-3 w-3 shrink-0" style={{ color: nav.color }} />
                        <span className="min-w-0 flex-1 truncate">{nav.label}</span>
                        {count > 0 ? (
                          <span
                            className="shrink-0 text-[10.5px] tabular-nums"
                            style={{ color: active ? 'var(--accent)' : 'var(--text-muted)' }}
                          >
                            {count}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {counts.done > 0 ? (
              <button
                type="button"
                onClick={() => void clearCompleted()}
                className="fluent-icon-btn flex w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-[10.5px]"
                title="清空全部已完成待办"
              >
                <Trash2 className="h-3 w-3 shrink-0" />
                <span className="truncate">清理已完成 ({counts.done})</span>
              </button>
            ) : null}
          </nav>
        ) : null}

        {/* 中栏：标题 + 添加任务 + 极简列表 */}
        {showSplitDetail || !narrowDetailOpen ? (
          <div className="dock-glass-pane flex min-h-0 min-w-0 flex-1 flex-col gap-2 rounded-xl border border-[var(--border-card)] bg-[var(--surface-card)] p-2.5">
            <div className="flex shrink-0 items-center justify-between gap-2">
              <div className="flex min-w-0 items-baseline gap-1.5">
                <h2 className="shrink-0 text-[14px] font-semibold tracking-tight whitespace-nowrap">
                  {FILTER_TITLES[filter]}
                </h2>
                <span
                  className="shrink-0 text-[11px] font-medium tabular-nums"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {visibleItems.length}
                </span>
                <span
                  className="hidden truncate text-[10.5px] sm:inline"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {todayLabel}
                </span>
              </div>

              <div className="relative flex w-[94px] shrink-0 items-center transition-[width] duration-150 focus-within:w-[124px]">
                <Search
                  className="pointer-events-none absolute left-2 h-3 w-3"
                  style={{ color: 'var(--text-muted)' }}
                />
                <input
                  type="text"
                  aria-label="搜索待办或便签"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索…"
                  className="w-full rounded-lg py-1 pr-5 pl-6 text-[11px] focus:outline-none"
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
                    className="fluent-icon-btn absolute right-1 cursor-pointer rounded p-0.5"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                ) : null}
              </div>
            </div>

            <QuickComposer defaultKind={filter === 'note' ? 'note' : 'todo'} onSubmit={handleAdd} />

            <div
              ref={scrollRef}
              role="listbox"
              aria-label="任务列表"
              className="desk-scroll min-h-0 flex-1 overflow-y-auto pr-0.5"
            >
              {visibleItems.length === 0 ? (
                <div className="flex h-full min-h-36 flex-col items-center justify-center px-4 text-center">
                  <div
                    className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-2xl"
                    style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    <CheckSquare className="h-4.5 w-4.5" />
                  </div>
                  <p className="text-[12.5px] font-semibold">
                    {searchQuery || filter !== 'all' ? '当前视图暂无事项' : '还没有待办或便签'}
                  </p>
                  <p
                    className="mt-1 text-[11px] leading-relaxed"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {searchQuery || filter !== 'all'
                      ? '可切换左侧分类或清空搜索条件'
                      : '在上方输入任务回车即存，点击条目可在右侧添加说明与检查项'}
                  </p>
                </div>
              ) : (
                <div className="space-y-0.5 pb-1">
                  {visibleItems.map((item) => (
                    <NoteListRow
                      key={item.id}
                      item={item}
                      selected={effectiveSelectedItem?.id === item.id}
                      sortEnabled={sortEnabled}
                      dragging={draggingId === item.id}
                      dropHighlight={
                        hoverTargetId === item.id && draggingId !== item.id ? hoverPlacement : null
                      }
                      onSelect={handleSelectRow}
                      onDragHandlePointerDown={startSortPointer(item.id)}
                      onToggleDone={handleToggleDone}
                      onRemove={handleRemove}
                    />
                  ))}
                </div>
              )}
            </div>

            {!showLeftNav && counts.done > 0 ? (
              <div
                className="flex shrink-0 items-center justify-between pt-1.5 text-[10.5px]"
                style={{
                  borderTop: '1px solid var(--border-divider)',
                  color: 'var(--text-muted)',
                }}
              >
                <span>
                  待办 {counts.todo} · 便签 {counts.note}
                </span>
                <button
                  type="button"
                  onClick={() => void clearCompleted()}
                  className="fluent-icon-btn inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px]"
                >
                  <Trash2 className="h-3 w-3" />
                  清理已完成 ({counts.done})
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* 右栏：参考图详情与检查项面板 */}
        {showSplitDetail ? (
          <div className="flex min-h-0 w-[216px] shrink-0 flex-col lg:w-[244px]">
            <NoteDetailPane
              item={effectiveSelectedItem}
              onToggleDone={handleToggleDone}
              onTogglePin={handleTogglePin}
              onToggleKind={handleToggleKind}
              onCyclePriority={handleCyclePriority}
              onUpdateContent={handleUpdateContent}
              onUpdateDetail={handleUpdateDetail}
              onAddSubtask={handleAddSubtask}
              onToggleSubtask={handleToggleSubtask}
              onRemoveSubtask={handleRemoveSubtask}
              onCopy={handleCopy}
              onRemove={handleRemove}
            />
          </div>
        ) : narrowDetailOpen ? (
          <NoteDetailPane
            item={effectiveSelectedItem}
            showBackButton
            onBack={() => setNarrowDetailOpen(false)}
            onToggleDone={handleToggleDone}
            onTogglePin={handleTogglePin}
            onToggleKind={handleToggleKind}
            onCyclePriority={handleCyclePriority}
            onUpdateContent={handleUpdateContent}
            onUpdateDetail={handleUpdateDetail}
            onAddSubtask={handleAddSubtask}
            onToggleSubtask={handleToggleSubtask}
            onRemoveSubtask={handleRemoveSubtask}
            onCopy={handleCopy}
            onRemove={handleRemove}
          />
        ) : null}
      </div>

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
              <CheckSquare className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
              <span className="truncate text-[11.5px] font-medium">{draggingItem.content}</span>
            </div>,
            document.body,
          )
        : null}
    </section>
  );
});
