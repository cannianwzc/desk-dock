import {
  ArrowLeft,
  CalendarClock,
  Check,
  CheckSquare,
  Copy,
  Flag,
  Pin,
  PinOff,
  Plus,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, type KeyboardEvent, memo, useEffect, useRef, useState } from 'react';

import type { NoteItem, NotePriority } from '../types';

interface NoteDetailPaneProps {
  item: NoteItem | null;
  showBackButton?: boolean;
  onBack?: () => void;
  onToggleDone: (id: string) => void;
  onTogglePin: (id: string) => void;
  onToggleKind: (id: string) => void;
  onCyclePriority: (id: string) => void;
  onUpdateContent: (id: string, content: string) => Promise<boolean>;
  onUpdateDetail: (id: string, detail: string) => Promise<void>;
  onAddSubtask: (itemId: string, text: string) => Promise<boolean>;
  onToggleSubtask: (itemId: string, subtaskId: string) => void;
  onRemoveSubtask: (itemId: string, subtaskId: string) => void;
  onCopy: (item: NoteItem) => Promise<boolean>;
  onRemove: (id: string) => void;
}

const PRIORITY_STYLE: Record<NotePriority, { label: string; color: string; border: string }> = {
  normal: {
    label: '普通',
    color: 'var(--text-muted)',
    border: 'color-mix(in srgb, var(--text-muted) 68%, transparent)',
  },
  high: { label: '重要', color: 'var(--warning)', border: 'var(--warning)' },
  urgent: { label: '紧急', color: 'var(--danger)', border: 'var(--danger)' },
};

