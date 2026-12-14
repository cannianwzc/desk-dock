import { type PointerEvent, useEffect, useRef } from 'react';

import type { ResizeDirection } from '@/types/dock';

interface ResizeHandlesProps {
  directions: readonly ResizeDirection[];
  onBeginResize: (direction: ResizeDirection) => void;
  onUpdateResize: () => void;
  onEndResize: () => void;
  cornerHint?: 'se' | 'sw' | 'none';
}

const HANDLE_CLASS: Record<ResizeDirection, string> = {
  n: 'top-0 right-2.5 left-2.5 h-1.5 cursor-ns-resize',
  s: 'right-2.5 bottom-0 left-2.5 h-1.5 cursor-ns-resize',
  e: 'top-2.5 right-0 bottom-2.5 w-1.5 cursor-ew-resize',
  w: 'top-2.5 bottom-2.5 left-0 w-1.5 cursor-ew-resize',
  ne: 'top-0 right-0 h-3 w-3 cursor-nesw-resize',
  nw: 'top-0 left-0 h-3 w-3 cursor-nwse-resize',
  se: 'right-0 bottom-0 h-3.5 w-3.5 cursor-nwse-resize',
  sw: 'bottom-0 left-0 h-3.5 w-3.5 cursor-nesw-resize',
};

export function ResizeHandles({
  directions,
  onBeginResize,
  onUpdateResize,
  onEndResize,
  cornerHint = 'none',
}: ResizeHandlesProps) {
  const resizingRef = useRef(false);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (resizingRef.current) {
        resizingRef.current = false;
        onEndResize();
      }
    };
  }, [onEndResize]);

  const handlePointerDown = (dir: ResizeDirection) => (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors on synthetic events.
    }
    resizingRef.current = true;
    onBeginResize(dir);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!resizingRef.current) {
      return;
    }
    e.preventDefault();
    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        if (resizingRef.current) {
          onUpdateResize();
        }
      });
    }
  };

  const finishResize = (e: PointerEvent<HTMLDivElement>) => {
    if (!resizingRef.current) {
      return;
    }
    resizingRef.current = false;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore capture release errors.
    }
    onEndResize();
  };

  return (
    <>
      {directions.map((dir) => (
        <div
          key={dir}
          role="presentation"
          title="拖动边框自由调整大小"
          onPointerDown={handlePointerDown(dir)}
          onPointerMove={handlePointerMove}
          onPointerUp={finishResize}
          onPointerCancel={finishResize}
          onLostPointerCapture={finishResize}
          className={`group/resize fixed z-30 select-none ${HANDLE_CLASS[dir]}`}
        >
          {dir === 'se' && cornerHint === 'se' ? (
            <span
              className="pointer-events-none absolute right-1 bottom-1 h-2 w-2 rounded-br-[3px] border-r-2 border-b-2 opacity-35 transition-opacity duration-150 group-hover/resize:opacity-90"
              style={{ borderColor: 'var(--text-muted)' }}
            />
          ) : null}
          {dir === 'sw' && cornerHint === 'sw' ? (
            <span
              className="pointer-events-none absolute bottom-1 left-1 h-2 w-2 rounded-bl-[3px] border-b-2 border-l-2 opacity-35 transition-opacity duration-150 group-hover/resize:opacity-90"
              style={{ borderColor: 'var(--text-muted)' }}
            />
          ) : null}
        </div>
      ))}
    </>
  );
}
