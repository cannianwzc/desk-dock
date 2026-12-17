import { CheckCircle2, Circle, GripVertical, Pin, Plus, StickyNote } from 'lucide-react';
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

interface StoredNoteItem {
  id: string;
  kind: 'todo' | 'note';
  content: string;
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

export const TodosWidget = memo(function TodosWidget({
  mode,
  size,
  acquireDragLock,
  notify,
}: WidgetComponentProps) {
  const { values } = useWidgetSettings('todos');
  const displayMode: ViewFilter =
    values.displayMode === 'todo' || values.displayMode === 'note' ? values.displayMode : 'all';
  const defaultAddKind: 'todo' | 'note' = values.defaultAddKind === 'note' ? 'note' : 'todo';
  const showCompleted = Boolean(values.showCompleted);
  const configuredMax = typeof values.maxItems === 'number' ? values.maxItems : 6;

  const [items, setItems] = useState<StoredNoteItem[]>([]);
  const [draft, setDraft] = useState('');
  const [addKind, setAddKind] = useState<'todo' | 'note'>(defaultAddKind);
  const [quickFilter, setQuickFilter] = useState<ViewFilter>('all');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');
  const listRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    setAddKind(defaultAddKind);
  }, [defaultAddKind]);

  useEffect(() => {
    setQuickFilter(displayMode);
  }, [displayMode]);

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

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (activeFilter === 'todo' && item.kind !== 'todo') return false;
      if (activeFilter === 'note' && item.kind !== 'note') return false;
      if (item.kind === 'todo' && item.done && !showCompleted) return false;
      return true;
    });
  }, [activeFilter, items, showCompleted]);

  const todoCount = useMemo(
    () => items.filter((item) => item.kind === 'todo' && (showCompleted || !item.done)).length,
    [items, showCompleted],
  );
  const noteCount = useMemo(() => items.filter((item) => item.kind === 'note').length, [items]);

  const limit =
    mode === 'desktop'
      ? Math.max(configuredMax, 6)
      : size === 'full'
        ? configuredMax
        : Math.min(configuredMax, 5);
  const shown = filteredItems.slice(0, limit);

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
      disabled: editingNoteId !== null,
      onDrop: (fromId, toId, placement) => {
        void handleReorderItems(fromId, toId, placement);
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
    // 便签模式：回车直接换行，Ctrl/Cmd + Enter 保存
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void commitQuickAdd();
    }
  };

  const beginEditNote = (item: StoredNoteItem) => {
    setEditingNoteId(item.id);
    setEditingDraft(item.content);
  };

  const commitEditNote = async (id: string) => {
    const trimmed = editingDraft.trim();
    if (!trimmed) {
      setEditingNoteId(null);
      return;
    }
    const now = Date.now();
    const next = items.map((item) =>
      item.id === id ? { ...item, content: trimmed.slice(0, 8000), updatedAt: now } : item,
    );
    setEditingNoteId(null);
    if (await persistNext(next)) {
      notify('已更新便签内容', 'success');
    }
  };

  const handleEditNoteKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>, id: string) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      setEditingNoteId(null);
      return;
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void commitEditNote(id);
    }
  };

  const emptyText =
    activeFilter === 'note'
      ? '暂无便签，切到「便签」即可多行输入保存'
      : activeFilter === 'todo'
        ? '暂无未完成待办'
        : '暂无待办与便签';

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {displayMode === 'all' ? (
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'all', label: `全部 ${todoCount + noteCount}` },
              { id: 'todo', label: `待办 ${todoCount}` },
              { id: 'note', label: `便签 ${noteCount}` },
            ] as const
          ).map((tab) => {
            const active = quickFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setQuickFilter(tab.id)}
                className="fluent-pill cursor-pointer rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                style={
                  active
                    ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                    : { background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }
                }
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {addKind === 'note' ? (
        <form
          onSubmit={handleQuickAdd}
          className="flex flex-col gap-1.5 rounded-xl p-2"
          style={{
            background: 'rgba(245, 158, 11, 0.09)',
            border: '1px solid rgba(245, 158, 11, 0.34)',
          }}
        >
          <textarea
            rows={3}
            aria-label="快速添加多行便签"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleNoteDraftKeyDown}
            placeholder="写一张便签…（回车直接换行，Ctrl+Enter 保存）"
            className="desk-scroll min-h-[68px] max-h-36 w-full resize-none bg-transparent text-[11.5px] leading-relaxed focus:outline-none"
            style={{ color: 'var(--text-primary)' }}
          />
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setAddKind('todo')}
                title="点击切换为新建待办"
                className="fluent-pill shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}
              >
                便签 ⇄
              </button>
              <span className="text-[9.5px]" style={{ color: 'var(--text-muted)' }}>
                回车换行 · Ctrl+Enter 保存
              </span>
            </div>
            <button
              type="submit"
              disabled={!draft.trim()}
              className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-lg px-2 py-0.5 text-[10.5px] font-medium text-white disabled:cursor-default disabled:opacity-40"
              style={{ background: '#d97706' }}
            >
              <Plus className="h-3 w-3" />
              保存
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleQuickAdd} className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setAddKind('note')}
            title="当前新增待办（点击切换为多行便签）"
            className="fluent-pill shrink-0 cursor-pointer rounded-lg px-1.5 py-1 text-[10px] font-medium"
            style={{ background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }}
          >
            待办
          </button>
          <input
            type="text"
            aria-label="快速添加待办"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="快速添加待办，回车即存…"
            className="min-w-0 flex-1 rounded-lg px-2 py-1 text-[11px] focus:outline-none"
            style={{
              background: 'var(--surface-input)',
              border: '1px solid var(--border-card)',
              color: 'var(--text-primary)',
            }}
          />
          <button
            type="submit"
            aria-label="添加待办"
            disabled={!draft.trim()}
            className="fluent-pill flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-lg text-white disabled:cursor-default disabled:opacity-40"
            style={{ background: 'var(--accent)' }}
          >
            <Plus className="h-3 w-3" />
          </button>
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
        <ul ref={listRef} className="space-y-1.5">
          {shown.map((item) => {
            const isBeingDragged = draggingId === item.id;
            const isSortHover = hoverTargetId === item.id && draggingId !== item.id;
            const dropLineShadow = isSortHover
              ? hoverPlacement === 'before'
                ? 'inset 0 3px 0 0 var(--accent)'
                : 'inset 0 -3px 0 0 var(--accent)'
              : undefined;

            if (item.kind === 'note') {
              const isEditingThis = editingNoteId === item.id;
              return (
                <li
                  key={item.id}
                  data-sort-id={item.id}
                  className={`flex min-h-[86px] flex-col overflow-hidden rounded-xl transition-all duration-150 ${
                    isBeingDragged ? 'scale-[0.98] opacity-35' : ''
                  }`}
                  style={{
                    background: 'rgba(245, 158, 11, 0.09)',
                    border: isSortHover
                      ? '1px solid var(--accent)'
                      : '1px solid rgba(245, 158, 11, 0.3)',
                    boxShadow: dropLineShadow,
                  }}
                >
                  <div
                    onPointerDown={!isEditingThis ? startSortPointer(item.id) : undefined}
                    title={
                      mode === 'dashboard'
                        ? '按住顶栏上下拖动排序，拖到其他应用卡片可投递'
                        : '按住顶栏上下拖动排序'
                    }
                    className={`flex items-center justify-between gap-1.5 px-2 py-1 select-none ${
                      !isEditingThis ? 'cursor-grab active:cursor-grabbing' : ''
                    }`}
                    style={{
                      background: 'rgba(245, 158, 11, 0.13)',
                      borderBottom: '1px solid rgba(245, 158, 11, 0.16)',
                    }}
                  >
                    <div className="flex items-center gap-1">
                      {!isEditingThis ? (
                        <GripVertical
                          className="h-3 w-3 opacity-60"
                          style={{ color: 'var(--warning)' }}
                        />
                      ) : null}
                      <StickyNote
                        className="h-3 w-3 shrink-0"
                        style={{ color: 'var(--warning)' }}
                      />
                      <span
                        className="text-[10px] font-semibold"
                        style={{ color: 'var(--warning)' }}
                      >
                        便签
                      </span>
                    </div>
                    {item.pinned ? (
                      <Pin className="h-3 w-3 shrink-0" style={{ color: 'var(--accent)' }} />
                    ) : null}
                  </div>

                  <div className="flex flex-1 flex-col p-2">
                    {isEditingThis ? (
                      <div className="space-y-1.5">
                        <textarea
                          autoFocus
                          rows={4}
                          aria-label="编辑便签"
                          value={editingDraft}
                          onChange={(e) => setEditingDraft(e.target.value)}
                          onKeyDown={(e) => handleEditNoteKeyDown(e, item.id)}
                          className="desk-scroll min-h-[76px] w-full resize-none rounded-lg p-1.5 text-[11.5px] leading-relaxed focus:outline-none"
                          style={{
                            background: 'var(--surface-input)',
                            border: '1px solid rgba(245, 158, 11, 0.5)',
                            color: 'var(--text-primary)',
                          }}
                        />
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[9.5px]" style={{ color: 'var(--text-muted)' }}>
                            回车换行 · Ctrl+Enter 保存
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setEditingNoteId(null)}
                              className="fluent-pill cursor-pointer rounded-md px-1.5 py-0.5 text-[10px]"
                              style={{
                                background: 'var(--surface-subtle)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              onClick={() => void commitEditNote(item.id)}
                              className="fluent-pill cursor-pointer rounded-md px-1.5 py-0.5 text-[10px] font-medium text-white"
                              style={{ background: '#d97706' }}
                            >
                              保存
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div
                        onClick={() => beginEditNote(item)}
                        title="点击即可直接多行编辑（回车换行）"
                        className="line-clamp-5 flex-1 cursor-text text-[11.5px] leading-relaxed break-words whitespace-pre-wrap"
                      >
                        {item.content}
                      </div>
                    )}
                  </div>
                </li>
              );
            }

            return (
              <li
                key={item.id}
                data-sort-id={item.id}
                onPointerDown={startSortPointer(item.id)}
                title={
                  mode === 'dashboard'
                    ? '按住上下拖动排序，拖到其他应用卡片可投递'
                    : '按住上下拖动排序'
                }
                className={`flex cursor-grab items-start gap-1.5 rounded-lg px-1.5 py-1 transition-all duration-150 select-none hover:bg-black/[0.03] active:cursor-grabbing dark:hover:bg-white/[0.05] ${
                  isBeingDragged ? 'scale-[0.98] opacity-35' : ''
                }`}
                style={
                  isSortHover
                    ? {
                        boxShadow: dropLineShadow,
                        background: 'var(--accent-soft)',
                      }
                    : undefined
                }
              >
                <button
                  type="button"
                  aria-label={item.done ? '取消完成' : '完成待办'}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => void handleToggleDone(item.id)}
                  className="mt-0.5 shrink-0 cursor-pointer transition-transform hover:scale-110"
                  style={{
                    color:
                      item.priority === 'urgent'
                        ? 'var(--danger)'
                        : item.priority === 'high'
                          ? 'var(--warning)'
                          : 'var(--text-muted)',
                  }}
                >
                  {item.done ? (
                    <CheckCircle2 className="h-3.5 w-3.5" style={{ color: 'var(--success)' }} />
                  ) : (
                    <Circle className="h-3.5 w-3.5" />
                  )}
                </button>
                <span
                  className={`line-clamp-1 min-w-0 flex-1 text-[11.5px] leading-snug ${
                    item.done ? 'line-through opacity-55' : ''
                  }`}
                >
                  {item.content}
                </span>
                {item.pinned ? (
                  <Pin
                    className="mt-0.5 h-3 w-3 shrink-0 opacity-75"
                    style={{ color: 'var(--accent)' }}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {filteredItems.length > shown.length ? (
        <p className="text-right text-[10px]" style={{ color: 'var(--text-muted)' }}>
          还有 {filteredItems.length - shown.length} 条记录
        </p>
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
