import { CheckCircle2, Circle, Plus } from 'lucide-react';
import { type FormEvent, memo, useCallback, useEffect, useMemo, useState } from 'react';

import { storageBridge } from '@/bridge/storageBridge';
import type { WidgetComponentProps } from '@/types/widget';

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

const NOTES_MODULE_ID = 'quick-notes';
const EMPTY_NOTES: StoredNotesData = { version: 1, items: [] };
const PRIORITY_WEIGHT = { urgent: 2, high: 1, normal: 0 } as const;

function sortNotes(items: StoredNoteItem[]): StoredNoteItem[] {
  return [...items].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (!a.done && a.priority !== b.priority) {
      return PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
    }
    return b.updatedAt - a.updatedAt;
  });
}

export const TodosWidget = memo(function TodosWidget({ mode, size, notify }: WidgetComponentProps) {
  const [items, setItems] = useState<StoredNoteItem[]>([]);
  const [draft, setDraft] = useState('');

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

  const limit = mode === 'desktop' ? 7 : size === 'full' ? 5 : 3;
  const activeTodos = useMemo(
    () => items.filter((item) => item.kind === 'todo' && !item.done),
    [items],
  );
  const shown = activeTodos.slice(0, limit);

  const handleToggleDone = async (id: string) => {
    const now = Date.now();
    const next = sortNotes(
      items.map((item) => (item.id === id ? { ...item, done: !item.done, updatedAt: now } : item)),
    );
    setItems(next);
    try {
      await storageBridge.saveModule<StoredNotesData>(NOTES_MODULE_ID, { version: 1, items: next });
      notify('已完成 1 条待办', 'success');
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
      id: `todo_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'todo',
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
    } catch {
      void reload();
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5">
      <form onSubmit={(e) => void handleQuickAdd(e)} className="flex items-center gap-1">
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

      {shown.length === 0 ? (
        <div
          className="flex flex-1 items-center justify-center rounded-lg py-3 text-[11px]"
          style={{ color: 'var(--text-muted)' }}
        >
          今日暂无未完成待办
        </div>
      ) : (
        <ul className="space-y-1">
          {shown.map((item) => (
            <li
              key={item.id}
              className="flex items-start gap-1.5 rounded-lg px-1.5 py-1 transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.05]"
            >
              <button
                type="button"
                aria-label="完成待办"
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
              <span className="line-clamp-1 min-w-0 flex-1 text-[11.5px] leading-snug">
                {item.content}
              </span>
            </li>
          ))}
        </ul>
      )}

      {activeTodos.length > shown.length ? (
        <p className="text-right text-[10px]" style={{ color: 'var(--text-muted)' }}>
          还有 {activeTodos.length - shown.length} 项待办
        </p>
      ) : null}
    </div>
  );
});
