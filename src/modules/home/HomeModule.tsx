import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Columns2,
  GripVertical,
  LayoutDashboard,
  Pin,
  PinOff,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Square,
} from 'lucide-react';
import {
  memo,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';

import type { DockModuleProps } from '@/types/module';
import type { WidgetId } from '@/types/widget';
import { AppSettingsView } from '@/widgets/AppSettingsView';
import { getWidgetById } from '@/widgets/registry';
import { useHomeStore } from './store/useHomeStore';

interface ActiveCardDrag {
  widgetId: WidgetId;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  moved: boolean;
}

const DRAG_THRESHOLD_PX = 6;

export const HomeModule = memo(function HomeModule({ host }: DockModuleProps) {
  const { slots, desktopStates, editMode, readOnlyError, lastFeedback, hydrated } = useHomeStore(
    useShallow((s) => ({
      slots: s.slots,
      desktopStates: s.desktopStates,
      editMode: s.editMode,
      readOnlyError: s.readOnlyError,
      lastFeedback: s.lastFeedback,
      hydrated: s.hydrated,
    })),
  );

  const {
    init,
    subscribeDesktopWidgets,
    setEditMode,
    toggleWidgetEnabled,
    toggleWidgetSize,
    reorderWidgets,
    persistCurrentLayout,
    resetLayout,
    togglePinToDesktop,
  } = useHomeStore(
    useShallow((s) => ({
      init: s.init,
      subscribeDesktopWidgets: s.subscribeDesktopWidgets,
      setEditMode: s.setEditMode,
      toggleWidgetEnabled: s.toggleWidgetEnabled,
      toggleWidgetSize: s.toggleWidgetSize,
      reorderWidgets: s.reorderWidgets,
      persistCurrentLayout: s.persistCurrentLayout,
      resetLayout: s.resetLayout,
      togglePinToDesktop: s.togglePinToDesktop,
    })),
  );

  const [settingsWidgetId, setSettingsWidgetId] = useState<WidgetId | null>(null);
  const [draggingId, setDraggingId] = useState<WidgetId | null>(null);
  const [ghostPos, setGhostPos] = useState<{ x: number; y: number } | null>(null);

  const dragRef = useRef<ActiveCardDrag | null>(null);
  const releaseDragLockRef = useRef<(() => void) | null>(null);
  const rafRef = useRef<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lastFeedbackIdRef = useRef<number>(0);

  const { isHorizontal, isVisible, notify, openModule, acquireDragLock } = host;

  useEffect(() => {
    if (!hydrated) {
      void init();
    }
  }, [hydrated, init]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void subscribeDesktopWidgets().then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [subscribeDesktopWidgets]);

  useEffect(() => {
    if (!lastFeedback || lastFeedback.id === lastFeedbackIdRef.current) {
      return;
    }
    lastFeedbackIdRef.current = lastFeedback.id;
    notify(lastFeedback.message, lastFeedback.tone);
  }, [lastFeedback, notify]);

  const endCardDrag = useCallback(
    (commit: boolean) => {
      const current = dragRef.current;
      dragRef.current = null;
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (releaseDragLockRef.current) {
        releaseDragLockRef.current();
        releaseDragLockRef.current = null;
      }
      setDraggingId(null);
      setGhostPos(null);
      if (commit && current?.active && current.moved) {
        void persistCurrentLayout();
      }
    },
    [persistCurrentLayout],
  );

  useEffect(() => {
    return () => {
      endCardDrag(false);
    };
  }, [endCardDrag]);

  const hitTestNearestCard = useCallback((clientX: number, clientY: number): WidgetId | null => {
    const container = scrollContainerRef.current;
    if (!container) return null;
    const nodes = container.querySelectorAll<HTMLElement>('[data-home-drag-id]');
    let bestId: WidgetId | null = null;
    let bestDist = Number.POSITIVE_INFINITY;

    nodes.forEach((node) => {
      const id = node.dataset.homeDragId as WidgetId | undefined;
      if (!id) return;
      const rect = node.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        bestId = id;
        bestDist = -1;
        return;
      }
      if (bestDist < 0) return;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const d = Math.hypot(cx - clientX, cy - clientY);
      if (d < bestDist) {
        bestDist = d;
        bestId = id;
      }
    });
    return bestId;
  }, []);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;

      drag.x = e.clientX;
      drag.y = e.clientY;

      if (!drag.active) {
        if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < DRAG_THRESHOLD_PX) {
          return;
        }
        drag.active = true;
        releaseDragLockRef.current = acquireDragLock();
        setDraggingId(drag.widgetId);
      }

      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(() => {
          rafRef.current = null;
          const live = dragRef.current;
          if (!live || !live.active) return;

          setGhostPos({ x: live.x, y: live.y });

          // 贴近滚动容器上下边缘时平滑自动滚动
          const scroller = scrollContainerRef.current;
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

          const targetId = hitTestNearestCard(live.x, live.y);
          if (targetId && targetId !== live.widgetId) {
            live.moved = true;
            void reorderWidgets(live.widgetId, targetId, false);
          }
        });
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      const wasClick = !drag.active;
      const clickedId = drag.widgetId;
      endCardDrag(true);
      if (wasClick) {
        setSettingsWidgetId(clickedId);
      }
    };

    const onPointerCancel = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      endCardDrag(true);
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
    };
  }, [acquireDragLock, endCardDrag, hitTestNearestCard, reorderWidgets]);

  const startCardPointer = (widgetId: WidgetId) => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragRef.current = {
      widgetId,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      active: false,
      moved: false,
    };
  };

  const pinnedWidgetIds = useMemo(() => {
    const set = new Set<string>();
    for (const st of desktopStates) {
      if (st.open) {
        set.add(st.widgetId);
      }
    }
    return set;
  }, [desktopStates]);

  const enabledSlots = useMemo(() => slots.filter((slot) => slot.enabled), [slots]);

  // 打开单个应用/微组件的专属设置页
  if (settingsWidgetId) {
    const slot = slots.find((s) => s.id === settingsWidgetId);
    return (
      <AppSettingsView
        widgetId={settingsWidgetId}
        homeSlot={
          slot
            ? {
                enabled: slot.enabled,
                size: slot.size,
                onToggleEnabled: () => void toggleWidgetEnabled(slot.id),
                onToggleSize: () => void toggleWidgetSize(slot.id),
              }
            : undefined
        }
        onBack={() => setSettingsWidgetId(null)}
        onOpenModule={(modId) => {
          setSettingsWidgetId(null);
          openModule(modId);
        }}
        onNotify={notify}
      />
    );
  }

  const draggingDef = draggingId ? getWidgetById(draggingId) : null;
  const DragGhostIcon = draggingDef?.icon;

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2.5">
      {readOnlyError ? (
        <div
          className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs"
          style={{
            background: 'var(--danger-soft)',
            borderColor: 'var(--danger)',
            color: 'var(--danger)',
          }}
        >
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{readOnlyError}（只读保护）</span>
          </span>
          <button
            type="button"
            onClick={() => void init(true)}
            className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium"
            style={{ background: 'var(--surface-card)', color: 'var(--text-primary)' }}
          >
            <RotateCcw className="h-3 w-3" />
            重试
          </button>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <LayoutDashboard className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
          <span className="truncate text-[12.5px] font-semibold">我的工作台</span>
          {pinnedWidgetIds.size > 0 ? (
            <span
              className="shrink-0 rounded-full px-1.5 py-px text-[10px] font-medium"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              桌面 {pinnedWidgetIds.size}
            </span>
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => setEditMode(!editMode)}
          className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
          style={
            editMode
              ? { background: 'var(--accent)', color: '#ffffff' }
              : { background: 'var(--surface-subtle)', color: 'var(--text-primary)' }
          }
        >
          {editMode ? (
            <>
              <Check className="h-3 w-3" />
              完成
            </>
          ) : (
            <>
              <SlidersHorizontal className="h-3 w-3" />
              自定义
            </>
          )}
        </button>
      </div>

      {editMode ? (
        <div
          ref={scrollContainerRef}
          className="desk-scroll min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5"
        >
          <p className="px-0.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            按住左侧拖拽排序 · 点标题或设置图标进入该应用专属设置。
          </p>
          {slots.map((slot) => {
            const def = getWidgetById(slot.id);
            if (!def) return null;
            const Icon = def.icon;
            const pinnedDesktop = pinnedWidgetIds.has(slot.id);
            const isBeingDragged = draggingId === slot.id;

            return (
              <div
                key={slot.id}
                data-home-drag-id={slot.id}
                className={`fluent-card flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-all duration-150 ${
                  isBeingDragged ? 'scale-[0.98] opacity-35' : ''
                }`}
              >
                <div
                  onPointerDown={startCardPointer(slot.id)}
                  title="按住拖拉拽排序 · 轻点进入此应用设置"
                  className="flex min-w-0 flex-1 cursor-grab items-center gap-2 select-none active:cursor-grabbing"
                >
                  <GripVertical
                    className="h-3.5 w-3.5 shrink-0 opacity-50"
                    style={{ color: 'var(--text-muted)' }}
                  />
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white"
                    style={{
                      background: def.accentGradient,
                      opacity: slot.enabled ? 1 : 0.45,
                    }}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold">{def.name}</p>
                    <p className="truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      {def.description}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label={`设置 ${def.name}`}
                    title={`打开「${def.name}」专属设置`}
                    onClick={() => setSettingsWidgetId(slot.id)}
                    className="fluent-icon-btn cursor-pointer rounded-md p-1"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    <Settings2 className="h-3 w-3" />
                  </button>

                  <button
                    type="button"
                    aria-label={slot.size === 'full' ? '切换为半宽卡片' : '切换为整行卡片'}
                    title={
                      slot.size === 'full' ? '当前整行，点此切为半宽' : '当前半宽，点此切为整行'
                    }
                    onClick={() => void toggleWidgetSize(slot.id)}
                    className="fluent-icon-btn inline-flex cursor-pointer items-center gap-0.5 rounded-md px-1.5 py-1 text-[10px]"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    {slot.size === 'full' ? (
                      <Square className="h-3 w-3" />
                    ) : (
                      <Columns2 className="h-3 w-3" />
                    )}
                    <span>{slot.size === 'full' ? '整行' : '半宽'}</span>
                  </button>

                  <button
                    type="button"
                    aria-label={pinnedDesktop ? '从桌面收回' : '固定到桌面'}
                    title={pinnedDesktop ? '已固定到桌面（点击收回）' : '固定为桌面独立小组件'}
                    onClick={() => void togglePinToDesktop(slot.id)}
                    className="fluent-icon-btn cursor-pointer rounded-md p-1"
                    style={
                      pinnedDesktop
                        ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                        : { background: 'var(--surface-subtle)' }
                    }
                  >
                    {pinnedDesktop ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={slot.enabled}
                    aria-label={slot.enabled ? `隐藏 ${def.name}` : `显示 ${def.name}`}
                    onClick={() => void toggleWidgetEnabled(slot.id)}
                    className="fluent-switch relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5"
                    style={{
                      background: slot.enabled ? 'var(--accent)' : 'var(--surface-subtle-hover)',
                    }}
                  >
                    <span className="fluent-switch-thumb" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div ref={scrollContainerRef} className="desk-scroll min-h-0 flex-1 overflow-y-auto pr-0.5">
          {enabledSlots.length === 0 ? (
            <div
              className="flex h-48 flex-col items-center justify-center rounded-2xl border border-dashed px-6 text-center"
              style={{
                borderColor: 'var(--border-card)',
                background: 'var(--surface-subtle)',
              }}
            >
              <p className="text-[13px] font-semibold">首页组件已全部隐藏</p>
              <button
                type="button"
                onClick={() => setEditMode(true)}
                className="fluent-pill mt-2 cursor-pointer rounded-lg px-3 py-1 text-xs font-medium text-white"
                style={{ background: 'var(--accent)' }}
              >
                去挑选首页组件
              </button>
            </div>
          ) : (
            <div className={`grid gap-2 pb-1 ${isHorizontal ? 'grid-cols-4' : 'grid-cols-2'}`}>
              {enabledSlots.map((slot) => {
                const def = getWidgetById(slot.id);
                if (!def) return null;
                const Icon = def.icon;
                const WidgetComp = def.component;
                const pinnedDesktop = pinnedWidgetIds.has(slot.id);
                const spanClass = slot.size === 'full' ? 'col-span-2' : 'col-span-1';
                const isBeingDragged = draggingId === slot.id;

                return (
                  <article
                    key={slot.id}
                    data-home-drag-id={slot.id}
                    className={`fluent-card group flex min-w-0 flex-col gap-2 rounded-xl p-2.5 transition-all duration-150 ${spanClass} ${
                      isBeingDragged ? 'scale-[0.98] opacity-35' : ''
                    }`}
                  >
                    <header className="flex items-center justify-between gap-1">
                      <div
                        onPointerDown={startCardPointer(slot.id)}
                        title="按住拖拉拽调整卡片顺序 · 轻点打开此应用设置"
                        className="flex min-w-0 flex-1 cursor-grab items-center gap-1.5 select-none active:cursor-grabbing"
                      >
                        <GripVertical
                          className="h-3 w-3 shrink-0 opacity-0 transition-opacity duration-150 group-hover:opacity-55"
                          style={{ color: 'var(--text-muted)' }}
                        />
                        <span
                          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-white"
                          style={{ background: def.accentGradient }}
                        >
                          <Icon className="h-3 w-3" />
                        </span>
                        <span className="truncate text-[11.5px] font-semibold">{def.name}</span>
                      </div>

                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          aria-label={`${def.name} 设置`}
                          title={`打开「${def.name}」专属设置`}
                          onClick={() => setSettingsWidgetId(slot.id)}
                          className="fluent-fade-actions fluent-icon-btn cursor-pointer rounded-md p-1"
                        >
                          <Settings2 className="h-3 w-3" />
                        </button>

                        <button
                          type="button"
                          aria-label={
                            pinnedDesktop ? `从桌面收回 ${def.name}` : `固定 ${def.name} 到桌面`
                          }
                          title={pinnedDesktop ? '已固定到桌面（点击收回）' : '固定到桌面'}
                          onClick={() => void togglePinToDesktop(slot.id)}
                          className={`fluent-icon-btn cursor-pointer rounded-md p-1 ${
                            pinnedDesktop ? '' : 'fluent-fade-actions'
                          }`}
                          style={
                            pinnedDesktop
                              ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                              : undefined
                          }
                        >
                          {pinnedDesktop ? (
                            <PinOff className="h-3 w-3" />
                          ) : (
                            <Pin className="h-3 w-3" />
                          )}
                        </button>

                        {def.targetModuleId ? (
                          <button
                            type="button"
                            aria-label={`进入 ${def.name} 完整积木`}
                            title="进入完整积木"
                            onClick={() => openModule(def.targetModuleId as string)}
                            className="fluent-fade-actions fluent-icon-btn cursor-pointer rounded-md p-1"
                          >
                            <ArrowUpRight className="h-3 w-3" />
                          </button>
                        ) : null}
                      </div>
                    </header>

                    <WidgetComp
                      mode="dashboard"
                      isVisible={isVisible}
                      size={slot.size}
                      onOpenModule={openModule}
                      notify={notify}
                    />
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      <footer
        className="flex items-center justify-between pt-1.5 text-[10.5px]"
        style={{
          borderTop: '1px solid var(--border-divider)',
          color: 'var(--text-muted)',
        }}
      >
        <span>
          {editMode
            ? '拖拽调整顺序，配置自动实时保存'
            : '拖动卡片标题栏可自由排序 · 轻点标题打开应用设置'}
        </span>
        {editMode ? (
          <button
            type="button"
            onClick={() => void resetLayout()}
            className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 hover:opacity-100"
            style={{ color: 'var(--text-secondary)' }}
          >
            <RotateCcw className="h-3 w-3" />
            恢复默认
          </button>
        ) : null}
      </footer>

      {draggingDef && ghostPos && DragGhostIcon
        ? createPortal(
            <div
              className="pointer-events-none fixed z-50 flex items-center gap-2 rounded-xl border px-3 py-1.5 shadow-lg backdrop-blur-md"
              style={{
                left: Math.max(12, Math.min(window.innerWidth - 168, ghostPos.x - 56)),
                top: Math.max(12, Math.min(window.innerHeight - 44, ghostPos.y - 18)),
                background: 'var(--surface-panel-solid)',
                borderColor: 'var(--accent-ring)',
                color: 'var(--text-primary)',
              }}
            >
              <span
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-white"
                style={{ background: draggingDef.accentGradient }}
              >
                <DragGhostIcon className="h-3 w-3" />
              </span>
              <span className="text-[11.5px] font-semibold">{draggingDef.name}</span>
            </div>,
            document.body,
          )
        : null}
    </section>
  );
});
