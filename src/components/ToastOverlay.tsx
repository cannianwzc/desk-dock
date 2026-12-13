import { AlertCircle, AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { memo } from 'react';

import { type ToastItem, useToastStore } from '@/store/useToastStore';

function resolveToastVisual(tone: ToastItem['tone']) {
  switch (tone) {
    case 'success':
      return {
        bg: 'var(--surface-card-hover)',
        border: 'var(--success)',
        color: 'var(--success)',
        Icon: CheckCircle2,
      };
    case 'warning':
      return {
        bg: 'var(--warning-soft)',
        border: 'var(--warning)',
        color: 'var(--warning)',
        Icon: AlertTriangle,
      };
    case 'error':
      return {
        bg: 'var(--danger-soft)',
        border: 'var(--danger)',
        color: 'var(--danger)',
        Icon: AlertCircle,
      };
    default:
      return {
        bg: 'var(--accent-soft)',
        border: 'var(--accent-ring)',
        color: 'var(--accent)',
        Icon: Info,
      };
  }
}

export const ToastOverlay = memo(function ToastOverlay() {
  const toast = useToastStore((s) => s.current);
  const dismiss = useToastStore((s) => s.dismiss);

  if (!toast) {
    return null;
  }

  const visual = resolveToastVisual(toast.tone);
  return (
    <div
      key={toast.id}
      role="status"
      aria-live="polite"
      onClick={() => dismiss(toast.id)}
      className="fluent-enter absolute right-3 bottom-10 left-3 z-30 flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium shadow-md backdrop-blur-md"
      style={{
        background: visual.bg,
        borderColor: visual.border,
        color: visual.color,
      }}
    >
      <visual.Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{toast.message}</span>
    </div>
  );
});
