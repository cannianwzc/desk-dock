import { memo, useEffect, useState } from 'react';

import type { WidgetComponentProps } from '@/types/widget';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

function resolveGreeting(hour: number): string {
  if (hour < 6) return '夜深了，注意休息';
  if (hour < 12) return '上午好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

export const ClockWidget = memo(function ClockWidget({
  isVisible,
  size,
  mode,
}: WidgetComponentProps) {
  const [now, setNow] = useState(() => new Date());

  // 隐藏/折叠时自动停止定时刷新，保证空闲零 CPU 消耗
  useEffect(() => {
    if (!isVisible) {
      return;
    }
    setNow(new Date());
    const id = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(id);
  }, [isVisible]);

  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const dateText = `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()] ?? ''}`;
  const greeting = resolveGreeting(now.getHours());
  const isWide = size === 'full' || mode === 'desktop';

  return (
    <div
      className={`flex h-full ${
        isWide ? 'items-center justify-between gap-3 py-1' : 'flex-col justify-center gap-1 py-0.5'
      }`}
    >
      <div className="flex items-baseline gap-1 font-semibold tracking-tight tabular-nums">
        <span className={isWide ? 'text-[28px] leading-none' : 'text-[22px] leading-none'}>
          {hh}:{mm}
        </span>
        <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
          {ss}
        </span>
      </div>
      <div className={isWide ? 'text-right' : ''}>
        <p className="text-[12px] font-semibold">{greeting}</p>
        <p className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
          {dateText}
        </p>
      </div>
    </div>
  );
});