function formatFullTime(ts: number): string {
  if (!ts) return '刚刚';
  const d = new Date(ts);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return `今天 ${hh}:${mm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
}

export const NoteDetailPane = memo(function NoteDetailPane({
  item,
  showBackButton = false,
  onBack,
  onToggleDone,
  onTogglePin,
  onToggleKind,
  onCyclePriority,
  onUpdateContent,
  onUpdateDetail,
  onAddSubtask,
  onToggleSubtask,
  onRemoveSubtask,
  onCopy,
  onRemove,
}: NoteDetailPaneProps) {
  const [titleDraft, setTitleDraft] = useState(item?.content ?? '');
  const [detailDraft, setDetailDraft] = useState(item?.detail ?? '');
  const [subtaskDraft, setSubtaskDraft] = useState('');
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    setTitleDraft(item?.content ?? '');
    setDetailDraft(item?.detail ?? '');
    setSubtaskDraft('');
  }, [item?.id, item?.content, item?.detail]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== undefined) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  if (!item) {
    return (
      <aside className="dock-glass-pane flex min-h-0 flex-1 flex-col items-center justify-center rounded-xl border border-[var(--border-card)] bg-[var(--surface-card)] px-5 text-center">
        <CheckSquare className="mb-2 h-6 w-6 opacity-35" style={{ color: 'var(--accent)' }} />
        <p className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
          选择一条待办或便签
        </p>
        <p className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
          可在此编辑详细说明与检查项
        </p>
      </aside>
    );
  }

  const isTodo = item.kind === 'todo';
  const priorityInfo = PRIORITY_STYLE[item.priority];
  const subtasks = item.subtasks ?? [];
  const doneCount = subtasks.filter((s) => s.done).length;
  const progressPct = subtasks.length > 0 ? Math.round((doneCount / subtasks.length) * 100) : 0;

  const commitTitle = () => {
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setTitleDraft(item.content);
      return;
    }
    if (trimmed !== item.content) {
      void onUpdateContent(item.id, trimmed);
    }
  };

  const commitDetail = () => {
    if (detailDraft !== (item.detail ?? '')) {
      void onUpdateDetail(item.id, detailDraft);
    }
  };

  const handleTitleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      commitTitle();
      e.currentTarget.blur();
    }
  };

  const handleAddSubtaskSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const text = subtaskDraft.trim();
    if (!text) return;
    const ok = await onAddSubtask(item.id, text);
    if (ok) {
      setSubtaskDraft('');
    }
  };

  const handleCopyClick = async () => {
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
    <aside className="dock-glass-pane flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[var(--border-card)] bg-[var(--surface-card)]">
      {/* 顶部工具栏：对齐参考图右上角 */}
      <div
        className="flex shrink-0 items-center justify-between gap-2 px-3 py-2"
        style={{ borderBottom: '1px solid var(--border-divider)' }}
      >
        <div className="flex min-w-0 items-center gap-2">
          {showBackButton && onBack ? (
            <button
              type="button"
              onClick={onBack}
              aria-label="返回列表"
              className="fluent-icon-btn -ml-1 cursor-pointer rounded-md p-1"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
          ) : null}

          {isTodo ? (
            <button
              type="button"
              aria-label={item.done ? '标为未完成' : '标为已完成'}
              aria-pressed={item.done}
              onClick={() => onToggleDone(item.id)}
              className="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border-[1.5px] transition-all duration-150"
              style={
                item.done
                  ? {
                      background: 'var(--accent)',
                      borderColor: 'var(--accent)',
                      color: 'var(--on-accent)',
                    }
                  : {
                      background: 'transparent',
                      borderColor: priorityInfo.border,
                    }
              }
            >
              {item.done ? <Check className="h-2.5 w-2.5 stroke-[3]" /> : null}
            </button>
          ) : (
            <StickyNote className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--warning)' }} />
          )}

          <span
            className="inline-flex min-w-0 items-center gap-1 truncate text-[11px] font-medium"
            style={{ color: isTodo ? 'var(--accent)' : 'var(--warning)' }}
          >
            <CalendarClock className="h-3 w-3 shrink-0 opacity-85" />
            <span className="truncate">{formatFullTime(item.updatedAt || item.createdAt)}</span>
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => onCyclePriority(item.id)}
            title={`优先级：${priorityInfo.label}（点击切换）`}
            aria-label="切换优先级"
            className="fluent-icon-btn cursor-pointer rounded-md p-1"
            style={{ color: priorityInfo.color }}
          >
            <Flag className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onTogglePin(item.id)}
            title={item.pinned ? '取消置顶' : '置顶'}
            aria-label={item.pinned ? '取消置顶' : '置顶'}
            className="fluent-icon-btn cursor-pointer rounded-md p-1"
            style={item.pinned ? { color: 'var(--accent)' } : undefined}
          >
            {item.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => onRemove(item.id)}
            title="删除"
            aria-label="删除"
            className="fluent-icon-btn cursor-pointer rounded-md p-1 hover:!text-[var(--danger)]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 主体：标题、补充说明与检查项 */}
      <div className="desk-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
        <textarea
          rows={2}
          aria-label="标题"
          value={titleDraft}
          onChange={(e) => setTitleDraft(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={handleTitleKeyDown}
          placeholder="输入标题…"
          className={`w-full resize-none bg-transparent text-[14px] leading-snug font-semibold focus:outline-none ${
            isTodo && item.done ? 'line-through opacity-55' : ''
          }`}
          style={{ color: 'var(--text-primary)' }}
        />

        <textarea
          rows={4}
          aria-label="补充说明"
          value={detailDraft}
          onChange={(e) => setDetailDraft(e.target.value)}
          onBlur={commitDetail}
          placeholder="写点补充说明或步骤记录…"
          className="desk-scroll w-full resize-none rounded-lg bg-transparent text-[12px] leading-relaxed focus:outline-none"
          style={{ color: 'var(--text-secondary)' }}
        />

        {/* 检查项区域（对齐参考图右下角） */}
        <div className="space-y-2 pt-2.5" style={{ borderTop: '1px solid var(--border-divider)' }}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              检查项
            </span>
            {subtasks.length > 0 ? (
              <div className="flex items-center gap-1.5">
                <div
                  className="h-1 w-10 overflow-hidden rounded-full"
                  style={{ background: 'var(--surface-subtle-hover)' }}
                >
                  <div
                    className="h-full rounded-full transition-[width] duration-200"
                    style={{
                      width: `${progressPct}%`,
                      background: 'var(--accent)',
                    }}
                  />
                </div>
                <span className="text-[10.5px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  {doneCount}/{subtasks.length}
                </span>
              </div>
            ) : null}
          </div>

          {subtasks.length > 0 ? (
            <ul className="space-y-1">
              {subtasks.map((sub) => (
                <li
                  key={sub.id}
                  className="group/sub flex items-center gap-2 rounded-md px-1 py-1 transition-colors hover:bg-[var(--surface-subtle)]"
                >
                  <button
                    type="button"
                    aria-label={sub.done ? '取消完成检查项' : '完成检查项'}
                    aria-pressed={sub.done}
                    onClick={() => onToggleSubtask(item.id, sub.id)}
                    className="flex h-3.5 w-3.5 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border-[1.5px] transition-colors"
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
                    {sub.done ? <Check className="h-2.5 w-2.5 stroke-[3]" /> : null}
                  </button>
                  <span
                    className={`min-w-0 flex-1 text-[11.5px] leading-snug break-words ${
                      sub.done ? 'line-through opacity-50' : ''
                    }`}
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {sub.text}
                  </span>
                  <button
                    type="button"
                    aria-label="删除检查项"
                    onClick={() => onRemoveSubtask(item.id, sub.id)}
                    className="fluent-icon-btn shrink-0 cursor-pointer rounded p-0.5 opacity-0 transition-opacity group-hover/sub:opacity-100 hover:!text-[var(--danger)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          <form
            onSubmit={(e) => void handleAddSubtaskSubmit(e)}
            className="flex items-center gap-1.5 pt-0.5"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
            <input
              type="text"
              value={subtaskDraft}
              onChange={(e) => setSubtaskDraft(e.target.value)}
              placeholder="添加检查项…"
              className="min-w-0 flex-1 bg-transparent py-0.5 text-[11.5px] focus:outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
            {subtaskDraft.trim() ? (
              <button
                type="submit"
                className="fluent-pill shrink-0 cursor-pointer rounded-md px-2 py-0.5 text-[10.5px] font-medium"
                style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
              >
                添加
              </button>
            ) : null}
          </form>
        </div>
      </div>

      {/* 底部精简操作栏 */}
      <div
        className="flex shrink-0 items-center justify-between gap-2 px-3 py-1.5 text-[11px]"
        style={{
          borderTop: '1px solid var(--border-divider)',
          color: 'var(--text-muted)',
        }}
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void handleCopyClick()}
            title="复制全文与检查项"
            className="fluent-icon-btn inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px]"
            style={copied ? { color: 'var(--success)' } : undefined}
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => onToggleKind(item.id)}
          title="点击在待办与便签间切换"
          className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium"
          style={
            isTodo
              ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
              : { background: 'var(--warning-soft)', color: 'var(--warning)' }
          }
        >
          {isTodo ? <CheckSquare className="h-3 w-3" /> : <StickyNote className="h-3 w-3" />}
          <span>{isTodo ? '待办' : '便签'}</span>
        </button>
      </div>
    </aside>
  );
});
