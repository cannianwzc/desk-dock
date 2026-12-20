import {
  Check,
  CheckSquare,
  FileText,
  Flag,
  GripVertical,
  Pin,
  Plus,
  StickyNote,
  X,
} from 'lucide-react';
import {
  type FormEvent,
  type KeyboardEvent,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

import { storageBridge } from '@/bridge/storageBridge';
import type { WidgetComponentProps } from '@/types/widget';
import { finishExternalCrossAppDrag, updateExternalCrossAppDrag } from '@/utils/dragTransferBus';
import { type DropPlacement, moveItemById, usePointerGridSort } from '@/utils/usePointerGridSort';
import { useWidgetSettings } from './useWidgetSettings';

interface StoredSubtask {
  id: string;
  text: string;
  done: boolean;
}

interface StoredNoteItem {
  id: string;
  kind: 'todo' | 'note';
  content: string;
  detail?: string;
  subtasks?: StoredSubtask[];
  done: boolean;
  pinned: boolean;
  priority: 'normal' | 'high' | 'urgent';
  createdAt: number;
  updatedAt: number;
}

interface StoredNotesData {
  version: 1;
  items: StoredNoteItem[];
}

type ViewFilter = 'all' | 'todo' | 'note';

const NOTES_MODULE_ID = 'quick-notes';
const EMPTY_NOTES: StoredNotesData = { version: 1, items: [] };

const PRIORITY_BORDER: Record<StoredNoteItem['priority'], string> = {
  normal: 'color-mix(in srgb, var(--text-muted) 68%, transparent)',
  high: 'var(--warning)',
  urgent: 'var(--danger)',
};

const NEXT_PRIORITY: Record<StoredNoteItem['priority'], StoredNoteItem['priority']> = {
  normal: 'high',
  high: 'urgent',
  urgent: 'normal',
};

function formatShortTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (sameDay) return `${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export const TodosWidget = memo(function TodosWidget({
  mode,
  size,
  instanceConfig,
  acquireDragLock,
  notify,
}: WidgetComponentProps) {
  const { values } = useWidgetSettings('todos', instanceConfig);
  const displayMode: ViewFilter =
    values.displayMode === 'all' || values.displayMode === 'note' ? values.displayMode : 'todo';
  const priorityFilter =
    values.priorityFilter === 'urgent' || values.priorityFilter === 'important'
      ? values.priorityFilter
      : 'all';
  const defaultAddKind: 'todo' | 'note' = displayMode === 'note' ? 'note' : 'todo';
  const showCompleted = Boolean(values.showCompleted);
  const configuredMax = typeof values.maxItems === 'number' ? values.maxItems : 8;

  const [items, setItems] = useState<StoredNoteItem[]>([]);
  const [draft, setDraft] = useState('');
  const [addKind, setAddKind] = useState<'todo' | 'note'>(defaultAddKind);
  const [quickFilter, setQuickFilter] = useState<ViewFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailDraft, setDetailDraft] = useState('');
  const [subtaskDraft, setSubtaskDraft] = useState('');
  const [boxWidth, setBoxWidth] = useState(460);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    setAddKind(defaultAddKind);
  }, [defaultAddKind]);

  useEffect(() => {
    setQuickFilter(displayMode);
  }, [displayMode]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const update = () => setBoxWidth(el.clientWidth || 460);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const reload = useCallback(async () => {
    const loaded = await storageBridge.loadModule<StoredNotesData>(NOTES_MODULE_ID, EMPTY_NOTES);
    if (loaded.status === 'loaded' || loaded.status === 'empty') {
      const list = Array.isArray(loaded.data?.items) ? loaded.data.items : [];
      setItems(list);
    }
  }, []);

  useEffect(() => {
    void reload();
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void storageBridge
      .onModuleUpdated(NOTES_MODULE_ID, () => {
        if (!disposed) {
          void reload();
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [reload]);

  const activeFilter: ViewFilter = displayMode === 'all' ? quickFilter : displayMode;
  const isWideSplit = boxWidth >= 420;

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (activeFilter === 'todo' && item.kind !== 'todo') return false;
      if (activeFilter === 'note' && item.kind !== 'note') return false;
      if (item.kind === 'todo' && item.done && !showCompleted) return false;
      if (priorityFilter === 'urgent' && item.priority !== 'urgent') return false;
      if (priorityFilter === 'important' && item.priority === 'normal') return false;
      return true;
    });
  }, [activeFilter, items, priorityFilter, showCompleted]);

  const todoCount = useMemo(
    () => items.filter((item) => item.kind === 'todo' && (showCompleted || !item.done)).length,
    [items, showCompleted],
  );
  const noteCount = useMemo(() => items.filter((item) => item.kind === 'note').length, [items]);

  const limit =
    mode === 'desktop'
      ? Math.max(configuredMax, 8)
      : size === 'full'
        ? Math.max(configuredMax, 8)
        : Math.min(configuredMax, 6);
  const shown = filteredItems.slice(0, limit);

  const selectedItem = useMemo(() => {
    if (selectedId) {
      const found = shown.find((it) => it.id === selectedId);
      if (found) return found;
    }
    return shown[0] ?? null;
  }, [selectedId, shown]);

  useEffect(() => {
    setDetailDraft(selectedItem?.detail ?? '');
    setSubtaskDraft('');
  }, [selectedItem?.id, selectedItem?.detail]);

  const persistNext = useCallback(
    async (next: StoredNoteItem[]) => {
      setItems(next);
      try {
        await storageBridge.saveModule<StoredNotesData>(NOTES_MODULE_ID, {
          version: 1,
          items: next,
        });
        return true;
      } catch {
        void reload();
        return false;
      }
    },
    [reload],
  );

  const handleReorderItems = useCallback(
    async (fromId: string, toId: string, placement: DropPlacement) => {
      const moved = moveItemById(items, fromId, toId, placement);
      if (!moved) return;
      await persistNext(moved);
    },
    [items, persistNext],
  );

  const buildTransferPayload = useCallback(
    (id: string) => {
      const target = items.find((it) => it.id === id);
      if (!target) return null;
      const isUrlContent = /^https?:\/\/\S+$/i.test(target.content.trim());
      return {
        kind: isUrlContent ? ('url' as const) : ('text' as const),
        sourceApp: 'quick-notes' as const,
        title: target.content.slice(0, 32),
        value: target.content,
      };
    },
    [items],
  );

  const { draggingId, hoverTargetId, hoverPlacement, ghostPos, startSortPointer } =
    usePointerGridSort<string>({
      containerRef: listRef,
      acquireDragLock,
      axis: 'vertical',
      onDrop: (fromId, toId, placement) => {
        void handleReorderItems(fromId, toId, placement);
      },
      onClickItem: (id) => {
        setSelectedId(id);
      },
      onDragMove:
        mode === 'dashboard'
          ? (id, x, y) => {
              const payload = buildTransferPayload(id);
              if (!payload) return false;
              return Boolean(updateExternalCrossAppDrag(payload, x, y));
            }
          : undefined,
      onDragEnd:
        mode === 'dashboard' ? (_id, commit) => finishExternalCrossAppDrag(commit) : undefined,
    });

  const draggingItem = draggingId ? items.find((it) => it.id === draggingId) : null;

  const handleToggleDone = async (id: string) => {
    const target = items.find((i) => i.id === id);
    const now = Date.now();
    const next = items.map((item) =>
      item.id === id ? { ...item, done: !item.done, updatedAt: now } : item,
    );
    if (await persistNext(next)) {
      notify(target?.done ? '已恢复为待办' : '已完成 1 条待办', 'success');
    }
  };

  const handleCyclePriority = async (id: string) => {
    const now = Date.now();
    const next = items.map((item) =>
      item.id === id ? { ...item, priority: NEXT_PRIORITY[item.priority], updatedAt: now } : item,
    );
    await persistNext(next);
  };

  const handleCommitDetail = async (id: string) => {
    const current = items.find((it) => it.id === id);
    if (!current || (current.detail ?? '') === detailDraft) return;
    const now = Date.now();
    const trimmed = detailDraft.trim();
    const next = items.map((it) => {
      if (it.id !== id) return it;
      if (!trimmed) {
        const rest = { ...it };
        delete rest.detail;
        return { ...rest, updatedAt: now };
      }
      return { ...it, detail: detailDraft.slice(0, 8000), updatedAt: now };
    });
    await persistNext(next);
  };

  const handleAddSubtask = async (e: FormEvent, itemId: string) => {
    e.preventDefault();
    const text = subtaskDraft.trim().slice(0, 240);
    if (!text) return;
    const now = Date.now();
    const subId = `sub_${now.toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const next = items.map((it) =>
      it.id === itemId
        ? {
            ...it,
            subtasks: [...(it.subtasks ?? []), { id: subId, text, done: false }].slice(0, 30),
            updatedAt: now,
          }
        : it,
    );
    setSubtaskDraft('');
    await persistNext(next);
  };

  const handleToggleSubtask = async (itemId: string, subId: string) => {
    const now = Date.now();
    const next = items.map((it) =>
      it.id === itemId
        ? {
            ...it,
            subtasks: it.subtasks?.map((s) => (s.id === subId ? { ...s, done: !s.done } : s)),
            updatedAt: now,
          }
        : it,
    );
    await persistNext(next);
  };

  const handleRemoveSubtask = async (itemId: string, subId: string) => {
    const now = Date.now();
    const next = items.map((it) => {
      if (it.id !== itemId) return it;
      const remaining = (it.subtasks ?? []).filter((s) => s.id !== subId);
      if (remaining.length === 0) {
        const rest = { ...it };
        delete rest.subtasks;
        return { ...rest, updatedAt: now };
      }
      return { ...it, subtasks: remaining, updatedAt: now };
    });
    await persistNext(next);
  };

  const commitQuickAdd = async () => {
    const content = draft.trim();
    if (!content) return;
    const now = Date.now();
    const created: StoredNoteItem = {
      id: `${addKind}_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      kind: addKind,
      content: content.slice(0, 8000),
      done: false,
      pinned: false,
      priority: 'normal',
      createdAt: now,
      updatedAt: now,
    };
    const firstUnpinned = items.findIndex((it) => !it.pinned);
    const next = [...items];
    if (firstUnpinned < 0) next.push(created);
    else next.splice(firstUnpinned, 0, created);

    setDraft('');
    setSelectedId(created.id);
    if (await persistNext(next.slice(0, 200))) {
      notify(addKind === 'note' ? '已保存 1 张便签' : '已新增 1 条待办', 'success');
    }
  };

  const handleQuickAdd = (e: FormEvent) => {
    e.preventDefault();
    void commitQuickAdd();
  };

  const handleNoteDraftKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void commitQuickAdd();
    }
  };

  const emptyText =
    activeFilter === 'note'
      ? '暂无便签，切到「便签」即可录入'
      : activeFilter === 'todo'
        ? '暂无未完成待办'
        : '暂无待办与便签';

  const selectedSubtasks = selectedItem?.subtasks ?? [];
  const doneSubCount = selectedSubtasks.filter((s) => s.done).length;
  const subPct =
    selectedSubtasks.length > 0 ? Math.round((doneSubCount / selectedSubtasks.length) * 100) : 0;

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 gap-2">
      {/* 左/主栏：统一风格筛选条 + 添加任务 + 极简扁平列表 */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1.5">
        {displayMode === 'all' ? (
          <div className="flex shrink-0 items-center justify-between gap-1">
            <div className="flex items-center gap-0.5">
              {(
                [
                  { id: 'all', label: '全部', count: todoCount + noteCount },
                  { id: 'todo', label: '待办', count: todoCount },
                  { id: 'note', label: '便签', count: noteCount },
                ] as const
              ).map((tab) => {
                const active = quickFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setQuickFilter(tab.id)}
                    className={`fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium ${
                      active ? 'todo-nav-active' : ''
                    }`}
                    style={!active ? { color: 'var(--text-secondary)' } : undefined}
                  >
                    <span>{tab.label}</span>
                    <span
                      className="text-[9.5px] tabular-nums"
                      style={{ color: active ? 'var(--accent)' : 'var(--text-muted)' }}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {addKind === 'note' ? (
          <form
            onSubmit={handleQuickAdd}
            className="flex shrink-0 flex-col gap-1 rounded-lg p-1.5"
            style={{
              background: 'var(--warning-soft)',
              border: '1px solid var(--warning-ring)',
            }}
          >
            <textarea
              rows={2}
              aria-label="快速添加多行便签"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleNoteDraftKeyDown}
              placeholder="写一张便签…（Ctrl+Enter 保存）"
              className="desk-scroll max-h-24 w-full resize-none bg-transparent text-[11px] leading-relaxed focus:outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
            <div className="flex items-center justify-between gap-1">
              <button
                type="button"
                onClick={() => setAddKind('todo')}
                className="fluent-pill inline-flex cursor-pointer items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium"
                style={{ background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }}
              >
                <CheckSquare className="h-2.5 w-2.5" />
                切回待办
              </button>
              <button
                type="submit"
                disabled={!draft.trim()}
                className="fluent-pill inline-flex cursor-pointer items-center gap-0.5 rounded px-2 py-0.5 text-[10px] font-medium disabled:cursor-default disabled:opacity-40"
                style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
              >
                <Plus className="h-2.5 w-2.5" />
                保存
              </button>
            </div>
          </form>
        ) : (
          <form
            onSubmit={handleQuickAdd}
            className="flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1"
            style={{
              background: 'var(--surface-input)',
              border: '1px solid var(--border-card)',
            }}
          >
            <Plus
              className="h-3 w-3 shrink-0"
              style={{ color: draft.trim() ? 'var(--accent)' : 'var(--text-muted)' }}
            />
            <input
              type="text"
              aria-label="快速添加待办"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="添加任务，回车即存…"
              className="min-w-0 flex-1 bg-transparent text-[11px] focus:outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
            <button
              type="button"
              onClick={() => setAddKind('note')}
              title="切换为便签录入"
              className="fluent-icon-btn shrink-0 cursor-pointer rounded px-1 py-0.5 text-[10px]"
            >
              便签
            </button>
            {draft.trim() ? (
              <button
                type="submit"
                className="fluent-pill shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-medium"
                style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
              >
                添加
              </button>
            ) : null}
          </form>
        )}

        {shown.length === 0 ? (
          <div
            className="flex flex-1 items-center justify-center rounded-lg py-3 text-[11px]"
            style={{ color: 'var(--text-muted)' }}
          >
            {emptyText}
          </div>
        ) : (
          <ul ref={listRef} className="space-y-0.5">
            {shown.map((item) => {
              const isBeingDragged = draggingId === item.id;
              const isSortHover = hoverTargetId === item.id && draggingId !== item.id;
              const isSelected = isWideSplit && selectedItem?.id === item.id;
              const subs = item.subtasks ?? [];
              const subsDone = subs.filter((s) => s.done).length;
              const firstLine = item.content.split('\n')[0] ?? item.content;
              const dropLineShadow = isSortHover
                ? hoverPlacement === 'before'
                  ? 'inset 0 2px 0 0 var(--accent)'
                  : 'inset 0 -2px 0 0 var(--accent)'
                : undefined;

              return (
                <li
                  key={item.id}
                  data-sort-id={item.id}
                  onPointerDown={startSortPointer(item.id)}
                  title={
                    mode === 'dashboard'
                      ? '轻点查看详情 · 按住上下拖动排序或拖到其他卡片投递'
                      : '按住上下拖动排序'
                  }
                  className={`group/row relative flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 transition-colors duration-150 select-none ${
                    isSelected ? 'todo-row-selected' : 'hover:bg-[var(--surface-subtle)]'
                  } ${isBeingDragged ? 'scale-[0.98] opacity-35' : ''}`}
                  style={{
                    borderBottom: '1px solid var(--border-divider)',
                    boxShadow: dropLineShadow,
                  }}
                >
                  {isSelected ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1 bottom-1 left-0 w-[2.5px] rounded-full"
                      style={{ background: 'var(--accent)' }}
                    />
                  ) : null}

                  <GripVertical
                    className="-ml-1 hidden h-3 w-3 shrink-0 opacity-45 group-hover/row:inline-block"
                    style={{ color: 'var(--text-muted)' }}
                  />

                  {item.kind === 'todo' ? (
                    <button
                      type="button"
                      aria-label={item.done ? '取消完成' : '完成待办'}
                      aria-pressed={item.done}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleToggleDone(item.id);
                      }}
                      className="flex h-3.5 w-3.5 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border-[1.5px] transition-all hover:scale-105"
                      style={
                        item.done
                          ? {
                              background: 'var(--accent)',
                              borderColor: 'var(--accent)',
                              color: 'var(--on-accent)',
                            }
                          : {
                              background: 'transparent',
                              borderColor: PRIORITY_BORDER[item.priority],
                            }
                      }
                    >
                      {item.done ? <Check className="h-2.5 w-2.5 stroke-[3]" /> : null}
                    </button>
                  ) : (
                    <span
                      className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px]"
                      style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}
                    >
                      <StickyNote className="h-2.5 w-2.5" />
                    </span>
                  )}

                  <span
                    className={`min-w-0 flex-1 truncate text-[11.5px] leading-snug ${
                      item.kind === 'todo' && item.done ? 'line-through opacity-50' : ''
                    } ${isSelected ? 'font-medium' : ''}`}
                  >
                    {firstLine}
                  </span>

                  {item.detail?.trim() ? (
                    <FileText
                      className="h-2.5 w-2.5 shrink-0 opacity-45"
                      style={{ color: 'var(--text-muted)' }}
                    />
                  ) : null}

                  {subs.length > 0 ? (
                    <span
                      className="shrink-0 rounded px-1 py-px text-[9px] tabular-nums"
                      style={{
                        background:
                          subsDone === subs.length
                            ? 'var(--accent-soft)'
                            : 'var(--surface-subtle-hover)',
                        color: subsDone === subs.length ? 'var(--accent)' : 'var(--text-muted)',
                      }}
                    >
                      {subsDone}/{subs.length}
                    </span>
                  ) : null}

                  {item.pinned ? (
                    <Pin className="h-2.5 w-2.5 shrink-0" style={{ color: 'var(--accent)' }} />
                  ) : null}

                  <span
                    className="shrink-0 text-[10px] tabular-nums"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {formatShortTime(item.updatedAt || item.createdAt)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* 宽卡片右栏：与完整待办一致的详情与检查项预览/直改区 */}
      {isWideSplit && selectedItem ? (
        <div
          className="flex min-h-0 w-[44%] min-w-[176px] shrink-0 flex-col gap-1.5 pl-2.5"
          style={{ borderLeft: '1px solid var(--border-divider)' }}
        >
          <div className="flex shrink-0 items-center justify-between gap-1">
            <span
              className="truncate text-[11.5px] font-semibold"
              style={{ color: 'var(--text-primary)' }}
            >
              {selectedItem.content.split('\n')[0]}
            </span>
            <button
              type="button"
              onClick={() => void handleCyclePriority(selectedItem.id)}
              title="切换优先级"
              className="fluent-icon-btn shrink-0 cursor-pointer rounded p-0.5"
              style={{ color: PRIORITY_BORDER[selectedItem.priority] }}
            >
              <Flag className="h-3 w-3" />
            </button>
          </div>

          <textarea
            rows={2}
            value={detailDraft}
            onChange={(e) => setDetailDraft(e.target.value)}
            onBlur={() => void handleCommitDetail(selectedItem.id)}
            placeholder="添加补充说明…"
            className="desk-scroll w-full shrink-0 resize-none bg-transparent text-[11px] leading-relaxed focus:outline-none"
            style={{ color: 'var(--text-secondary)' }}
          />

          <div
            className="flex min-h-0 flex-1 flex-col gap-1 pt-1.5"
            style={{ borderTop: '1px solid var(--border-divider)' }}
          >
            <div className="flex shrink-0 items-center justify-between gap-1">
              <span
                className="text-[10px] font-semibold"
                style={{ color: 'var(--text-secondary)' }}
              >
                检查项
              </span>
              {selectedSubtasks.length > 0 ? (
                <div className="flex items-center gap-1">
                  <div
                    className="h-1 w-8 overflow-hidden rounded-full"
                    style={{ background: 'var(--surface-subtle-hover)' }}
                  >
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${subPct}%`, background: 'var(--accent)' }}
                    />
                  </div>
                  <span
                    className="text-[9.5px] tabular-nums"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {doneSubCount}/{selectedSubtasks.length}
                  </span>
                </div>
              ) : null}
            </div>

            {selectedSubtasks.length > 0 ? (
              <ul className="space-y-0.5">
                {selectedSubtasks.map((sub) => (
                  <li
                    key={sub.id}
                    className="group/sub flex items-center gap-1.5 rounded px-0.5 py-0.5 hover:bg-[var(--surface-subtle)]"
                  >
                    <button
                      type="button"
                      onClick={() => void handleToggleSubtask(selectedItem.id, sub.id)}
                      className="flex h-3 w-3 shrink-0 cursor-pointer items-center justify-center rounded-[3px] border-[1.5px]"
                      style={
                        sub.done
                          ? {
                              background: 'var(--accent)',
                              borderColor: 'var(--accent)',
                              color: 'var(--on-accent)',
                            }
                          : {
                              background: 'transparent',
                              borderColor: 'color-mix(in srgb, var(--text-muted) 65%, transparent)',
                            }
                      }
                    >
                      {sub.done ? <Check className="h-2 w-2 stroke-[3]" /> : null}
                    </button>
                    <span
                      className={`min-w-0 flex-1 truncate text-[10.5px] ${
                        sub.done ? 'line-through opacity-50' : ''
                      }`}
                    >
                      {sub.text}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRemoveSubtask(selectedItem.id, sub.id)}
                      aria-label="删除检查项"
                      className="fluent-icon-btn shrink-0 cursor-pointer rounded p-0.5 opacity-0 group-hover/sub:opacity-100 hover:!text-[var(--danger)]"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}

            <form
              onSubmit={(e) => void handleAddSubtask(e, selectedItem.id)}
              className="flex shrink-0 items-center gap-1 pt-0.5"
            >
              <Plus className="h-3 w-3 shrink-0" style={{ color: 'var(--accent)' }} />
              <input
                type="text"
                value={subtaskDraft}
                onChange={(e) => setSubtaskDraft(e.target.value)}
                placeholder="添加检查项…"
                className="min-w-0 flex-1 bg-transparent text-[10.5px] focus:outline-none"
                style={{ color: 'var(--text-primary)' }}
              />
            </form>
          </div>
        </div>
      ) : null}

      {draggingItem && ghostPos
        ? createPortal(
            <div
              className="pointer-events-none fixed z-50 flex max-w-[200px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 shadow-lg backdrop-blur-md"
              style={{
                left: Math.max(12, Math.min(window.innerWidth - 212, ghostPos.x - 40)),
                top: Math.max(12, Math.min(window.innerHeight - 44, ghostPos.y - 16)),
                background: 'var(--surface-panel-solid)',
                borderColor: 'var(--accent-ring)',
                color: 'var(--text-primary)',
              }}
            >
              <StickyNote
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: draggingItem.kind === 'note' ? 'var(--warning)' : 'var(--accent)' }}
              />
              <span className="truncate text-[11.5px] font-medium">{draggingItem.content}</span>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
});
