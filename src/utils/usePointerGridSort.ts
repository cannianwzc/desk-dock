import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

export type DropPlacement = 'before' | 'after';

/** 纯函数：把 `fromId` 移动到 `toId` 的前/后位置，返回新数组（未变化则返回 null）。 */
export function moveItemById<T extends { id: string }>(
  list: readonly T[],
  fromId: string,
  toId: string,
  placement: DropPlacement = 'before',
): T[] | null {
  if (fromId === toId) return null;
  const fromIdx = list.findIndex((item) => item.id === fromId);
  const toIdx = list.findIndex((item) => item.id === toId);
  if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return null;

  const copy = [...list];
  const [moved] = copy.splice(fromIdx, 1);
  if (!moved) return null;

  const nextToIdx = copy.findIndex((item) => item.id === toId);
  if (nextToIdx < 0) return null;
  const insertAt = placement === 'after' ? nextToIdx + 1 : nextToIdx;
  if (insertAt === fromIdx) return null;
  copy.splice(insertAt, 0, moved);
  return copy;
}

interface ActivePointerSort<T extends string> {
  id: T;
  pointerId: number;
  captureEl: HTMLElement | null;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  targetId: T | null;
  placement: DropPlacement;
}

export interface UsePointerGridSortOptions<T extends string> {
  /** 滚动容器引用，用于查找带 `data-sort-id` 的元素及自动边缘滚动。 */
  containerRef: RefObject<HTMLElement | null>;
  /** 拖拽时锁住侧边栏，防止移出边界误收起。 */
  acquireDragLock?: () => () => void;
  /** 松手落位时提交一次干净排序（彻底杜绝不同高度卡片实时重排造成的抖动与来回跳动）。 */
  onDrop: (fromId: T, toId: T, placement: DropPlacement) => void;
  /** 未超过阈值即松手时，视为普通点击。 */
  onClickItem?: (id: T) => void;
  /** 是否禁用排序（如正在搜索过滤时）。 */
  disabled?: boolean;
  /** 排列方向：vertical 列表强制按上下中线判定前/后，避免窄卡片多行便签误判左右。 */
  axis?: 'auto' | 'vertical' | 'grid';
  /** 拖拽激活像素阈值（默认 6px）。 */
  thresholdPx?: number;
  /** 可选：拖拽中回调，若返回 true 表示已由外部跨应用投递接管，暂停内部落位高亮。 */
  onDragMove?: (id: T, clientX: number, clientY: number) => boolean;
  /** 可选：拖拽结束回调，若返回 true 表示已由外部投递消费，不再触发内部 onDrop。 */
  onDragEnd?: (id: T, commit: boolean) => boolean;
}

/**
 * 统一组件化 2D 网格 / 列表拖拽排序引擎（无跳动落位预览版）：
 * 拖拽中保持底层网格稳定并高亮目标落位提示条，松手时一次性原子重排并落盘，
 * 彻底解决不等高 Bento 卡片 / 多列网格实时交换引发的 60fps 闪烁与错位。
 */
