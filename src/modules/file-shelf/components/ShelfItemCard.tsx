import {
  AlertTriangle,
  Check,
  Copy,
  FileArchive,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  Package,
  Presentation,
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

import type { ShelfItem, ShelfViewMode } from '../types';
import {
  type FileKindCategory,
  formatBytes,
  resolveFileVisual,
  shortenParentPath,
} from '../utils/fileKind';

interface ShelfItemCardProps {
  item: ShelfItem;
  viewMode: ShelfViewMode;
  iconDataUrl?: string;
  missing: boolean;
  isDragging: boolean;
  dropInsertSide: 'before' | 'after' | null;
  onStartPointerDrag: (e: ReactPointerEvent<HTMLDivElement>, item: ShelfItem) => void;
  onOpen: (item: ShelfItem) => void;
  onReveal: (item: ShelfItem) => void;
  onCopyPath: (path: string) => Promise<boolean>;
  onRemove: (itemId: string) => void;
}

function renderFallbackIcon(category: FileKindCategory, large: boolean) {
  const iconClass = large ? 'h-5 w-5 shrink-0' : 'h-4 w-4 shrink-0';
  switch (category) {
    case 'folder':
      return <Folder className={iconClass} />;
    case 'spreadsheet':
      return <FileSpreadsheet className={iconClass} />;
    case 'presentation':
      return <Presentation className={iconClass} />;
    case 'image':
      return <FileImage className={iconClass} />;
    case 'archive':
      return <FileArchive className={iconClass} />;
    case 'code':
      return <FileCode2 className={iconClass} />;
    case 'app':
      return <Package className={iconClass} />;
    default:
      return <FileText className={iconClass} />;
  }
}

export const ShelfItemCard = memo(function ShelfItemCard({
  item,
  viewMode,
  iconDataUrl,
  missing,
  isDragging,
  dropInsertSide,
  onStartPointerDrag,
  onOpen,
  onReveal,
  onCopyPath,
  onRemove,
}: ShelfItemCardProps) {
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | undefined>(undefined);
  const visual = resolveFileVisual(item.isDir, item.extension);
  const sizeText = item.isDir ? '文件夹' : formatBytes(item.sizeBytes);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== undefined) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const handleCopyPath = async () => {
    const ok = await onCopyPath(item.path);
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

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) {
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen(item);
    }
  };

  const isDropTarget = dropInsertSide !== null;
  const dragBorderStyle = isDropTarget
    ? {
        borderColor: 'var(--accent)',
        boxShadow: '0 0 0 2px var(--accent-soft)',
      }
    : missing
      ? { borderColor: 'var(--warning)' }
      : undefined;

  if (viewMode === 'grid') {
    return (
      <div
        role="button"
        tabIndex={0}
        data-shelf-item-id={item.id}
        onPointerDown={(e) => onStartPointerDrag(e, item)}
        onDragStart={(e) => e.preventDefault()}
        onKeyDown={handleKeyDown}
        title={`${item.name}（点击打开 · 按住可拖动排序或拖入上方分组）\n${item.path}`}
        className={`fluent-card group relative flex touch-none flex-col items-center rounded-xl p-2.5 text-center select-none ${
          isDragging ? 'scale-95 cursor-grabbing opacity-35' : 'cursor-pointer'
        } ${isDropTarget ? 'scale-[1.03]' : ''}`}
        style={dragBorderStyle}
      >
        {dropInsertSide === 'before' ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-2 bottom-2 -left-1.5 w-[3px] rounded-full"
            style={{ background: 'var(--accent)' }}
          />
        ) : null}
        {dropInsertSide === 'after' ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-2 -right-1.5 bottom-2 w-[3px] rounded-full"
            style={{ background: 'var(--accent)' }}
          />
        ) : null}

        <div
          data-card-action="true"
          className="fluent-fade-actions absolute top-1 right-1 flex items-center gap-0.5"
        >
          <button
            type="button"
            aria-label="定位所在文件夹"
            title="定位所在文件夹"
            onClick={(e) => {
              e.stopPropagation();
              onReveal(item);
            }}
            className="fluent-icon-btn cursor-pointer rounded-md p-1"
            style={{ background: 'var(--surface-card-hover)' }}
          >
            <FolderOpen className="h-3 w-3" />
          </button>
          <button
            type="button"
            aria-label="移出收纳盒"
            title="移出收纳盒（不删原文件）"
            onClick={(e) => {
              e.stopPropagation();
              onRemove(item.id);
            }}
            className="fluent-icon-btn cursor-pointer rounded-md p-1"
            style={{ background: 'var(--surface-card-hover)' }}
          >
            <X className="h-3 w-3" />
          </button>
        </div>

        <div className="flex w-full flex-col items-center gap-1.5 pt-1">
          <div className="relative flex h-10 w-10 items-center justify-center rounded-xl">
            {iconDataUrl ? (
              <img
                src={iconDataUrl}
                alt=""
                draggable={false}
                className="h-8 w-8 object-contain drop-shadow-xs transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-110"
              />
            ) : (
              <div
                className={`flex h-9 w-9 items-center justify-center rounded-xl transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-110 ${visual.accentClass}`}
              >
                {renderFallbackIcon(visual.category, true)}
              </div>
            )}
            {missing ? (
              <span
                title="原文件可能已被移动或删除"
                className="absolute -right-1 -bottom-1 flex h-4 w-4 items-center justify-center rounded-full"
                style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}
              >
                <AlertTriangle className="h-2.5 w-2.5" />
              </span>
            ) : null}
          </div>

          <span className="line-clamp-2 w-full text-[11px] leading-snug font-medium break-all">
            {item.name}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      data-shelf-item-id={item.id}
      onPointerDown={(e) => onStartPointerDrag(e, item)}
      onDragStart={(e) => e.preventDefault()}
      onKeyDown={handleKeyDown}
      title={`打开 ${item.name}（按住可拖动排序或拖入上方分组）\n${item.path}`}
      className={`fluent-card group relative flex touch-none items-center gap-2.5 rounded-xl px-2.5 py-2 select-none ${
        isDragging ? 'scale-[0.98] cursor-grabbing opacity-35' : 'cursor-pointer'
      }`}
      style={dragBorderStyle}
    >
      {dropInsertSide === 'before' ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-1 right-3 left-3 h-[2.5px] rounded-full"
          style={{ background: 'var(--accent)' }}
        />
      ) : null}
      {dropInsertSide === 'after' ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-3 -bottom-1 left-3 h-[2.5px] rounded-full"
          style={{ background: 'var(--accent)' }}
        />
      ) : null}

      <div className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg">
          {iconDataUrl ? (
            <img
              src={iconDataUrl}
              alt=""
              draggable={false}
              className="h-7 w-7 object-contain drop-shadow-xs transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-108"
            />
          ) : (
            <div
              className={`flex h-8 w-8 items-center justify-center rounded-lg transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-108 ${visual.accentClass}`}
            >
              {renderFallbackIcon(visual.category, false)}
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[12.5px] font-medium">{item.name}</span>
            {missing ? (
              <span
                title="原文件可能已被移动或删除"
                className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-medium"
                style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}
              >
                <AlertTriangle className="h-2.5 w-2.5" />
                失效
              </span>
            ) : null}
          </div>
          <div
            className="mt-0.5 flex items-center gap-1.5 text-[11px]"
            style={{ color: 'var(--text-muted)' }}
          >
            {sizeText ? <span className="shrink-0">{sizeText}</span> : null}
            <span className="truncate">{shortenParentPath(item.path)}</span>
          </div>
        </div>
      </div>

      <div
        data-card-action="true"
        className="fluent-fade-actions flex shrink-0 items-center gap-0.5"
      >
        <button
          type="button"
          aria-label="在资源管理器中定位"
          title="在资源管理器中定位"
          onClick={(e) => {
            e.stopPropagation();
            onReveal(item);
          }}
          className="fluent-icon-btn cursor-pointer rounded-lg p-1.5"
        >
          <FolderOpen className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label={copied ? '已复制路径' : '复制路径'}
          title={copied ? '已复制路径' : '复制路径'}
          onClick={(e) => {
            e.stopPropagation();
            void handleCopyPath();
          }}
          className="fluent-icon-btn cursor-pointer rounded-lg p-1.5"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5" style={{ color: 'var(--success)' }} />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </button>
        <button
          type="button"
          aria-label="移出收纳盒"
          title="移出收纳盒（不删除原文件）"
          onClick={(e) => {
            e.stopPropagation();
            onRemove(item.id);
          }}
          className="fluent-icon-btn cursor-pointer rounded-lg p-1.5"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
});
