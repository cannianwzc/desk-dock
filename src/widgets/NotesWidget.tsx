import { Check, Copy, GripVertical, Pin, PinOff, Plus, StickyNote, Trash2 } from 'lucide-react';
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
import { systemBridge } from '@/bridge/systemBridge';
import type { WidgetComponentProps } from '@/types/widget';
import { finishExternalCrossAppDrag, updateExternalCrossAppDrag } from '@/utils/dragTransferBus';
import { type DropPlacement, moveItemById, usePointerGridSort } from '@/utils/usePointerGridSort';
import { useWidgetSettings } from './useWidgetSettings';

interface StoredNoteEntry {
  id: string;
  kind: 'todo' | 'note';
  content: string;
  detail?: string;
  subtasks?: { id: string; text: string; done: boolean }[];
  done: boolean;
  pinned: boolean;
  priority: 'normal' | 'high' | 'urgent';
  createdAt: number;
  updatedAt: number;
}

interface StoredNotesData {
  version: 1;
  items: StoredNoteEntry[];
}

const NOTES_MODULE_ID = 'quick-notes';
const EMPTY_NOTES: StoredNotesData = { version: 1, items: [] };

export const NotesWidget = memo(function NotesWidget({
  mode,
  size,
  instanceConfig,
  acquireDragLock,
  notify,
}: WidgetComponentProps) {
  const { values } = useWidgetSettings('notes', instanceConfig);
  const scope = values.scope === 'pinned' ? 'pinned' : 'all';
  const showComposer = values.showComposer !== false;
  const configuredMax = typeof values.maxItems === 'number' ? values.maxItems : 6;

  const [items, setItems] = useState<StoredNoteEntry[]>([]);
  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const copyTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== undefined) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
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
        if (!disposed) void reload();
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

  const notes = useMemo(() => {
    return items.filter((item) => {
      if (item.kind !== 'note') return false;
      if (scope === 'pinned' && !item.pinned) return false;
      return true;
    });
  }, [items, scope]);

  const limit =
    mode === 'desktop'
      ? Math.max(configuredMax, 6)
      : size === 'full'
        ? configuredMax
        : Math.min(configuredMax, 4);
  const shown = notes.slice(0, limit);

  const persistNext = useCallback(
    async (next: StoredNoteEntry[]) => {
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

  const handleReorder = useCallback(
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
      return {
        kind: /^https?:\/\/\S+$/i.test(target.content.trim())
          ? ('url' as const)
          : ('text' as const),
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
      disabled: editingId !== null,
      onDrop: (fromId, toId, placement) => {
        void handleReorder(fromId, toId, placement);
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

  const commitAdd = async () => {
    const content = draft.trim();
    if (!content) return;
    const now = Date.now();
    const created: StoredNoteEntry = {
      id: `note_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'note',
      content: content.slice(0, 8000),
      done: false,
      pinned: scope === 'pinned',
      priority: 'normal',
      createdAt: now,
      updatedAt: now,
    };
    const firstUnpinned = items.findIndex((it) => !it.pinned);
    const next = [...items];
    if (created.pinned || firstUnpinned < 0) next.unshift(created);
    else next.splice(firstUnpinned, 0, created);

    setDraft('');
    if (await persistNext(next.slice(0, 200))) {
      notify('已保存 1 张便签', 'success');
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void commitAdd();
  };

  const handleDraftKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void commitAdd();
    }
  };

  const handleTogglePin = async (id: string) => {
    const next = items.map((it) => (it.id === id ? { ...it, pinned: !it.pinned } : it));
    await persistNext(next);
  };

  const handleRemove = async (id: string) => {
    await persistNext(items.filter((it) => it.id !== id));
  };

  const handleCopy = async (item: StoredNoteEntry) => {
    try {
      await systemBridge.writeClipboardText(item.content);
      setCopiedId(item.id);
      if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1200);
      notify('已复制便签内容', 'success');
    } catch {
      notify('复制失败', 'error');
    }
  };

  const commitEdit = async (id: string) => {
    const trimmed = editingDraft.trim();
    setEditingId(null);
    if (!trimmed) return;
    const now = Date.now();
    const next = items.map((it) =>
      it.id === id ? { ...it, content: trimmed.slice(0, 8000), updatedAt: now } : it,
    );
    await persistNext(next);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5">
      {showComposer ? (
        <form
          onSubmit={handleSubmit}
          className="flex shrink-0 flex-col gap-1 rounded-lg p-1.5"
          style={{
            background: 'var(--warning-soft)',
            border: '1px solid var(--warning-ring)',
          }}
        >
          <textarea
            rows={2}
            aria-label="写一张便签"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleDraftKeyDown}
            placeholder="随手记一笔…（Ctrl+Enter 保存）"
            className="desk-scroll max-h-24 w-full resize-none bg-transparent text-[11px] leading-relaxed focus:outline-none"
            style={{ color: 'var(--text-primary)' }}
          />
          {draft.trim() ? (
            <div className="flex items-center justify-end">
              <button
                type="submit"
                className="fluent-pill inline-flex cursor-pointer items-center gap-0.5 rounded px-2 py-0.5 text-[10px] font-medium"
                style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
              >
                <Plus className="h-2.5 w-2.5" />
                保存便签
              </button>
            </div>
          ) : null}
        </form>
      ) : null}

      {shown.length === 0 ? (
        <div
          className="flex flex-1 items-center justify-center rounded-lg py-3 text-[11px]"
          style={{ color: 'var(--text-muted)' }}
        >
          {scope === 'pinned' ? '暂无已置顶便签' : '暂无便签，在上方输入即可记录'}
        </div>
      ) : (
        <ul ref={listRef} className="space-y-1.5">
          {shown.map((item) => {
            const isEditing = editingId === item.id;
            const isBeingDragged = draggingId === item.id;
            const isSortHover = hoverTargetId === item.id && draggingId !== item.id;
            return (
              <li
                key={item.id}
                data-sort-id={item.id}
                className={`group/note flex flex-col overflow-hidden rounded-lg border transition-all duration-150 ${
                  isBeingDragged ? 'scale-[0.98] opacity-35' : ''
                }`}
                style={{
                  background: 'var(--warning-soft)',
                  borderColor: isSortHover ? 'var(--accent)' : 'var(--warning-ring)',
                  boxShadow: isSortHover
                    ? hoverPlacement === 'before'
                      ? 'inset 0 2px 0 0 var(--accent)'
                      : 'inset 0 -2px 0 0 var(--accent)'
                    : undefined,
                }}
              >
                <div
                  onPointerDown={!isEditing ? startSortPointer(item.id) : undefined}
                  className="flex cursor-grab items-center justify-between gap-1 px-2 py-1 select-none active:cursor-grabbing"
                  style={{ borderBottom: '1px solid var(--border-divider)' }}
                >
                  <div className="flex items-center gap-1">
                    <GripVertical
                      className="h-3 w-3 opacity-55"
                      style={{ color: 'var(--warning)' }}
                    />
                    <StickyNote className="h-3 w-3" style={{ color: 'var(--warning)' }} />
                    {item.pinned ? (
                      <Pin className="h-2.5 w-2.5" style={{ color: 'var(--accent)' }} />
                    ) : null}
                  </div>
                  <div
                    className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover/note:opacity-100"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => void handleCopy(item)}
                      title="复制便签"
                      className="fluent-icon-btn cursor-pointer rounded p-0.5"
                    >
                      {copiedId === item.id ? (
                        <Check className="h-2.5 w-2.5" style={{ color: 'var(--success)' }} />
                      ) : (
                        <Copy className="h-2.5 w-2.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTogglePin(item.id)}
                      title={item.pinned ? '取消置顶' : '置顶便签'}
                      className="fluent-icon-btn cursor-pointer rounded p-0.5"
                    >
                      {item.pinned ? (
                        <PinOff className="h-2.5 w-2.5" style={{ color: 'var(--accent)' }} />
                      ) : (
                        <Pin className="h-2.5 w-2.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRemove(item.id)}
                      title="删除便签"
                      className="fluent-icon-btn cursor-pointer rounded p-0.5 hover:!text-[var(--danger)]"
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                    </button>
                  </div>
                </div>

                <div className="px-2 py-1.5">
                  {isEditing ? (
                    <div className="space-y-1">
                      <textarea
                        rows={3}
                        autoFocus
                        value={editingDraft}
                        onChange={(e) => setEditingDraft(e.target.value)}
                        onBlur={() => void commitEdit(item.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setEditingId(null);
                          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                            e.preventDefault();
                            void commitEdit(item.id);
                          }
                        }}
                        className="desk-scroll w-full resize-none rounded bg-transparent text-[11px] leading-relaxed focus:outline-none"
                        style={{ color: 'var(--text-primary)' }}
                      />
                    </div>
                  ) : (
                    <p
                      onDoubleClick={() => {
                        setEditingId(item.id);
                        setEditingDraft(item.content);
                      }}
                      title="双击编辑便签"
                      className="line-clamp-4 cursor-text text-[11.5px] leading-relaxed break-words whitespace-pre-wrap"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {item.content}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {draggingItem && ghostPos
        ? createPortal(
            <div
              className="pointer-events-none fixed z-50 flex max-w-[200px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 shadow-lg backdrop-blur-md"
              style={{
                left: Math.max(12, Math.min(window.innerWidth - 212, ghostPos.x - 40)),
                top: Math.max(12, Math.min(window.innerHeight - 44, ghostPos.y - 16)),
                background: 'var(--surface-panel-solid)',
                borderColor: 'var(--warning-ring)',
                color: 'var(--text-primary)',
              }}
            >
              <StickyNote className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--warning)' }} />
              <span className="truncate text-[11.5px] font-medium">{draggingItem.content}</span>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
});
