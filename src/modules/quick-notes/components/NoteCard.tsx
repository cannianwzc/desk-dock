import {
  Check,
  CheckCircle2,
  Circle,
  Copy,
  Flag,
  GripVertical,
  Pencil,
  Pin,
  PinOff,
  StickyNote,
  X,
} from 'lucide-react';
import {
  type KeyboardEvent,
  memo,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';

import type { NoteItem, NotePriority } from '../types';

interface NoteCardProps {
  item: NoteItem;
  sortEnabled?: boolean;
  dragging?: boolean;
  dropHighlight?: 'before' | 'after' | null;
  onDragHandlePointerDown?: (e: ReactPointerEvent<HTMLElement>) => void;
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
  sortEnabled = false,
  dragging = false,
  dropHighlight = null,
  onDragHandlePointerDown,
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
  const isNote = !isTodo;
  const badge = PRIORITY_BADGE[item.priority];
  const lineCount = item.content.split('\n').length;
  const isLong = isNote
    ? item.content.length > 260 || lineCount > 7
    : item.content.length > 180 || lineCount > 4;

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
    if (e.nativeEvent.isComposing) {
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setEditing(false);
      setEditDraft(item.content);
      return;
    }
    if (isNote) {
      // 便签编辑：Enter 正常换行，Ctrl/Cmd + Enter 保存
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void commitEdit();
      }
      return;
    }
    // 待办编辑：Enter 保存，Shift+Enter 换行
    if (e.key === 'Enter' && !e.shiftKey) {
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

  // 便签：独立暖色便签卡片样式，正常便签卡片尺寸，回车直接换行
  if (isNote) {
    return (
      <article
        data-sort-id={sortEnabled ? item.id : undefined}
        className={`fluent-card fluent-card-item group relative flex min-h-[124px] flex-col justify-between overflow-hidden rounded-2xl text-left transition-all duration-150 ${
          dragging ? 'scale-[0.98] opacity-35' : ''
        }`}
        style={{
          background: 'rgba(245, 158, 11, 0.085)',
          borderColor: dropHighlight
            ? 'var(--accent)'
            : item.pinned
              ? 'var(--accent-ring)'
              : item.priority === 'urgent'
                ? 'var(--danger)'
                : 'rgba(245, 158, 11, 0.3)',
          boxShadow:
            dropHighlight === 'before'
              ? 'inset 0 3px 0 0 var(--accent)'
              : dropHighlight === 'after'
                ? 'inset 0 -3px 0 0 var(--accent)'
                : undefined,
        }}
      >
        <div
          className="flex items-center justify-between gap-2 px-2.5 py-1.5"
          style={{
            background: 'rgba(245, 158, 11, 0.12)',
            borderBottom: '1px solid rgba(245, 158, 11, 0.16)',
          }}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            {sortEnabled && !editing ? (
              <span
                role="presentation"
                onPointerDown={onDragHandlePointerDown}
                title="按住拖拉拽调整顺序"
                className="shrink-0 cursor-grab opacity-45 transition-opacity select-none hover:opacity-90 active:cursor-grabbing"
                style={{ color: 'var(--warning)' }}
              >
                <GripVertical className="h-3.5 w-3.5" />
              </span>
            ) : null}
            <StickyNote className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--warning)' }} />
            <span className="text-[11px] font-semibold" style={{ color: 'var(--warning)' }}>
              便签
            </span>
            {item.pinned ? (
              <span
                className="rounded px-1 py-px text-[9.5px] font-medium"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                置顶
              </span>
            ) : null}
            {badge ? (
              <button
                type="button"
                onClick={() => onCyclePriority(item.id)}
                title="点击切换优先级"
                className="cursor-pointer rounded px-1 py-px text-[9.5px] font-medium"
                style={{ background: badge.bg, color: badge.color }}
              >
                {badge.label}
              </button>
            ) : null}
          </div>

          {!editing ? (
            <div className="fluent-fade-actions flex shrink-0 items-center gap-0.5">
              {!badge ? (
                <button
                  type="button"
                  aria-label="标记优先级"
                  title="切换优先级"
                  onClick={() => onCyclePriority(item.id)}
                  className="fluent-icon-btn cursor-pointer rounded-md p-1"
                >
                  <Flag className="h-3 w-3" />
                </button>
              ) : null}
              <button
                type="button"
                aria-label={copied ? '已复制' : '复制便签'}
                title={copied ? '已复制' : '复制便签'}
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
                aria-label="编辑便签"
                title="编辑便签"
                onClick={beginEdit}
                className="fluent-icon-btn cursor-pointer rounded-md p-1"
              >
                <Pencil className="h-3 w-3" />
              </button>
              <button
                type="button"
                aria-label={item.pinned ? '取消置顶' : '置顶便签'}
                title={item.pinned ? '取消置顶' : '置顶'}
                onClick={() => onTogglePin(item.id)}
                className="fluent-icon-btn cursor-pointer rounded-md p-1"
                style={item.pinned ? { color: 'var(--accent)' } : undefined}
              >
                {item.pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
              </button>
              <button
                type="button"
                aria-label="删除便签"
                title="删除"
                onClick={() => onRemove(item.id)}
                className="fluent-icon-btn cursor-pointer rounded-md p-1"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ) : null}
        </div>

        <div className="flex flex-1 flex-col justify-between gap-2 p-2.5">
          {editing ? (
            <div className="space-y-1.5">
              <textarea
                autoFocus
                rows={5}
                aria-label="编辑便签内容"
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                onKeyDown={handleEditKeyDown}
                placeholder="回车直接换行，Ctrl+Enter 保存…"
                className="desk-scroll min-h-[104px] w-full resize-none rounded-lg p-2 text-xs leading-relaxed focus:outline-none"
                style={{
                  background: 'var(--surface-input)',
                  border: '1px solid rgba(245, 158, 11, 0.5)',
                  color: 'var(--text-primary)',
                }}
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  回车换行 · Ctrl+Enter 保存
                </span>
                <div className="flex items-center gap-1">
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
                    style={{ background: '#d97706' }}
                  >
                    保存
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div
                onClick={beginEdit}
                title="点击即可直接编辑（支持回车换行）"
                className={`cursor-text text-[12.5px] leading-relaxed break-words whitespace-pre-wrap ${
                  isLong && !expandedText ? 'line-clamp-6' : ''
                }`}
              >
                {item.content}
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  {formatCompactTime(item.updatedAt)}
                </span>
                {isLong ? (
                  <button
                    type="button"
                    onClick={() => setExpandedText((v) => !v)}
                    className="cursor-pointer text-[10.5px] font-medium hover:underline"
                    style={{ color: 'var(--warning)' }}
                  >
                    {expandedText ? '收起全文' : '展开全文'}
                  </button>
                ) : null}
              </div>
            </>
          )}
        </div>
      </article>
    );
  }

  // 待办：简洁清单卡片样式
  return (
    <article
      data-sort-id={sortEnabled ? item.id : undefined}
      className={`fluent-card fluent-card-item group relative flex flex-col gap-1.5 rounded-xl px-2.5 py-2 text-left transition-all duration-150 ${
        dragging ? 'scale-[0.98] opacity-35' : item.done ? 'opacity-65' : ''
      }`}
      style={
        dropHighlight
          ? {
              borderColor: 'var(--accent)',
              boxShadow:
                dropHighlight === 'before'
                  ? 'inset 0 3px 0 0 var(--accent)'
                  : 'inset 0 -3px 0 0 var(--accent)',
            }
          : item.pinned
            ? { borderColor: 'var(--accent-ring)' }
            : item.priority === 'urgent' && !item.done
              ? { borderColor: 'var(--danger)' }
              : undefined
      }
    >
      <div className="flex items-start gap-1.5">
        {sortEnabled && !editing ? (
          <span
            role="presentation"
            onPointerDown={onDragHandlePointerDown}
            title="按住拖拉拽调整顺序"
            className="mt-0.5 shrink-0 cursor-grab opacity-25 transition-opacity select-none group-hover:opacity-75 active:cursor-grabbing"
            style={{ color: 'var(--text-muted)' }}
          >
            <GripVertical className="h-3.5 w-3.5" />
          </span>
        ) : null}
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

        <div className="min-w-0 flex-1">
          {editing ? (
            <div className="space-y-1.5">
              <textarea
                autoFocus
                rows={3}
                aria-label="编辑待办内容"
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
