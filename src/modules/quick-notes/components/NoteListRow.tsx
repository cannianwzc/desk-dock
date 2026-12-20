import { Check, FileText, GripVertical, Pin, StickyNote, Trash2 } from 'lucide-react';
import { memo, type PointerEvent as ReactPointerEvent } from 'react';

import type { NoteItem, NotePriority } from '../types';

interface NoteListRowProps {
  item: NoteItem;
  selected: boolean;
  sortEnabled?: boolean;
  dragging?: boolean;
  dropHighlight?: 'before' | 'after' | null;
  onSelect: (id: string) => void;
  onDragHandlePointerDown?: (e: ReactPointerEvent<HTMLElement>) => void;
  onToggleDone: (id: string) => void;
  onRemove: (id: string) => void;
}

const CHECKBOX_BORDER: Record<NotePriority, string> = {
  normal: 'color-mix(in srgb, var(--text-muted) 68%, transparent)',
  high: 'var(--warning)',
  urgent: 'var(--danger)',
};

const PRIORITY_TAG: Record<NotePriority, { label: string; color: string } | null> = {
  normal: null,
  high: { label: '重要', color: 'var(--warning)' },
  urgent: { label: '紧急', color: 'var(--danger)' },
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

export const NoteListRow = memo(function NoteListRow({
  item,
  selected,
  sortEnabled = false,
  dragging = false,
  dropHighlight = null,
  onSelect,
  onDragHandlePointerDown,
  onToggleDone,
  onRemove,
}: NoteListRowProps) {
  const isTodo = item.kind === 'todo';
  const priorityTag = PRIORITY_TAG[item.priority];
  const subtasks = item.subtasks ?? [];
  const doneSubtasks = subtasks.filter((s) => s.done).length;
  const firstLine = item.content.split('\n')[0] ?? item.content;
  const hasExtraDetail = Boolean(item.detail?.trim()) || item.content.includes('\n');

  return (
    <div
      role="option"
      aria-selected={selected}
      tabIndex={0}
      data-sort-id={sortEnabled ? item.id : undefined}
      onClick={() => onSelect(item.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(item.id);
        }
      }}
      className={`group relative flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors duration-150 select-none ${
        selected ? 'todo-row-selected' : 'hover:bg-[var(--surface-subtle)]'
      } ${dragging ? 'scale-[0.98] opacity-35' : ''}`}
      style={{
        borderBottom: '1px solid var(--border-divider)',
        boxShadow:
          dropHighlight === 'before'
            ? 'inset 0 2px 0 0 var(--accent)'
            : dropHighlight === 'after'
              ? 'inset 0 -2px 0 0 var(--accent)'
              : undefined,
      }}
    >
      {selected ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-full"
          style={{ background: 'var(--accent)' }}
        />
      ) : null}

      {sortEnabled ? (
        <span
          role="presentation"
          onPointerDown={(e) => {
            e.stopPropagation();
            onDragHandlePointerDown?.(e);
          }}
          onClick={(e) => e.stopPropagation()}
          title="按住拖动排序"
          className="-ml-1 hidden shrink-0 cursor-grab opacity-0 transition-opacity group-hover:inline-flex group-hover:opacity-60 hover:!opacity-100 active:cursor-grabbing"
          style={{ color: 'var(--text-muted)' }}
        >
          <GripVertical className="h-3.5 w-3.5" />
        </span>
      ) : null}

      {isTodo ? (
        <button
          type="button"
          aria-label={item.done ? '标为未完成' : '标为已完成'}
          aria-pressed={item.done}
          onClick={(e) => {
            e.stopPropagation();
            onToggleDone(item.id);
          }}
          className="flex h-[15px] w-[15px] shrink-0 cursor-pointer items-center justify-center rounded-[4px] border-[1.5px] transition-all duration-150 hover:scale-105"
          style={
            item.done
              ? {
                  background: 'var(--accent)',
                  borderColor: 'var(--accent)',
                  color: 'var(--on-accent)',
                }
              : {
                  background: 'transparent',
                  borderColor: CHECKBOX_BORDER[item.priority],
                }
          }
        >
          {item.done ? <Check className="h-2.5 w-2.5 stroke-[3]" /> : null}
        </button>
      ) : (
        <span
          className="flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[4px]"
          style={{
            background: 'var(--warning-soft)',
            color: 'var(--warning)',
          }}
          title="便签"
        >
          <StickyNote className="h-2.5 w-2.5" />
        </span>
      )}

      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <span
          className={`truncate text-[12px] leading-snug ${
            isTodo && item.done ? 'line-through opacity-50' : ''
          } ${selected ? 'font-medium' : ''}`}
          style={{ color: 'var(--text-primary)' }}
        >
          {firstLine}
        </span>

        {hasExtraDetail ? (
          <FileText
            className="h-3 w-3 shrink-0 opacity-45"
            style={{ color: 'var(--text-muted)' }}
          />
        ) : null}

        {subtasks.length > 0 ? (
          <span
            className="shrink-0 rounded px-1 py-px text-[9.5px] tabular-nums"
            style={{
              background:
                doneSubtasks === subtasks.length
                  ? 'var(--accent-soft)'
                  : 'var(--surface-subtle-hover)',
              color: doneSubtasks === subtasks.length ? 'var(--accent)' : 'var(--text-muted)',
            }}
          >
            {doneSubtasks}/{subtasks.length}
          </span>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-1.5 text-[10.5px]">
        {item.pinned ? (
          <Pin className="h-2.5 w-2.5 shrink-0" style={{ color: 'var(--accent)' }} />
        ) : null}

        {priorityTag ? (
          <span className="shrink-0 font-medium" style={{ color: priorityTag.color }}>
            {priorityTag.label}
          </span>
        ) : !isTodo ? (
          <span className="shrink-0 opacity-80" style={{ color: 'var(--warning)' }}>
            便签
          </span>
        ) : null}

        <span
          className="shrink-0 tabular-nums transition-opacity group-hover:opacity-0"
          style={{ color: selected ? 'var(--text-secondary)' : 'var(--text-muted)' }}
        >
          {formatShortTime(item.updatedAt || item.createdAt)}
        </span>

        <button
          type="button"
          aria-label="删除"
          title="删除"
          onClick={(e) => {
            e.stopPropagation();
            onRemove(item.id);
          }}
          className="fluent-icon-btn absolute right-1.5 cursor-pointer rounded-md p-1 opacity-0 transition-opacity group-hover:opacity-100 hover:!text-[var(--danger)]"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
});
