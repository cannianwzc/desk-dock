import { memo, useEffect, useState } from 'react';

import type { WidgetComponentProps } from '@/types/widget';
import { useWidgetSettings } from './useWidgetSettings';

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
  instanceConfig,
}: WidgetComponentProps) {
  const { values } = useWidgetSettings('clock', instanceConfig);
  const is12h = values.hourFormat === '12h';
  const showSeconds = values.showSeconds !== false;
  const showDate = values.showDate !== false;
  const customSubtitle =
    typeof values.customSubtitle === 'string' ? values.customSubtitle.trim() : '';

  const [now, setNow] = useState(() => new Date());

  // 隐藏/折叠时自动停止定时刷新；关闭秒数时降频至 15s 刷新一次，进一步降低空闲唤醒
  useEffect(() => {
    if (!isVisible) {
      return;
    }
    setNow(new Date());
    const id = window.setInterval(
      () => {
        setNow(new Date());
      },
      showSeconds ? 1000 : 15_000,
    );
    return () => window.clearInterval(id);
  }, [isVisible, showSeconds]);

  const rawHour = now.getHours();
  const displayHour = is12h ? rawHour % 12 || 12 : rawHour;
  const periodLabel = is12h ? (rawHour >= 12 ? 'PM' : 'AM') : '';
  const hh = String(displayHour).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const dateText = `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()] ?? ''}`;
  const greeting = customSubtitle || resolveGreeting(rawHour);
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
        {showSeconds ? (
          <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
            {ss}
          </span>
        ) : null}
        {periodLabel ? (
          <span className="text-[10px] font-semibold" style={{ color: 'var(--accent)' }}>
            {periodLabel}
          </span>
        ) : null}
      </div>
      <div className={isWide ? 'min-w-0 text-right' : 'min-w-0'}>
        <p className="truncate text-[12px] font-semibold">{greeting}</p>
        {showDate ? (
          <p className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
            {dateText}
          </p>
        ) : null}
      </div>
    </div>
  );
});
