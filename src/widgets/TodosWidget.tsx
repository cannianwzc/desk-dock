import { CheckCircle2, Circle, Pin, Plus, StickyNote } from 'lucide-react';
import { type FormEvent, memo, useCallback, useEffect, useMemo, useState } from 'react';

import { storageBridge } from '@/bridge/storageBridge';
import type { WidgetComponentProps } from '@/types/widget';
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
const PRIORITY_WEIGHT = { urgent: 2, high: 1, normal: 0 } as const;

function sortNotes(items: StoredNoteItem[]): StoredNoteItem[] {
  return [...items].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.kind === 'todo' && b.kind === 'todo' && a.done !== b.done) {
      return a.done ? 1 : -1;
    }
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (!a.done && a.priority !== b.priority) {
      return PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
    }
    return b.updatedAt - a.updatedAt;
  });
}

export const TodosWidget = memo(function TodosWidget({
  mode,
  size,
  onOpenModule,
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
      setItems(sortNotes(list));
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

  const handleToggleDone = async (id: string) => {
    const target = items.find((i) => i.id === id);
    const now = Date.now();
    const next = sortNotes(
      items.map((item) => (item.id === id ? { ...item, done: !item.done, updatedAt: now } : item)),
    );
    setItems(next);
    try {
      await storageBridge.saveModule<StoredNotesData>(NOTES_MODULE_ID, { version: 1, items: next });
      notify(target?.done ? '已恢复为待办' : '已完成 1 条待办', 'success');
    } catch {
      void reload();
    }
  };

  const handleQuickAdd = async (e: FormEvent) => {
    e.preventDefault();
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
    const next = sortNotes([created, ...items]).slice(0, 200);
    setItems(next);
    setDraft('');
    try {
      await storageBridge.saveModule<StoredNotesData>(NOTES_MODULE_ID, { version: 1, items: next });
      notify(addKind === 'note' ? '已新增 1 条便签' : '已新增 1 条待办', 'success');
    } catch {
      void reload();
    }
  };

  const emptyText =
    activeFilter === 'note'
      ? '暂无便签，可直接输入随手记'
      : activeFilter === 'todo'
        ? '暂无未完成待办'
        : '暂无待办与便签';

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5">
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

      <form onSubmit={(e) => void handleQuickAdd(e)} className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => setAddKind((prev) => (prev === 'todo' ? 'note' : 'todo'))}
          title={
            addKind === 'todo' ? '当前新增待办（点击切换为便签）' : '当前新增便签（点击切换为待办）'
          }
          className="fluent-pill shrink-0 cursor-pointer rounded-lg px-1.5 py-1 text-[10px] font-medium"
          style={
            addKind === 'note'
              ? { background: 'var(--warning-soft)', color: 'var(--warning)' }
              : { background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }
          }
        >
          {addKind === 'note' ? '便签' : '待办'}
        </button>
        <input
          type="text"
          aria-label={addKind === 'note' ? '快速添加便签' : '快速添加待办'}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={addKind === 'note' ? '随手记一条便签，回车即存…' : '快速添加待办，回车即存…'}
          className="min-w-0 flex-1 rounded-lg px-2 py-1 text-[11px] focus:outline-none"
          style={{
            background: 'var(--surface-input)',
            border: '1px solid var(--border-card)',
            color: 'var(--text-primary)',
          }}
        />
        <button
          type="submit"
          aria-label={addKind === 'note' ? '添加便签' : '添加待办'}
          disabled={!draft.trim()}
          className="fluent-pill flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-lg text-white disabled:cursor-default disabled:opacity-40"
          style={{ background: 'var(--accent)' }}
        >
          <Plus className="h-3 w-3" />
        </button>
      </form>

      {shown.length === 0 ? (
        <div
          className="flex flex-1 items-center justify-center rounded-lg py-3 text-[11px]"
          style={{ color: 'var(--text-muted)' }}
        >
          {emptyText}
        </div>
      ) : (
        <ul className="space-y-1">
          {shown.map((item) =>
            item.kind === 'note' ? (
              <li
                key={item.id}
                onClick={() => onOpenModule?.(NOTES_MODULE_ID)}
                title="点击在待办便签中查看或编辑"
                className="flex cursor-pointer items-start gap-1.5 rounded-lg px-1.5 py-1 transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.06]"
                style={{ background: 'var(--surface-subtle)' }}
              >
                <StickyNote
                  className="mt-0.5 h-3.5 w-3.5 shrink-0"
                  style={{ color: 'var(--warning)' }}
                />
                <span className="line-clamp-2 min-w-0 flex-1 text-[11.5px] leading-snug">
                  {item.content}
                </span>
                {item.pinned ? (
                  <Pin
                    className="mt-0.5 h-3 w-3 shrink-0 opacity-75"
                    style={{ color: 'var(--accent)' }}
                  />
                ) : null}
              </li>
            ) : (
              <li
                key={item.id}
                className="flex items-start gap-1.5 rounded-lg px-1.5 py-1 transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.05]"
              >
                <button
                  type="button"
                  aria-label={item.done ? '取消完成' : '完成待办'}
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
            ),
          )}
        </ul>
      )}

      {filteredItems.length > shown.length ? (
        <p className="text-right text-[10px]" style={{ color: 'var(--text-muted)' }}>
          还有 {filteredItems.length - shown.length} 条记录
        </p>
      ) : null}
    </div>
  );
});
