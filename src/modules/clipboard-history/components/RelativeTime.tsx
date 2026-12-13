import { memo, useSyncExternalStore } from 'react';

import { formatRelativeTime } from '../utils/textMeta';

const listeners = new Set<() => void>();
let currentTick = Date.now();
let intervalId: number | undefined;

function subscribeClock(listener: () => void): () => void {
  if (listeners.size === 0) {
    currentTick = Date.now();
  }
  listeners.add(listener);
  if (intervalId === undefined && typeof window !== 'undefined') {
    intervalId = window.setInterval(() => {
      currentTick = Date.now();
      for (const fn of listeners) {
        fn();
      }
    }, 30_000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && intervalId !== undefined) {
      window.clearInterval(intervalId);
      intervalId = undefined;
    }
  };
}

function subscribePaused(): () => void {
  return () => undefined;
}

function getClockSnapshot(): number {
  return currentTick;
}

export const RelativeTime = memo(function RelativeTime({
  timestampMs,
  paused = false,
}: {
  timestampMs: number;
  paused?: boolean;
}) {
  const nowMs = useSyncExternalStore(
    paused ? subscribePaused : subscribeClock,
    getClockSnapshot,
    getClockSnapshot,
  );
  return <span>{formatRelativeTime(timestampMs, nowMs)}</span>;
});
