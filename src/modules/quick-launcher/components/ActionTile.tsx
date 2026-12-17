import {
  Activity,
  Calculator,
  Check,
  FileText,
  FolderOpen,
  Globe,
  Lock,
  Pencil,
  Pin,
  PinOff,
  Scissors,
  Settings,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import { type KeyboardEvent, memo, type PointerEvent as ReactPointerEvent } from 'react';

import { ACCENT_GRADIENTS } from '../constants';
import type { QuickActionItem } from '../types';

interface ActionTileProps {
  item: QuickActionItem;
  justExecuted: boolean;
  sortEnabled?: boolean;
  dragging?: boolean;
  dropHighlight?: 'before' | 'after' | null;
  onDragPointerDown?: (e: ReactPointerEvent<HTMLElement>) => void;
  onRun: (item: QuickActionItem) => void;
  onEdit: (item: QuickActionItem) => void;
  onTogglePin: (id: string) => void;
  onRemove: (id: string) => void;
}

function renderActionIcon(item: QuickActionItem) {
  const cls = 'h-4 w-4';
  if (item.kind === 'url') {
    return <Globe className={cls} />;
  }
  if (item.kind === 'app') {
    return <FolderOpen className={cls} />;
  }
  switch (item.target) {
    case 'lock-screen':
      return <Lock className={cls} />;
    case 'snip-screen':
      return <Scissors className={cls} />;
    case 'open-calc':
      return <Calculator className={cls} />;
    case 'open-notepad':
      return <FileText className={cls} />;
    case 'open-explorer':
      return <FolderOpen className={cls} />;
    case 'open-settings':
      return <Settings className={cls} />;
    case 'open-taskmgr':
      return <Activity className={cls} />;
    case 'open-terminal':
      return <Terminal className={cls} />;
    default:
      return <Zap className={cls} />;
  }
}

export const ActionTile = memo(function ActionTile({
  item,
  justExecuted,
  sortEnabled = false,
  dragging = false,
  dropHighlight = null,
  onDragPointerDown,
  onRun,
  onEdit,
  onTogglePin,
  onRemove,
}: ActionTileProps) {
  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) {
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onRun(item);
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      data-sort-id={sortEnabled ? item.id : undefined}
      onPointerDown={sortEnabled ? onDragPointerDown : undefined}
      onClick={sortEnabled ? undefined : () => onRun(item)}
      onKeyDown={handleKeyDown}
      title={`点击启动「${item.name}」${sortEnabled ? ' · 按住拖拉拽可排序' : ''}\n${item.target}`}
      className={`fluent-card fluent-card-item group relative flex cursor-pointer flex-col justify-between gap-2 rounded-xl p-2.5 text-left transition-all duration-150 select-none ${
        dragging ? 'scale-[0.97] opacity-35' : ''
      }`}
      style={
        dropHighlight
          ? {
              borderColor: 'var(--accent)',
              boxShadow:
                dropHighlight === 'before'
                  ? 'inset 3px 0 0 0 var(--accent)'
                  : 'inset -3px 0 0 0 var(--accent)',
            }
          : justExecuted
            ? { borderColor: 'var(--success)' }
            : item.pinned
              ? { borderColor: 'var(--accent-ring)' }
              : undefined
      }
    >
      <div className="flex items-start justify-between gap-1.5">
        <div
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white shadow-xs transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-108"
          style={{ background: ACCENT_GRADIENTS[item.accent] }}
        >
          {justExecuted ? <Check className="h-4 w-4" /> : renderActionIcon(item)}
        </div>

        <div
          className="fluent-fade-actions flex shrink-0 items-center gap-0.5"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            aria-label="编辑快捷指令"
            title="编辑"
            onClick={(e) => {
              e.stopPropagation();
              onEdit(item);
            }}
            className="fluent-icon-btn cursor-pointer rounded-md p-1"
            style={{ background: 'var(--surface-card-hover)' }}
          >
            <Pencil className="h-2.5 w-2.5" />
          </button>
          <button
            type="button"
            aria-label={item.pinned ? '取消置顶' : '置顶'}
            title={item.pinned ? '取消置顶' : '置顶'}
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin(item.id);
            }}
            className="fluent-icon-btn cursor-pointer rounded-md p-1"
            style={{
              background: 'var(--surface-card-hover)',
              color: item.pinned ? 'var(--accent)' : undefined,
            }}
          >
            {item.pinned ? <PinOff className="h-2.5 w-2.5" /> : <Pin className="h-2.5 w-2.5" />}
          </button>
          <button
            type="button"
            aria-label="删除快捷指令"
            title="删除"
            onClick={(e) => {
              e.stopPropagation();
              onRemove(item.id);
            }}
            className="fluent-icon-btn cursor-pointer rounded-md p-1"
            style={{ background: 'var(--surface-card-hover)' }}
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </div>
      </div>

      <div className="min-w-0">
        <div className="flex items-center gap-1">
          <span className="truncate text-[12px] font-semibold">{item.name}</span>
          {item.pinned ? (
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ background: 'var(--accent)' }}
              title="已置顶"
            />
          ) : null}
        </div>
        <p className="mt-0.5 truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
          {item.subtitle}
        </p>
      </div>
    </div>
  );
});
