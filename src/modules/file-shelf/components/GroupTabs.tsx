import { ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import {
  type FormEvent,
  memo,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import { DEFAULT_GROUP_IDS } from '../constants';
import type { ShelfGroup } from '../types';

interface GroupTabsProps {
  groups: ShelfGroup[];
  activeGroupId: string;
  itemCounts: Record<string, number>;
  dropHighlightGroupId: string | null;
  scrollContainerRef?: RefObject<HTMLDivElement | null>;
  onAcquireDragLock?: () => () => void;
  onSelect: (groupId: string) => void;
  onAdd: (name: string) => Promise<void>;
  onRemove: (groupId: string) => Promise<void>;
}

export const GroupTabs = memo(function GroupTabs({
  groups,
  activeGroupId,
  itemCounts,
  dropHighlightGroupId,
  scrollContainerRef,
  onAcquireDragLock,
  onSelect,
  onAdd,
  onRemove,
}: GroupTabsProps) {
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [panning, setPanning] = useState(false);

  const internalScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = scrollContainerRef ?? internalScrollRef;
  const tabRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<number | undefined>(undefined);
  const animFrameRef = useRef<number | null>(null);
  const edgeCheckRafRef = useRef<number | null>(null);
  const wheelTargetRef = useRef<number | null>(null);
  const activePanCleanupRef = useRef<(() => void) | null>(null);

  const stopScrollAnim = useCallback(() => {
    if (animFrameRef.current !== null) {
      window.cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    wheelTargetRef.current = null;
  }, []);

  const updateScrollEdges = useCallback(() => {
    const el = scrollRef.current;
    // 窗口折叠隐藏时 clientWidth === 0，跳过状态更新避免无意义重渲染
    if (!el || el.clientWidth === 0) {
      return;
    }
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, [scrollRef]);

  const scheduleEdgeCheck = useCallback(() => {
    if (edgeCheckRafRef.current !== null) {
      return;
    }
    edgeCheckRafRef.current = window.requestAnimationFrame(() => {
      edgeCheckRafRef.current = null;
      updateScrollEdges();
    });
  }, [updateScrollEdges]);

  useEffect(() => {
    return () => {
      stopScrollAnim();
      if (edgeCheckRafRef.current !== null) {
        window.cancelAnimationFrame(edgeCheckRafRef.current);
        edgeCheckRafRef.current = null;
      }
      activePanCleanupRef.current?.();
      activePanCleanupRef.current = null;
      if (suppressTimerRef.current !== undefined) {
        window.clearTimeout(suppressTimerRef.current);
      }
    };
  }, [stopScrollAnim]);

  useEffect(() => {
    updateScrollEdges();
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    const observer = new ResizeObserver(() => {
      scheduleEdgeCheck();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [groups.length, scrollRef, scheduleEdgeCheck, updateScrollEdges]);

  useEffect(() => {
    const activeEl = tabRefs.current[activeGroupId];
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    }
    const timer = window.setTimeout(updateScrollEdges, 240);
    return () => window.clearTimeout(timer);
  }, [activeGroupId, groups.length, updateScrollEdges]);

  const animateWheelTo = useCallback(
    (delta: number) => {
      const el = scrollRef.current;
      if (!el) return;
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      const base = wheelTargetRef.current ?? el.scrollLeft;
      wheelTargetRef.current = Math.max(0, Math.min(maxScroll, base + delta));

      if (animFrameRef.current !== null) {
        return;
      }

      const tick = () => {
        const node = scrollRef.current;
        const target = wheelTargetRef.current;
        if (!node || target === null) {
          animFrameRef.current = null;
          return;
        }
        const diff = target - node.scrollLeft;
        if (Math.abs(diff) < 0.6) {
          node.scrollLeft = target;
          wheelTargetRef.current = null;
          animFrameRef.current = null;
          return;
        }
        node.scrollLeft += diff * 0.24;
        animFrameRef.current = window.requestAnimationFrame(tick);
      };
      animFrameRef.current = window.requestAnimationFrame(tick);
    },
    [scrollRef],
  );

  // Attach native non-passive wheel listener so preventDefault() succeeds without console warnings.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    const onWheel = (e: globalThis.WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) {
        return;
      }
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (delta !== 0) {
        e.preventDefault();
        animateWheelTo(delta * 0.9);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, [animateWheelTo, scrollRef]);

  const handlePanPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) {
      return;
    }
    const el = scrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) {
      return;
    }
    if ((e.target as HTMLElement).closest('[data-remove-group="true"]')) {
      return;
    }

    activePanCleanupRef.current?.();
    stopScrollAnim();
    const startX = e.clientX;
    const startScrollLeft = el.scrollLeft;
    let lastX = startX;
    let lastTime = performance.now();
    let velocity = 0;
    let moved = false;
    let finished = false;
    let pendingScrollLeft = startScrollLeft;
    let panRaf: number | null = null;
    let releaseLock: (() => void) | null = null;

    const detach = () => {
      if (panRaf !== null) {
        window.cancelAnimationFrame(panRaf);
        panRaf = null;
      }
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleCancel);
      activePanCleanupRef.current = null;
    };

    const handleCancel = () => {
      if (finished) return;
      finished = true;
      detach();
      setPanning(false);
      releaseLock?.();
      releaseLock = null;
    };

    const flushPanScroll = () => {
      panRaf = null;
      if (!finished) {
        el.scrollLeft = pendingScrollLeft;
      }
    };

    const handleMove = (moveEvent: PointerEvent) => {
      if (finished) return;
      if (moveEvent.buttons === 0) {
        handleUp();
        return;
      }
      const dx = moveEvent.clientX - startX;
      if (!moved && Math.abs(dx) < 5) {
        return;
      }
      if (!moved) {
        moved = true;
        suppressClickRef.current = true;
        setPanning(true);
        releaseLock = onAcquireDragLock?.() ?? null;
      }

      const now = performance.now();
      const dt = Math.max(8, now - lastTime);
      velocity = ((lastX - moveEvent.clientX) / dt) * 16;
      lastX = moveEvent.clientX;
      lastTime = now;

      pendingScrollLeft = startScrollLeft - dx;
      if (panRaf === null) {
        panRaf = window.requestAnimationFrame(flushPanScroll);
      }
    };

    const handleUp = () => {
      if (finished) return;
      finished = true;
      detach();
      setPanning(false);

      if (moved) {
        el.scrollLeft = pendingScrollLeft;
        releaseLock?.();
        releaseLock = null;
        if (suppressTimerRef.current !== undefined) {
          window.clearTimeout(suppressTimerRef.current);
        }
        suppressTimerRef.current = window.setTimeout(() => {
          suppressClickRef.current = false;
          suppressTimerRef.current = undefined;
        }, 40);

        // Smooth inertial coasting after drag release.
        let v = Math.max(-28, Math.min(28, velocity));
        if (Math.abs(v) > 0.8) {
          const coast = () => {
            const node = scrollRef.current;
            if (!node) {
              animFrameRef.current = null;
              return;
            }
            const before = node.scrollLeft;
            node.scrollLeft += v;
            v *= 0.9;
            if (Math.abs(v) > 0.45 && Math.abs(node.scrollLeft - before) > 0.1) {
              animFrameRef.current = window.requestAnimationFrame(coast);
            } else {
              animFrameRef.current = null;
            }
          };
          animFrameRef.current = window.requestAnimationFrame(coast);
        }
      }
    };

    activePanCleanupRef.current = handleCancel;
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleCancel);
  };

  const scrollByStep = (direction: -1 | 1) => {
    animateWheelTo(direction * 150);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = draftName.trim();
    if (!trimmed) {
      setCreating(false);
      return;
    }
    await onAdd(trimmed);
    setDraftName('');
    setCreating(false);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <div
          className="relative flex min-w-0 flex-1 items-center rounded-xl p-1"
          style={{ background: 'var(--surface-subtle)' }}
        >
          {canScrollLeft ? (
            <button
              type="button"
              aria-label="向左查看更多分组"
              title="向左查看更多分组"
              onClick={() => scrollByStep(-1)}
              className="fluent-icon-btn z-10 mr-0.5 flex h-6 w-5 shrink-0 cursor-pointer items-center justify-center rounded-lg"
              style={{ background: 'var(--surface-card)' }}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
          ) : null}

          <div
            ref={scrollRef}
            onScroll={scheduleEdgeCheck}
            onPointerDown={handlePanPointerDown}
            onDragStart={(e) => e.preventDefault()}
            title={
              canScrollLeft || canScrollRight ? '可滚轮滚动或按住左右拖拽查看全部分组' : undefined
            }
            className={`no-scrollbar flex min-w-0 flex-1 touch-none items-center gap-1 overflow-x-auto select-none ${
              panning ? 'cursor-grabbing' : canScrollLeft || canScrollRight ? 'cursor-grab' : ''
            }`}
          >
            {groups.map((group) => {
              const isActive = group.id === activeGroupId;
              const isDropTarget = dropHighlightGroupId === group.id;
              const count = itemCounts[group.id] ?? 0;
              const removable = !DEFAULT_GROUP_IDS.has(group.id);

              return (
                <div
                  key={group.id}
                  data-group-tab-id={group.id}
                  ref={(el) => {
                    if (el) {
                      tabRefs.current[group.id] = el;
                    } else {
                      delete tabRefs.current[group.id];
                    }
                  }}
                  onDragStart={(e) => e.preventDefault()}
                  className={`fluent-pill group inline-flex shrink-0 items-center rounded-lg ${
                    isDropTarget ? 'scale-106' : ''
                  }`}
                  style={
                    isDropTarget
                      ? {
                          background: 'var(--accent)',
                          color: 'var(--on-accent)',
                          boxShadow: 'var(--shadow-card-hover)',
                        }
                      : isActive
                        ? {
                            background: 'var(--surface-card-hover)',
                            boxShadow: 'var(--shadow-card)',
                            color: 'var(--text-primary)',
                          }
                        : { color: 'var(--text-secondary)' }
                  }
                >
                  <button
                    type="button"
                    draggable={false}
                    onDragStart={(e) => e.preventDefault()}
                    onClick={() => {
                      if (suppressClickRef.current) {
                        return;
                      }
                      onSelect(group.id);
                    }}
                    className="flex cursor-pointer items-center gap-1.5 px-2.5 py-1 text-xs font-medium"
                  >
                    <span className="max-w-24 truncate">{group.name}</span>
                    {count > 0 ? (
                      <span
                        className="rounded-full px-1.5 py-px text-[10px] font-semibold"
                        style={
                          isDropTarget
                            ? {
                                background: 'var(--surface-subtle-hover)',
                                color: 'var(--on-accent)',
                              }
                            : isActive
                              ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                              : {
                                  background: 'var(--surface-subtle-hover)',
                                  color: 'var(--text-muted)',
                                }
                        }
                      >
                        {count}
                      </span>
                    ) : null}
                  </button>
                  {removable ? (
                    <button
                      type="button"
                      draggable={false}
                      data-remove-group="true"
                      aria-label={`移除分组「${group.name}」`}
                      title={`移除分组「${group.name}」`}
                      onClick={() => void onRemove(group.id)}
                      className="mr-1 cursor-pointer rounded p-0.5 opacity-0 transition-opacity group-hover:opacity-100"
                      style={{ color: isDropTarget ? 'var(--on-accent)' : 'var(--text-muted)' }}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>

          {canScrollRight ? (
            <button
              type="button"
              aria-label="向右查看更多分组"
              title="向右查看更多分组"
              onClick={() => scrollByStep(1)}
              className="fluent-icon-btn z-10 ml-0.5 flex h-6 w-5 shrink-0 cursor-pointer items-center justify-center rounded-lg"
              style={{ background: 'var(--surface-card)' }}
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        <button
          type="button"
          aria-label="新建分组"
          title="新建分组"
          onClick={() => setCreating((v) => !v)}
          className="fluent-icon-btn flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl"
          style={{ background: 'var(--surface-subtle)' }}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {creating ? (
        <form onSubmit={(e) => void handleSubmit(e)} className="flex items-center gap-1.5">
          <input
            type="text"
            autoFocus
            aria-label="新分组名称"
            maxLength={14}
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            placeholder="新分组名称（如：本周汇报）"
            className="flex-1 rounded-xl px-3 py-1.5 text-xs focus:outline-none"
            style={{
              background: 'var(--surface-input)',
              border: '1px solid var(--accent-ring)',
              color: 'var(--text-primary)',
            }}
          />
          <button
            type="submit"
            className="fluent-pill cursor-pointer rounded-xl px-3 py-1.5 text-xs font-medium text-white"
            style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
          >
            创建
          </button>
        </form>
      ) : null}
    </div>
  );
});
