import { ArrowDownToLine } from 'lucide-react';
import { memo } from 'react';

interface DropOverlayProps {
  visible: boolean;
  groupName: string;
}

export const DropOverlay = memo(function DropOverlay({ visible, groupName }: DropOverlayProps) {
  if (!visible) {
    return null;
  }

  return (
    <div
      className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center backdrop-blur-md"
      style={{
        background: 'var(--surface-overlay)',
        borderColor: 'var(--accent)',
      }}
    >
      <div
        className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl"
        style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
      >
        <ArrowDownToLine className="h-5 w-5 animate-bounce" />
      </div>
      <p className="text-sm font-semibold">松手收纳到「{groupName}」</p>
      <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
        仅保存安全索引，不会移动或改动原文件
      </p>
    </div>
  );
});
