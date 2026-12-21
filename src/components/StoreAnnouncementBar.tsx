import { ChevronLeft, ChevronRight, Copy, Download, ExternalLink, Megaphone } from 'lucide-react';
import { useEffect, useState } from 'react';

import type { StoreAnnouncement, StoreAnnouncementAccent } from '@/types/plugin';

interface StoreAnnouncementBarProps {
  announcements: readonly StoreAnnouncement[];
  onAction: (announcement: StoreAnnouncement) => void;
}

const ACCENT_STYLES: Record<
  StoreAnnouncementAccent,
  { badgeBg: string; badgeText: string; glow: string; border: string }
> = {
  rose: {
    badgeBg: 'color-mix(in srgb, var(--accent) 18%, transparent)',
    badgeText: 'var(--accent)',
    glow: 'linear-gradient(135deg, color-mix(in srgb, var(--accent) 12%, transparent), transparent 68%)',
    border: 'color-mix(in srgb, var(--accent) 26%, var(--border-card))',
  },
  dusk: {
    badgeBg: 'rgba(124, 58, 237, 0.16)',
    badgeText: '#a78bfa',
    glow: 'linear-gradient(135deg, rgba(124, 58, 237, 0.12), transparent 68%)',
    border: 'color-mix(in srgb, #8b5cf6 24%, var(--border-card))',
  },
  sage: {
    badgeBg: 'rgba(16, 185, 129, 0.16)',
    badgeText: '#34d399',
    glow: 'linear-gradient(135deg, rgba(16, 185, 129, 0.12), transparent 68%)',
    border: 'color-mix(in srgb, #10b981 24%, var(--border-card))',
  },
  amber: {
    badgeBg: 'rgba(245, 158, 11, 0.16)',
    badgeText: '#fbbf24',
    glow: 'linear-gradient(135deg, rgba(245, 158, 11, 0.12), transparent 68%)',
    border: 'color-mix(in srgb, #f59e0b 24%, var(--border-card))',
  },
};

const ROTATE_INTERVAL_MS = 5500;

export function StoreAnnouncementBar({ announcements, onAction }: StoreAnnouncementBarProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  const count = announcements.length;
  const safeIndex = count > 0 ? activeIndex % count : 0;

  useEffect(() => {
    if (count <= 1 || paused) {
      return;
    }
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % count);
    }, ROTATE_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [count, paused]);

  const current = announcements[safeIndex];
  if (!current) {
    return null;
  }
  const palette = ACCENT_STYLES[current.accent] ?? ACCENT_STYLES.rose;
  const hasAction = current.actionType !== 'none' && current.actionValue.trim().length > 0;

  const fallbackLabel =
    current.actionType === 'copy' ? '复制' : current.actionType === 'plugin' ? '安装' : '查看';

  return (
    <section
      aria-label="商店公告"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="relative shrink-0 overflow-hidden rounded-xl border px-2.5 py-1.5 transition-colors"
      style={{
        background: `${palette.glow}, var(--surface-card)`,
        borderColor: palette.border,
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span
              className="inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-px text-[9.5px] font-semibold"
              style={{ background: palette.badgeBg, color: palette.badgeText }}
            >
              <Megaphone className="h-2.5 w-2.5" />
              {current.tag || '公告'}
            </span>
            <p
              className="truncate text-[11.5px] font-semibold"
              style={{ color: 'var(--text-primary)' }}
            >
              {current.title}
            </p>
          </div>
          {current.subtitle ? (
            <p className="mt-0.5 truncate text-[10px]" style={{ color: 'var(--text-secondary)' }}>
              {current.subtitle}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {hasAction ? (
            <button
              type="button"
              onClick={() => onAction(current)}
              className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold"
              style={{
                background: palette.badgeBg,
                color: palette.badgeText,
              }}
            >
              {current.actionType === 'copy' ? (
                <Copy className="h-2.5 w-2.5" />
              ) : current.actionType === 'plugin' ? (
                <Download className="h-2.5 w-2.5" />
              ) : (
                <ExternalLink className="h-2.5 w-2.5" />
              )}
              <span>{current.actionLabel || fallbackLabel}</span>
            </button>
          ) : null}

          {count > 1 ? (
            <div className="flex items-center">
              <button
                type="button"
                aria-label="上一条公告"
                onClick={() => setActiveIndex((prev) => (prev - 1 + count) % count)}
                className="fluent-icon-btn cursor-pointer rounded p-0.5"
              >
                <ChevronLeft className="h-3 w-3" />
              </button>
              <span
                className="px-0.5 text-[9.5px] tabular-nums"
                style={{ color: 'var(--text-muted)' }}
              >
                {safeIndex + 1}/{count}
              </span>
              <button
                type="button"
                aria-label="下一条公告"
                onClick={() => setActiveIndex((prev) => (prev + 1) % count)}
                className="fluent-icon-btn cursor-pointer rounded p-0.5"
              >
                <ChevronRight className="h-3 w-3" />
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
