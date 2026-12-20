import { ArrowDownToLine, FileText, Globe, Type } from 'lucide-react';
import { createPortal } from 'react-dom';

import { describeDropAction } from '@/types/drag';
import { useDragTransferState } from '@/utils/dragTransferBus';

/**
 * 全局跨应用内容拖拽浮层：
 * 当用户从任意卡片拖出文本/网址/文件时，跟随指针显示载荷摘要与当前悬停目标的投递提示。
 */
export function DragTransferOverlay() {
  const { active, payload, x, y, hoveredApp } = useDragTransferState();
  if (!active || !payload) {
    return null;
  }

  const KindIcon = payload.kind === 'url' ? Globe : payload.kind === 'file' ? FileText : Type;
  const actionLabel = hoveredApp ? describeDropAction(hoveredApp, payload) : null;

  return createPortal(
    <div
      className="pointer-events-none fixed z-50 flex max-w-[230px] flex-col gap-1 rounded-xl border px-2.5 py-1.5 shadow-xl backdrop-blur-md"
      style={{
        left: Math.max(10, Math.min(window.innerWidth - 236, x + 12)),
        top: Math.max(10, Math.min(window.innerHeight - 64, y + 10)),
        background: 'var(--surface-panel-solid)',
        borderColor: actionLabel ? 'var(--accent)' : 'var(--border-panel)',
        color: 'var(--text-primary)',
      }}
    >
      <div className="flex items-center gap-1.5">
        <span
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-white"
          style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
        >
          <KindIcon className="h-3 w-3" />
        </span>
        <span className="truncate text-[11.5px] font-semibold">{payload.title}</span>
      </div>
      {actionLabel ? (
        <div
          className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
          style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
        >
          <ArrowDownToLine className="h-3 w-3 shrink-0" />
          <span className="truncate">松手 · {actionLabel}</span>
        </div>
      ) : (
        <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
          拖到目标应用卡片或左侧栏图标即可投递
        </span>
      )}
    </div>,
    document.body,
  );
}
