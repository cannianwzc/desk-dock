import { Check, Copy, ExternalLink, Image as ImageIcon, Link2, Pin, PinOff, X } from 'lucide-react';
import { type KeyboardEvent, memo } from 'react';

import type { ClipboardEntry, ClipboardPreviewsStatus, FeedbackBadge } from '../types';
import { getLineCount } from '../utils/textMeta';
import { RelativeTime } from './RelativeTime';
import { startCrossAppDrag } from '@/utils/dragTransferBus';

interface ClipboardEntryCardProps {
  entry: ClipboardEntry;
  previewDataUrl?: string;
  previewsStatus: ClipboardPreviewsStatus;
  activeFeedback: FeedbackBadge['kind'] | null;
  isVisible: boolean;
  onAcquireDragLock?: () => () => void;
  onPaste: (entry: ClipboardEntry) => void;
  onCopy: (entry: ClipboardEntry) => void;
  onOpenLink: (entry: ClipboardEntry) => void;
  onTogglePin: (entryId: string) => void;
  onRemove: (entryId: string) => void;
}

const MAX_RENDERED_TEXT_CHARS = 500;

export const ClipboardEntryCard = memo(function ClipboardEntryCard({
  entry,
  previewDataUrl,
  previewsStatus,
  activeFeedback,
  isVisible,
  onAcquireDragLock,
  onPaste,
  onCopy,
  onOpenLink,
  onTogglePin,
  onRemove,
}: ClipboardEntryCardProps) {
  const isImage = entry.kind === 'image';
  const lineCount = isImage ? 1 : getLineCount(entry.text);
  const charCount = entry.text.length;
  const displayText =
    !isImage && charCount > MAX_RENDERED_TEXT_CHARS
      ? entry.text.slice(0, MAX_RENDERED_TEXT_CHARS)
      : entry.text;

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) {
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onPaste(entry);
    }
  };

  const missingPreviewLabel =
    previewsStatus === 'error'
      ? '图片预览加载失败'
      : previewsStatus === 'loaded'
        ? '图片缓存已失效'
        : '图片预览加载中…';

  const canDragOut = !isImage && entry.text.trim().length > 0;
  const isUrlEntry = Boolean(entry.isUrl || /^https?:\/\/\S+$/i.test(entry.text.trim()));

  return (
    <div
      role="button"
      tabIndex={0}
      onPointerDown={
        canDragOut
          ? (e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              startCrossAppDrag({
                payload: {
                  kind: isUrlEntry ? 'url' : 'text',
                  sourceApp: 'clipboard-history',
                  title: entry.text.trim().replace(/\s+/g, ' ').slice(0, 32),
                  value: entry.text,
                },
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                acquireDragLock: onAcquireDragLock,
                onClickFallback: () => onPaste(entry),
              });
            }
          : undefined
      }
      onClick={canDragOut ? undefined : () => onPaste(entry)}
      onKeyDown={handleKeyDown}
      title={
        isImage
          ? '点击直接粘贴原图到当前窗口'
          : '点击直接粘贴 · 拖到左侧栏图标可投递到待办便签或快捷指令'
      }
      className="fluent-card fluent-card-item group relative flex cursor-pointer flex-col gap-1.5 rounded-xl px-3 py-2.5 text-left select-none"
      style={
        activeFeedback
          ? { borderColor: 'var(--success)' }
          : entry.pinned
            ? { borderColor: 'var(--accent-ring)' }
            : undefined
      }
    >
      {isImage ? (
        <div
          className="flex max-h-28 w-full items-center justify-center overflow-hidden rounded-lg p-1"
          style={{ background: 'var(--surface-subtle)' }}
        >
          {previewDataUrl ? (
            <img
              src={previewDataUrl}
              alt={entry.text}
              draggable={false}
              loading="lazy"
              decoding="async"
              className="max-h-26 max-w-full rounded-md object-contain transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.02]"
            />
          ) : (
            <div
              className="flex h-16 items-center gap-1.5 text-xs"
              style={{ color: 'var(--text-muted)' }}
            >
              <ImageIcon className="h-4 w-4" />
              <span>{missingPreviewLabel}</span>
            </div>
          )}
        </div>
      ) : (
        <p className="line-clamp-3 text-[12.5px] leading-relaxed break-all whitespace-pre-wrap">
          {displayText}
        </p>
      )}

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <div
          className="flex min-w-0 items-center gap-1.5 text-[10.5px]"
          style={{ color: 'var(--text-muted)' }}
        >
          {activeFeedback ? (
            <span
              className="inline-flex items-center gap-0.5 font-medium"
              style={{ color: 'var(--success)' }}
            >
              <Check className="h-3 w-3" />
              {activeFeedback === 'pasted' ? '已粘贴' : '已复制'}
            </span>
          ) : (
            <RelativeTime timestampMs={entry.capturedAt} paused={!isVisible} />
          )}

          {entry.pinned ? (
            <span
              className="rounded px-1 py-px text-[10px] font-medium"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              已固定
            </span>
          ) : null}

          {isImage ? (
            <span
              className="inline-flex items-center gap-0.5 rounded px-1 py-px text-[10px] font-medium"
              style={{ background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }}
            >
              <ImageIcon className="h-2.5 w-2.5" />
              {entry.imageWidth && entry.imageHeight
                ? `${entry.imageWidth}×${entry.imageHeight}`
                : '图片'}
            </span>
          ) : entry.isUrl ? (
            <span
              className="inline-flex items-center gap-0.5 rounded px-1 py-px text-[10px] font-medium"
              style={{ background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }}
            >
              <Link2 className="h-2.5 w-2.5" />
              链接
            </span>
          ) : lineCount > 1 ? (
            <span>{lineCount} 行</span>
          ) : (
            <span>{charCount} 字</span>
          )}
        </div>

        <div
          className="flex shrink-0 items-center gap-0.5"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            aria-label={isImage ? '仅复制图片到剪贴板' : '仅复制到剪贴板'}
            title={isImage ? '仅复制图片到剪贴板' : '仅复制到剪贴板'}
            onClick={(e) => {
              e.stopPropagation();
              onCopy(entry);
            }}
            className="fluent-pill fluent-icon-btn inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px]"
            style={{ background: 'var(--surface-subtle)' }}
          >
            <Copy className="h-3 w-3" />
            <span>复制</span>
          </button>

          <div className="fluent-fade-actions flex items-center gap-0.5">
            {entry.isUrl ? (
              <button
                type="button"
                aria-label="在浏览器中打开链接"
                title="在浏览器中打开链接"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenLink(entry);
                }}
                className="fluent-icon-btn cursor-pointer rounded-md p-1"
              >
                <ExternalLink className="h-3 w-3" />
              </button>
            ) : null}

            <button
              type="button"
              aria-label={entry.pinned ? '取消固定' : '固定到顶部'}
              title={entry.pinned ? '取消固定' : '固定到顶部'}
              onClick={(e) => {
                e.stopPropagation();
                onTogglePin(entry.id);
              }}
              className="fluent-icon-btn cursor-pointer rounded-md p-1"
              style={entry.pinned ? { color: 'var(--accent)' } : undefined}
            >
              {entry.pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
            </button>

            <button
              type="button"
              aria-label="删除记录"
              title="删除记录"
              onClick={(e) => {
                e.stopPropagation();
                onRemove(entry.id);
              }}
              className="fluent-icon-btn cursor-pointer rounded-md p-1"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