export function usePointerGridSort<T extends string>({
  containerRef,
  acquireDragLock,
  onDrop,
  onClickItem,
  disabled = false,
  axis = 'auto',
  thresholdPx = 6,
  onDragMove,
  onDragEnd,
}: UsePointerGridSortOptions<T>) {
  const [draggingId, setDraggingId] = useState<T | null>(null);
  const [hoverTargetId, setHoverTargetId] = useState<T | null>(null);
  const [hoverPlacement, setHoverPlacement] = useState<DropPlacement>('before');
  const [ghostPos, setGhostPos] = useState<{ x: number; y: number } | null>(null);

  const dragRef = useRef<ActivePointerSort<T> | null>(null);
  const releaseLockRef = useRef<(() => void) | null>(null);
  const rafRef = useRef<number | null>(null);

  const callbacksRef = useRef({ acquireDragLock, onDrop, onClickItem, onDragMove, onDragEnd });
  callbacksRef.current = { acquireDragLock, onDrop, onClickItem, onDragMove, onDragEnd };

  const stopDrag = useCallback((commit: boolean) => {
    const current = dragRef.current;
    dragRef.current = null;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (current?.captureEl) {
      try {
        if (current.captureEl.hasPointerCapture(current.pointerId)) {
          current.captureEl.releasePointerCapture(current.pointerId);
        }
      } catch {
        // Ignore pointer capture release errors.
      }
    }
    if (releaseLockRef.current) {
      releaseLockRef.current();
      releaseLockRef.current = null;
    }
    setDraggingId(null);
    setHoverTargetId(null);
    setGhostPos(null);

    if (current?.active) {
      const handledExternally = callbacksRef.current.onDragEnd?.(current.id, commit) ?? false;
      if (!handledExternally && commit && current.targetId && current.targetId !== current.id) {
        callbacksRef.current.onDrop(current.id, current.targetId, current.placement);
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      stopDrag(false);
    };
  }, [stopDrag]);

  const hitTestTarget = useCallback(
    (
      clientX: number,
      clientY: number,
      selfId: T,
    ): { targetId: T | null; placement: DropPlacement } => {
      const container = containerRef.current;
      if (!container) return { targetId: null, placement: 'before' };
      const nodes = container.querySelectorAll<HTMLElement>('[data-sort-id]');
      let bestNode: HTMLElement | null = null;
      let bestId: T | null = null;
      let bestDist = Number.POSITIVE_INFINITY;

      nodes.forEach((node) => {
        const id = node.dataset.sortId as T | undefined;
        if (!id || id === selfId) return;
        const rect = node.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        // 指针直接落在某张卡片内部时优先命中该卡片
        if (
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom
        ) {
          bestNode = node;
          bestId = id;
          bestDist = -1;
          return;
        }
        if (bestDist < 0) return;

        // 仅当指针在合理邻近范围内（80px）时才吸附最近中心
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dx = Math.max(0, rect.left - clientX, clientX - rect.right);
        const dy = Math.max(0, rect.top - clientY, clientY - rect.bottom);
        if (Math.hypot(dx, dy) > 80) return;

        const dist = Math.hypot(cx - clientX, cy - clientY);
        if (dist < bestDist) {
          bestDist = dist;
          bestNode = node;
          bestId = id;
        }
      });

      if (!bestNode || !bestId) {
        return { targetId: null, placement: 'before' };
      }

      const rect = (bestNode as HTMLElement).getBoundingClientRect();
      const useVerticalAxis =
        axis === 'vertical' || (axis === 'auto' && rect.width > rect.height * 1.6);
      const placement: DropPlacement = useVerticalAxis
        ? clientY >= rect.top + rect.height / 2
          ? 'after'
          : 'before'
        : clientX >= rect.left + rect.width / 2
          ? 'after'
          : 'before';

      return { targetId: bestId, placement };
    },
    [axis, containerRef],
  );

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;

      if (e.buttons === 0) {
        stopDrag(true);
        return;
      }

      drag.x = e.clientX;
      drag.y = e.clientY;

      if (!drag.active) {
        if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < thresholdPx) {
          return;
        }
        drag.active = true;
        if (drag.captureEl) {
          try {
            drag.captureEl.setPointerCapture(drag.pointerId);
          } catch {
            // Ignore capture failures on synthetic/detached elements.
          }
        }
        releaseLockRef.current = callbacksRef.current.acquireDragLock?.() ?? null;
        setDraggingId(drag.id);
      }

      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(() => {
          rafRef.current = null;
          const live = dragRef.current;
          if (!live || !live.active) return;

          const handledExternal =
            callbacksRef.current.onDragMove?.(live.id, live.x, live.y) ?? false;
          if (handledExternal) {
            live.targetId = null;
            setHoverTargetId(null);
            setGhostPos(null);
            return;
          }

          setGhostPos({ x: live.x, y: live.y });

          const scroller = containerRef.current;
          if (scroller) {
            const box = scroller.getBoundingClientRect();
            const edge = 48;
            if (live.y < box.top + edge) {
              scroller.scrollTop -= Math.max(
                4,
                Math.round(((box.top + edge - live.y) / edge) * 14),
              );
            } else if (live.y > box.bottom - edge) {
              scroller.scrollTop += Math.max(
                4,
                Math.round(((live.y - (box.bottom - edge)) / edge) * 14),
              );
            }
          }

          const { targetId, placement } = hitTestTarget(live.x, live.y, live.id);
          live.targetId = targetId;
          live.placement = placement;
          setHoverTargetId(targetId);
          setHoverPlacement(placement);
        });
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      const wasClick = !drag.active;
      const clickedId = drag.id;
      stopDrag(true);
      if (wasClick) {
        callbacksRef.current.onClickItem?.(clickedId);
      }
    };

    const onPointerCancel = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      stopDrag(false);
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
    };
  }, [containerRef, hitTestTarget, stopDrag, thresholdPx]);

  const startSortPointer = useCallback(
    (id: T) => (e: ReactPointerEvent<HTMLElement>) => {
      if (disabled || e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      dragRef.current = {
        id,
        pointerId: e.pointerId,
        captureEl: e.currentTarget,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        active: false,
        targetId: null,
        placement: 'before',
      };
    },
    [disabled],
  );

  return {
    draggingId,
    hoverTargetId,
    hoverPlacement,
    ghostPos,
    isDragging: draggingId !== null,
    startSortPointer,
  };
}
