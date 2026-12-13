import {
  Check,
  CheckCircle2,
  Circle,
  Copy,
  Flag,
  Pencil,
  Pin,
  PinOff,
  StickyNote,
  X,
} from 'lucide-react';
import { type KeyboardEvent, memo, useEffect, useRef, useState } from 'react';

import type { NoteItem, NotePriority } from '../types';

interface NoteCardProps {
  item: NoteItem;
  onToggleDone: (id: string) => void;
  onTogglePin: (id: string) => void;
  onCyclePriority: (id: string) => void;
  onUpdateContent: (id: string, content: string) => Promise<boolean>;
  onCopy: (item: NoteItem) => Promise<boolean>;
  onRemove: (id: string) => void;
}

const PRIORITY_BADGE: Record<NotePriority, { label: string; color: string; bg: string } | null> = {
  normal: null,
  high: { label: '重要', color: 'var(--warning)', bg: 'var(--warning-soft)' },
  urgent: { label: '紧急', color: 'var(--danger)', bg: 'var(--danger-soft)' },
};

function formatCompactTime(ts: number): string {
  if (!ts) {
    return '';
  }
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (sameDay) {
    return `${hh}:${mm}`;
  }
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

export const NoteCard = memo(function NoteCard({
  item,
  onToggleDone,
  onTogglePin,
  onCyclePriority,
  onUpdateContent,
  onCopy,
  onRemove,
}: NoteCardProps) {
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(item.content);
  const [expandedText, setExpandedText] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== undefined) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const isTodo = item.kind === 'todo';
  const badge = PRIORITY_BADGE[item.priority];
  const isLong = item.content.length > 180 || item.content.split('\n').length > 4;

  const beginEdit = () => {
    setEditDraft(item.content);
    setEditing(true);
  };

  const commitEdit = async () => {
    const trimmed = editDraft.trim();
    if (!trimmed) {
      setEditing(false);
      return;
    }
    const ok = await onUpdateContent(item.id, trimmed);
    if (ok) {
      setEditing(false);
    }
  };

  const handleEditKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setEditing(false);
      setEditDraft(item.content);
    } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void commitEdit();
    }
  };

  const handleCopy = async () => {
    const ok = await onCopy(item);
    if (ok) {
      setCopied(true);
      if (copiedTimerRef.current !== undefined) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copiedTimerRef.current = undefined;
      }, 1400);
    }
  };

  return (
    <article
      className={`fluent-card fluent-card-item group relative flex flex-col gap-1.5 rounded-xl px-2.5 py-2 text-left ${
        item.done ? 'opacity-65' : ''
      }`}
      style={
        item.pinned
          ? { borderColor: 'var(--accent-ring)' }
          : item.priority === 'urgent' && !item.done
            ? { borderColor: 'var(--danger)' }
            : undefined
      }
    >
      <div className="flex items-start gap-2">
        {isTodo ? (
          <button
            type="button"
            aria-label={item.done ? '标记为未完成' : '标记为已完成'}
            title={item.done ? '取消完成' : '标记完成'}
            onClick={() => onToggleDone(item.id)}
            className="mt-0.5 shrink-0 cursor-pointer rounded-full transition-transform duration-150 hover:scale-110"
            style={{ color: item.done ? 'var(--success)' : 'var(--text-muted)' }}
          >
            {item.done ? <CheckCircle2 className="h-4 w-4" /> : <Circle className="h-4 w-4" />}
          </button>
        ) : (
          <span
            aria-hidden="true"
            className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-md"
            style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}
          >
            <StickyNote className="h-3 w-3" />
          </span>
        )}

        <div className="min-w-0 flex-1">
          {editing ? (
            <div className="space-y-1.5">
              <textarea
                autoFocus
                rows={3}
                aria-label="编辑内容"
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                onKeyDown={handleEditKeyDown}
                className="desk-scroll w-full resize-none rounded-lg p-1.5 text-xs leading-relaxed focus:outline-none"
                style={{
                  background: 'var(--surface-input)',
                  border: '1px solid var(--accent-ring)',
                  color: 'var(--text-primary)',
                }}
              />
              <div className="flex items-center justify-end gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    setEditDraft(item.content);
                  }}
                  className="fluent-pill cursor-pointer rounded-md px-2 py-0.5 text-[10.5px]"
                  style={{ background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }}
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void commitEdit()}
                  className="fluent-pill cursor-pointer rounded-md px-2 py-0.5 text-[10.5px] font-medium text-white"
                  style={{ background: 'var(--accent)' }}
                >
                  保存
                </button>
              </div>
            </div>
          ) : (
            <>
              <p
                onDoubleClick={beginEdit}
                title="双击快速编辑"
                className={`text-[12.5px] leading-relaxed break-words whitespace-pre-wrap ${
                  item.done ? 'line-through' : ''
                } ${isLong && !expandedText ? 'line-clamp-4' : ''}`}
              >
                {item.content}
              </p>
              {isLong ? (
                <button
                  type="button"
                  onClick={() => setExpandedText((v) => !v)}
                  className="mt-0.5 cursor-pointer text-[10.5px] font-medium hover:underline"
                  style={{ color: 'var(--accent)' }}
                >
                  {expandedText ? '收起全文' : '展开全文'}
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>

      {!editing ? (
        <div className="flex items-center justify-between gap-2 pl-6">
          <div
            className="flex min-w-0 items-center gap-1.5 text-[10px]"
            style={{ color: 'var(--text-muted)' }}
          >
            <span>{formatCompactTime(item.updatedAt)}</span>
            {item.pinned ? (
              <span
                className="rounded px-1 py-px font-medium"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                已置顶
              </span>
            ) : null}
            {badge ? (
              <button
                type="button"
                onClick={() => onCyclePriority(item.id)}
                title="点击切换优先级"
                className="cursor-pointer rounded px-1 py-px font-medium"
                style={{ background: badge.bg, color: badge.color }}
              >
                {badge.label}
              </button>
            ) : null}
          </div>

          <div className="fluent-fade-actions flex shrink-0 items-center gap-0.5">
            {!badge ? (
              <button
                type="button"
                aria-label="标记优先级"
                title="切换优先级（普通/重要/紧急）"
                onClick={() => onCyclePriority(item.id)}
                className="fluent-icon-btn cursor-pointer rounded-md p-1"
              >
                <Flag className="h-3 w-3" />
              </button>
            ) : null}
            <button
              type="button"
              aria-label={copied ? '已复制' : '复制内容'}
              title={copied ? '已复制' : '复制内容'}
              onClick={() => void handleCopy()}
              className="fluent-icon-btn cursor-pointer rounded-md p-1"
            >
              {copied ? (
                <Check className="h-3 w-3" style={{ color: 'var(--success)' }} />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
            <button
              type="button"
              aria-label="编辑内容"
              title="编辑内容"
              onClick={beginEdit}
              className="fluent-icon-btn cursor-pointer rounded-md p-1"
            >
              <Pencil className="h-3 w-3" />
            </button>
            <button
              type="button"
              aria-label={item.pinned ? '取消置顶' : '置顶'}
              title={item.pinned ? '取消置顶' : '置顶'}
              onClick={() => onTogglePin(item.id)}
              className="fluent-icon-btn cursor-pointer rounded-md p-1"
              style={item.pinned ? { color: 'var(--accent)' } : undefined}
            >
              {item.pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
            </button>
            <button
              type="button"
              aria-label="删除"
              title="删除"
              onClick={() => onRemove(item.id)}
              className="fluent-icon-btn cursor-pointer rounded-md p-1"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      ) : null}
    </article>
  );
});
