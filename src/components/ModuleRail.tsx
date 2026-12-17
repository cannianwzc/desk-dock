import { Blocks } from 'lucide-react';
import { memo, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react';

import type { ShellOverlay } from '@/types/dock';
import { canAcceptTransfer, isDropAppId } from '@/types/drag';
import type { DockModuleDefinition } from '@/types/module';
import { useDragTransferState } from '@/utils/dragTransferBus';

const RAIL_ITEM_HEIGHT = 32;
const RAIL_ITEM_GAP = 6;
const RAIL_STRIDE = RAIL_ITEM_HEIGHT + RAIL_ITEM_GAP;
const SETTLE_DURATION_MS = 175;

interface RailDragState {
  fromIndex: number;
  targetIndex: number;
  offsetY: number;
  settling: boolean;
}

interface ModuleRailProps {
  tabs: DockModuleDefinition[];
  activeModuleId: string;
  shellOverlay: ShellOverlay;
  onAcquireDragLock: () => () => void;
  onSelectModule: (id: string) => void;
  onReorderModules: (fromId: string, toId: string) => void;
  onToggleModuleManager: () => void;
}

export const ModuleRail = memo(function ModuleRail({
  tabs,
  activeModuleId,
  shellOverlay,
  onAcquireDragLock,
  onSelectModule,
  onReorderModules,
  onToggleModuleManager,
}: ModuleRailProps) {
  const moduleManagerOpen = shellOverlay === 'modules';
  const transferState = useDragTransferState();
  const [dragState, setDragState] = useState<RailDragState | null>(null);
  const settleTimerRef = useRef<number | undefined>(undefined);
  const activeRailDragCleanupRef = useRef<(() => void) | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    return () => {
      activeRailDragCleanupRef.current?.();
      activeRailDragCleanupRef.current = null;
      if (settleTimerRef.current !== undefined) {
        window.clearTimeout(settleTimerRef.current);
      }
    };
  }, []);

  const handleRailPointerDown = (
    e: ReactPointerEvent<HTMLButtonElement>,
    index: number,
    moduleId: string,
  ) => {
    if (e.button !== 0 || dragState?.settling || moduleId.startsWith('plugin:')) {
      return;
    }
    activeRailDragCleanupRef.current?.();

    const startY = e.clientY;
    const maxIndex = tabs.length - 1;
    let moved = false;
    let finished = false;
    let currentTarget = index;
    let pendingOffset = 0;
    let rafId: number | null = null;
    let releaseLock: (() => void) | null = null;

    const cancelRaf = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const detach = () => {
      cancelRaf();
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleCancel);
      activeRailDragCleanupRef.current = null;
    };

    const handleCancel = () => {
      if (finished) return;
      finished = true;
      detach();
      setDragState(null);
      releaseLock?.();
      releaseLock = null;
    };

    const flushDragFrame = () => {
      rafId = null;
      if (finished || !moved) {
        return;
      }
      setDragState({
        fromIndex: index,
        targetIndex: currentTarget,
        offsetY: pendingOffset,
        settling: false,
      });
    };

    const handleMove = (moveEvent: PointerEvent) => {
      if (finished) return;
      if (moveEvent.buttons === 0) {
        handleUp();
        return;
      }
      const rawDelta = moveEvent.clientY - startY;
      if (!moved && Math.abs(rawDelta) < 5) {
        return;
      }
      if (!moved) {
        moved = true;
        suppressClickRef.current = true;
        releaseLock = onAcquireDragLock();
      }

      const minOffset = -index * RAIL_STRIDE - 8;
      const maxOffset = (maxIndex - index) * RAIL_STRIDE + 8;
      pendingOffset = Math.max(minOffset, Math.min(maxOffset, rawDelta));
      currentTarget = Math.max(
        0,
        Math.min(maxIndex, index + Math.round(pendingOffset / RAIL_STRIDE)),
      );

      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushDragFrame);
      }
    };

    const handleUp = () => {
      if (finished) return;
      finished = true;
      detach();

      if (!moved) {
        return;
      }

      releaseLock?.();
      releaseLock = null;
      const finalTarget = currentTarget;
      const targetTab = tabs[finalTarget];
      const landingOffset = (finalTarget - index) * RAIL_STRIDE;

      setDragState({
        fromIndex: index,
        targetIndex: finalTarget,
        offsetY: landingOffset,
        settling: true,
      });

      settleTimerRef.current = window.setTimeout(() => {
        if (targetTab && targetTab.id !== moduleId) {
          onReorderModules(moduleId, targetTab.id);
        }
        setDragState(null);
        suppressClickRef.current = false;
        settleTimerRef.current = undefined;
      }, SETTLE_DURATION_MS);
    };

    activeRailDragCleanupRef.current = handleCancel;
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleCancel);
  };

  return (
    <aside
      aria-label="工具选择"
      className="flex w-11 shrink-0 flex-col items-center justify-between py-2.5"
      style={{
        borderRight: '1px solid var(--border-divider)',
        background: 'var(--surface-subtle)',
      }}
    >
      <nav className="relative flex flex-col items-center" style={{ gap: `${RAIL_ITEM_GAP}px` }}>
        {dragState ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-0 h-8 w-8 rounded-xl border border-dashed"
            style={{
              borderColor: 'var(--accent)',
              background: 'var(--accent-soft)',
              transform: `translateY(${dragState.targetIndex * RAIL_STRIDE}px)`,
              transition: 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          />
        ) : null}

        {tabs.map((mod, idx) => {
          const active = shellOverlay === 'none' && mod.id === activeModuleId;
          const isDragged = dragState?.fromIndex === idx;
          const Icon = mod.icon;

          let translateY = 0;
          if (dragState) {
            if (isDragged) {
              translateY = dragState.offsetY;
            } else if (
              dragState.fromIndex < dragState.targetIndex &&
              idx > dragState.fromIndex &&
              idx <= dragState.targetIndex
            ) {
              translateY = -RAIL_STRIDE;
            } else if (
              dragState.fromIndex > dragState.targetIndex &&
              idx >= dragState.targetIndex &&
              idx < dragState.fromIndex
            ) {
              translateY = RAIL_STRIDE;
            }
          }

          const transform = dragState
            ? isDragged
              ? `translateY(${translateY}px) scale(${dragState.settling ? 1 : 1.08})`
              : `translateY(${translateY}px)`
            : undefined;

          const transition = dragState
            ? isDragged
              ? dragState.settling
                ? `transform ${SETTLE_DURATION_MS}ms var(--ease-spring), box-shadow ${SETTLE_DURATION_MS}ms ease`
                : 'box-shadow 120ms ease'
              : 'transform 200ms var(--ease-spring)'
            : undefined;

          const dropAppId = isDropAppId(mod.id) ? mod.id : undefined;
          const canDropHere = Boolean(
            dropAppId &&
            transferState.active &&
            canAcceptTransfer(dropAppId, transferState.payload),
          );
          const isDropHovered = Boolean(dropAppId && transferState.hoveredApp === dropAppId);

          return (
            <button
              key={mod.id}
              type="button"
              data-drop-app={dropAppId}
              aria-label={mod.name}
              aria-current={active ? 'page' : undefined}
              title={
                mod.id.startsWith('plugin:')
                  ? `${mod.name}（商店扩展）`
                  : `${mod.name}（按住上下拖动排序）`
              }
              onPointerDown={(e) => handleRailPointerDown(e, idx, mod.id)}
              onClick={() => {
                if (suppressClickRef.current) {
                  return;
                }
                onSelectModule(mod.id);
              }}
              className={`fluent-icon-btn relative flex h-8 w-8 items-center justify-center rounded-xl ${
                isDragged ? 'z-20 cursor-grabbing' : 'z-10 cursor-pointer'
              } ${isDropHovered ? 'scale-110' : ''}`}
              style={{
                transform,
                transition,
                ...(isDropHovered
                  ? {
                      background: 'var(--accent)',
                      color: '#ffffff',
                      boxShadow: '0 0 0 2px var(--accent-ring)',
                    }
                  : canDropHere
                    ? {
                        background: 'var(--accent-soft)',
                        color: 'var(--accent)',
                        boxShadow: '0 0 0 1px var(--accent-ring)',
                      }
                    : active
                      ? {
                          background: 'var(--accent-soft)',
                          color: 'var(--accent)',
                          boxShadow: isDragged ? 'var(--shadow-card-hover)' : 'var(--shadow-card)',
                        }
                      : isDragged
                        ? {
                            background: 'var(--surface-card-hover)',
                            boxShadow: 'var(--shadow-card-hover)',
                          }
                        : undefined),
              }}
            >
              {active && !dragState ? (
                <span
                  className="absolute top-1/2 -left-1.5 h-4 w-[3px] -translate-y-1/2 rounded-r-full"
                  style={{ background: 'var(--accent)' }}
                />
              ) : null}
              <Icon className="h-4 w-4" />
            </button>
          );
        })}
      </nav>

      <button
        type="button"
        aria-label="积木扩展管理"
        aria-pressed={moduleManagerOpen}
        onClick={onToggleModuleManager}
        title="积木扩展管理"
        className="fluent-icon-btn relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl"
        style={
          moduleManagerOpen
            ? {
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                boxShadow: 'var(--shadow-card)',
              }
            : undefined
        }
      >
        {moduleManagerOpen ? (
          <span
            className="absolute top-1/2 -left-1.5 h-4 w-[3px] -translate-y-1/2 rounded-r-full"
            style={{ background: 'var(--accent)' }}
          />
        ) : null}
        <Blocks className="h-4 w-4" />
      </button>
    </aside>
  );
});
