import {
  AlertTriangle,
  ArrowUpRight,
  Box,
  Check,
  Eye,
  EyeOff,
  GripVertical,
  LayoutDashboard,
  Maximize2,
  Minimize2,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  type CSSProperties,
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

import { PluginSettingsView } from '@/plugins/PluginSettingsView';
import { canAcceptTransfer, isDropAppId } from '@/types/drag';
import type { DockModuleProps } from '@/types/module';
import { toPluginTabId } from '@/types/plugin';
import { fromPluginWidgetId, type WidgetId } from '@/types/widget';
import { useDragTransferState } from '@/utils/dragTransferBus';
import type { DropPlacement } from '@/utils/usePointerGridSort';
import { AppSettingsView } from '@/widgets/AppSettingsView';
import { resolveWidgetDefinition } from '@/widgets/registry';
import { useInstalledPlugins } from '@/widgets/useInstalledPlugins';
import { WidgetPickerPopover } from './components/WidgetPickerPopover';
import {
  HOME_GRID_COLS,
  HOME_ROW_PX,
  MAX_WIDGET_ROWS,
  MIN_CONTAINER_COLS,
  MIN_WIDGET_COLS,
  MIN_WIDGET_ROWS,
} from './constants';
import { useHomeStore } from './store/useHomeStore';

interface ActiveWidgetResize {
  instanceId: string;
  colSpan: number;
  rowSpan: number;
}

interface ActiveContainerResize {
  containerId: string;
  colSpan: number;
}

interface ActiveWidgetDrag {
  mode: 'move' | 'create';
  instanceId?: string;
  widgetId: WidgetId;
  x: number;
  y: number;
  targetContainerId: string | null;
  targetInstanceId: string | null;
  placement: DropPlacement;
  overNewContainer: boolean;
}

interface ActiveContainerDrag {
  containerId: string;
  x: number;
  y: number;
  targetContainerId: string | null;
  placement: DropPlacement;
}

const DRAG_THRESHOLD_PX = 5;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function formatSpanHint(cols: number): string {
  if (cols >= 12) return '整宽';
  if (cols === 6) return '半宽';
  if (cols === 4) return '1/3';
  if (cols === 8) return '2/3';
  if (cols === 3) return '1/4';
  if (cols === 9) return '3/4';
  return `${cols}/12`;
}

export const HomeModule = memo(function HomeModule({ host }: DockModuleProps) {
  const { containers, desktopStates, editMode, readOnlyError, lastFeedback, hydrated } =
    useHomeStore(
      useShallow((s) => ({
        containers: s.containers,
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
    syncInstalledPlugins,
    setEditMode,
    resetLayout,
    togglePinToDesktop,
    addContainer,
    removeContainer,
    renameContainer,
    resizeContainer,
    toggleContainerCompact,
    toggleContainerHeader,
    setAllHeadersVisible,
    reorderContainers,
    addWidgetInstance,
    removeWidgetInstance,
    resizeWidgetInstance,
    toggleWidgetInstanceHeader,
    updateWidgetInstanceTitle,
    updateWidgetInstanceConfig,
    resetWidgetInstanceConfig,
    moveWidgetInstance,
  } = useHomeStore(
    useShallow((s) => ({
      init: s.init,
      subscribeDesktopWidgets: s.subscribeDesktopWidgets,
      syncInstalledPlugins: s.syncInstalledPlugins,
      setEditMode: s.setEditMode,
      resetLayout: s.resetLayout,
      togglePinToDesktop: s.togglePinToDesktop,
      addContainer: s.addContainer,
      removeContainer: s.removeContainer,
      renameContainer: s.renameContainer,
      resizeContainer: s.resizeContainer,
      toggleContainerCompact: s.toggleContainerCompact,
      toggleContainerHeader: s.toggleContainerHeader,
      setAllHeadersVisible: s.setAllHeadersVisible,
      reorderContainers: s.reorderContainers,
      addWidgetInstance: s.addWidgetInstance,
      removeWidgetInstance: s.removeWidgetInstance,
      resizeWidgetInstance: s.resizeWidgetInstance,
      toggleWidgetInstanceHeader: s.toggleWidgetInstanceHeader,
      updateWidgetInstanceTitle: s.updateWidgetInstanceTitle,
      updateWidgetInstanceConfig: s.updateWidgetInstanceConfig,
      resetWidgetInstanceConfig: s.resetWidgetInstanceConfig,
      moveWidgetInstance: s.moveWidgetInstance,
    })),
  );

  const { plugins: installedPlugins, enabledPlugins } = useInstalledPlugins();
  const [settingsInstanceId, setSettingsInstanceId] = useState<string | null>(null);
  const [pickerContainerId, setPickerContainerId] = useState<string | null>(null);
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [canvasWidth, setCanvasWidth] = useState(620);
  const [widgetResize, setWidgetResize] = useState<ActiveWidgetResize | null>(null);
  const [containerResize, setContainerResize] = useState<ActiveContainerResize | null>(null);
  const [widgetDrag, setWidgetDrag] = useState<ActiveWidgetDrag | null>(null);
  const [containerDrag, setContainerDrag] = useState<ActiveContainerDrag | null>(null);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const lastFeedbackIdRef = useRef<number>(0);

  const { isVisible, theme, notify, openModule, acquireDragLock } = host;
  const transferState = useDragTransferState();

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const update = () => setCanvasWidth(el.clientWidth || 620);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isNarrowCanvas = canvasWidth < 400;

  const enabledPluginKey = enabledPlugins.map((p) => p.id).join(',');
  useEffect(() => {
    if (!hydrated) return;
    syncInstalledPlugins(enabledPluginKey ? enabledPluginKey.split(',') : []);
  }, [enabledPluginKey, hydrated, syncInstalledPlugins]);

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

  const pinnedWidgetIds = useMemo(() => {
    const set = new Set<string>();
    for (const st of desktopStates) {
      if (st.open) {
        set.add(st.widgetId);
      }
    }
    return set;
  }, [desktopStates]);

  // 组件右下角拖拽自由缩放（宽 3~12 栅格，高 2~8 行，实时吸附重排）
  const startWidgetResize = useCallback(
    (
      e: ReactPointerEvent<HTMLElement>,
      instanceId: string,
      initialCols: number,
      initialRows: number,
    ) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const gridEl = e.currentTarget.closest<HTMLElement>('[data-home-inner-grid="true"]');
      const gridWidth = gridEl?.getBoundingClientRect().width || 560;
      const colStep = Math.max(24, gridWidth / HOME_GRID_COLS);
      const rowStep = HOME_ROW_PX + 6;
      const startX = e.clientX;
      const startY = e.clientY;
      const releaseLock = acquireDragLock();

      let latestCols = initialCols;
      let latestRows = initialRows;
      setWidgetResize({ instanceId, colSpan: initialCols, rowSpan: initialRows });

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        const nextCols = clamp(initialCols + dx / colStep, MIN_WIDGET_COLS, HOME_GRID_COLS);
        const nextRows = clamp(initialRows + dy / rowStep, MIN_WIDGET_ROWS, MAX_WIDGET_ROWS);
        if (nextCols !== latestCols || nextRows !== latestRows) {
          latestCols = nextCols;
          latestRows = nextRows;
          setWidgetResize({ instanceId, colSpan: nextCols, rowSpan: nextRows });
        }
      };

      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        releaseLock();
        setWidgetResize(null);
        if (latestCols !== initialCols || latestRows !== initialRows) {
          void resizeWidgetInstance(instanceId, latestCols, latestRows);
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [acquireDragLock, resizeWidgetInstance],
  );

  // 容器右边/右下角拖拽缩放（宽 4~12 栅格，自动与相邻容器并排贴合）
  const startContainerResize = useCallback(
    (e: ReactPointerEvent<HTMLElement>, containerId: string, initialCols: number) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const outerWidth = canvasRef.current?.getBoundingClientRect().width || 620;
      const colStep = Math.max(32, outerWidth / HOME_GRID_COLS);
      const startX = e.clientX;
      const releaseLock = acquireDragLock();

      let latestCols = initialCols;
      setContainerResize({ containerId, colSpan: initialCols });

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const nextCols = clamp(initialCols + dx / colStep, MIN_CONTAINER_COLS, HOME_GRID_COLS);
        if (nextCols !== latestCols) {
          latestCols = nextCols;
          setContainerResize({ containerId, colSpan: nextCols });
        }
      };

      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        releaseLock();
        setContainerResize(null);
        if (latestCols !== initialCols) {
          void resizeContainer(containerId, latestCols);
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [acquireDragLock, resizeContainer],
  );

  const hitTestWidgetDrop = useCallback(
    (
      mode: 'move' | 'create',
      widgetId: WidgetId,
      instanceId: string | undefined,
      x: number,
      y: number,
    ): ActiveWidgetDrag => {
      const els = document.elementsFromPoint(x, y);
      const newZone = els.find(
        (el) => el instanceof HTMLElement && el.dataset.homeNewContainer === 'true',
      );
      if (newZone) {
        return {
          mode,
          instanceId,
          widgetId,
          x,
          y,
          targetContainerId: null,
          targetInstanceId: null,
          placement: 'after',
          overNewContainer: true,
        };
      }

      const cardEl = els.find(
        (el): el is HTMLElement =>
          el instanceof HTMLElement &&
          Boolean(el.dataset.homeInstanceId) &&
          el.dataset.homeInstanceId !== instanceId,
      );
      if (cardEl && cardEl.dataset.homeInstanceId && cardEl.dataset.homeContainerId) {
        const rect = cardEl.getBoundingClientRect();
        const midX = rect.left + rect.width / 2;
        const midY = rect.top + rect.height / 2;
        const placement: DropPlacement =
          x < midX - rect.width * 0.12 || y < midY - rect.height * 0.25 ? 'before' : 'after';
        return {
          mode,
          instanceId,
          widgetId,
          x,
          y,
          targetContainerId: cardEl.dataset.homeContainerId,
          targetInstanceId: cardEl.dataset.homeInstanceId,
          placement,
          overNewContainer: false,
        };
      }

      const containerEl = els.find(
        (el): el is HTMLElement =>
          el instanceof HTMLElement && Boolean(el.dataset.homeContainerBody),
      );
      return {
        mode,
        instanceId,
        widgetId,
        x,
        y,
        targetContainerId: containerEl?.dataset.homeContainerBody ?? null,
        targetInstanceId: null,
        placement: 'after',
        overNewContainer: false,
      };
    },
    [],
  );

  // 已有组件拖拽：同容器贴合、跨容器拖入、拖到底部拆出新容器
  const startInstanceDrag = useCallback(
    (e: ReactPointerEvent<HTMLElement>, instanceId: string, widgetId: WidgetId) => {
      if (e.button !== 0) return;
      const startX = e.clientX;
      const startY = e.clientY;
      let started = false;
      let releaseLock: (() => void) | null = null;
      let latest: ActiveWidgetDrag | null = null;

      const autoScrollCanvas = (y: number) => {
        const scroller = canvasRef.current;
        if (!scroller) return;
        const rect = scroller.getBoundingClientRect();
        const edgeZone = 56;
        if (y > rect.bottom - edgeZone) {
          scroller.scrollTop += Math.min(18, Math.max(4, (y - (rect.bottom - edgeZone)) * 0.45));
        } else if (y < rect.top + edgeZone) {
          scroller.scrollTop -= Math.min(18, Math.max(4, (rect.top + edgeZone - y) * 0.45));
        }
      };

      const onMove = (ev: PointerEvent) => {
        if (!started) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) {
            return;
          }
          started = true;
          releaseLock = acquireDragLock();
          document.body.dataset.dragging = 'true';
        }
        autoScrollCanvas(ev.clientY);
        latest = hitTestWidgetDrop('move', widgetId, instanceId, ev.clientX, ev.clientY);
        setWidgetDrag(latest);
      };

      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        if (!started) {
          setSettingsInstanceId(instanceId);
          return;
        }
        delete document.body.dataset.dragging;
        releaseLock?.();
        setWidgetDrag(null);
        if (latest?.overNewContainer) {
          void addContainer(undefined, { moveInstanceId: instanceId });
        } else if (latest?.targetContainerId) {
          void moveWidgetInstance(
            instanceId,
            latest.targetContainerId,
            latest.targetInstanceId ?? undefined,
            latest.placement,
          );
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [acquireDragLock, addContainer, hitTestWidgetDrop, moveWidgetInstance],
  );

  // 从组件库直接按住拖入首页任意容器或精确位置（支持拖出多份独立实例）
  const startLibraryDrag = useCallback(
    (e: ReactPointerEvent<HTMLElement>, widgetId: WidgetId) => {
      if (e.button !== 0) return;
      const startX = e.clientX;
      const startY = e.clientY;
      let started = false;
      let releaseLock: (() => void) | null = null;
      let latest: ActiveWidgetDrag | null = null;

      const autoScrollCanvas = (y: number) => {
        const scroller = canvasRef.current;
        if (!scroller) return;
        const rect = scroller.getBoundingClientRect();
        const edgeZone = 56;
        if (y > rect.bottom - edgeZone) {
          scroller.scrollTop += Math.min(18, Math.max(4, (y - (rect.bottom - edgeZone)) * 0.45));
        } else if (y < rect.top + edgeZone) {
          scroller.scrollTop -= Math.min(18, Math.max(4, (rect.top + edgeZone - y) * 0.45));
        }
      };

      const onMove = (ev: PointerEvent) => {
        if (!started) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) {
            return;
          }
          started = true;
          releaseLock = acquireDragLock();
          document.body.dataset.dragging = 'true';
        }
        autoScrollCanvas(ev.clientY);
        latest = hitTestWidgetDrop('create', widgetId, undefined, ev.clientX, ev.clientY);
        setWidgetDrag(latest);
      };

      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        if (!started) return;
        delete document.body.dataset.dragging;
        releaseLock?.();
        setWidgetDrag(null);
        if (latest?.overNewContainer) {
          void addContainer(undefined, { newWidgetId: widgetId });
        } else if (latest?.targetContainerId) {
          void addWidgetInstance(
            latest.targetContainerId,
            widgetId,
            latest.targetInstanceId ?? undefined,
            latest.placement,
          );
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [acquireDragLock, addContainer, addWidgetInstance, hitTestWidgetDrop],
  );

  // 容器间拖拽排序与贴合
  const startContainerDrag = useCallback(
    (e: ReactPointerEvent<HTMLElement>, containerId: string) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      let started = false;
      let releaseLock: (() => void) | null = null;
      let latest: ActiveContainerDrag | null = null;

      const onMove = (ev: PointerEvent) => {
        if (!started) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) {
            return;
          }
          started = true;
          releaseLock = acquireDragLock();
          document.body.dataset.dragging = 'true';
        }
        const els = document.elementsFromPoint(ev.clientX, ev.clientY);
        const hit = els.find(
          (el): el is HTMLElement =>
            el instanceof HTMLElement &&
            Boolean(el.dataset.homeContainerCard) &&
            el.dataset.homeContainerCard !== containerId,
        );
        let placement: DropPlacement = 'after';
        if (hit) {
          const rect = hit.getBoundingClientRect();
          placement =
            ev.clientY < rect.top + rect.height / 2 || ev.clientX < rect.left + rect.width * 0.35
              ? 'before'
              : 'after';
        }
        latest = {
          containerId,
          x: ev.clientX,
          y: ev.clientY,
          targetContainerId: hit?.dataset.homeContainerCard ?? null,
          placement,
        };
        setContainerDrag(latest);
      };

      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        if (!started) return;
        delete document.body.dataset.dragging;
        releaseLock?.();
        setContainerDrag(null);
        if (latest?.targetContainerId) {
          void reorderContainers(containerId, latest.targetContainerId, latest.placement);
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [acquireDragLock, reorderContainers],
  );

  // 打开单个首页卡片实例的独立配置页
  if (settingsInstanceId) {
    let targetPlacement = null;
    for (const c of containers) {
      const found = c.items.find((it) => it.instanceId === settingsInstanceId);
      if (found) {
        targetPlacement = found;
        break;
      }
    }

    if (targetPlacement) {
      const settingsPluginId = fromPluginWidgetId(targetPlacement.widgetId);
      if (settingsPluginId) {
        const targetPlugin = installedPlugins.find((p) => p.id === settingsPluginId);
        if (targetPlugin) {
          return (
            <PluginSettingsView
              plugin={targetPlugin}
              onBack={() => setSettingsInstanceId(null)}
              onOpenPlugin={(pid) => {
                setSettingsInstanceId(null);
                openModule(toPluginTabId(pid));
              }}
              onNotify={notify}
            />
          );
        }
      }

      const instId = targetPlacement.instanceId;
      return (
        <AppSettingsView
          widgetId={targetPlacement.widgetId}
          instanceBinding={{
            instanceId: instId,
            customTitle: targetPlacement.customTitle,
            config: targetPlacement.config,
            onChangeTitle: (title) => void updateWidgetInstanceTitle(instId, title),
            onChangeConfig: (key, val) => void updateWidgetInstanceConfig(instId, key, val),
            onResetConfig: () => void resetWidgetInstanceConfig(instId),
            onRemoveInstance: () => void removeWidgetInstance(instId),
          }}
          onBack={() => setSettingsInstanceId(null)}
          onOpenModule={(modId) => {
            setSettingsInstanceId(null);
            openModule(modId);
          }}
          onNotify={notify}
        />
      );
    }
  }

  const draggingDef = widgetDrag
    ? resolveWidgetDefinition(widgetDrag.widgetId, installedPlugins)
    : null;
  const DragGhostIcon = draggingDef?.icon;
  const draggingContainerTitle = containerDrag
    ? containers.find((c) => c.id === containerDrag.containerId)?.title || '未命名容器'
    : null;

  const anyHeaderVisible = containers.some(
    (c) => c.showHeader !== false || c.items.some((it) => it.showHeader !== false),
  );

  const handleOpenGlobalAddWidget = async () => {
    if (pickerContainerId) {
      setPickerContainerId(null);
      return;
    }
    const firstId = containers[0]?.id;
    if (firstId) {
      setPickerContainerId(firstId);
    } else {
      const newId = await addContainer('新容器');
      setPickerContainerId(newId);
    }
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2">
      {readOnlyError ? (
        <div
          className="flex shrink-0 items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs"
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

      {/* 首页顶栏：工作台标题 + 组件库 / 新容器 / 布局 */}
      <div className="flex shrink-0 items-center justify-between gap-2">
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

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void handleOpenGlobalAddWidget()}
            title="打开首页组件库（可直接拖入容器，同组件支持多份独立配置）"
            className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
            style={{
              background: pickerContainerId ? 'var(--accent-soft)' : 'var(--surface-subtle)',
              color: pickerContainerId ? 'var(--accent)' : 'var(--text-primary)',
            }}
          >
            <Plus className="h-3 w-3" />
            <span>组件库</span>
          </button>

          <button
            type="button"
            onClick={() => void addContainer()}
            title="新增独立容器（可自由缩放宽度并与其他容器贴合或分离）"
            className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
            style={{ background: 'var(--surface-subtle)', color: 'var(--text-primary)' }}
          >
            <Box className="h-3 w-3" />
            <span>新容器</span>
          </button>

          <button
            type="button"
            onClick={() => setEditMode(!editMode)}
            title={editMode ? '退出布局编辑模式' : '开启布局编辑（常显缩放角标与标题显隐控制）'}
            className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
            style={
              editMode
                ? { background: 'var(--accent)', color: 'var(--on-accent)' }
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
                布局
              </>
            )}
          </button>
        </div>
      </div>

      {/* 可拖拽首页组件库 */}
      {pickerContainerId ? (
        <WidgetPickerPopover
          targetContainerId={pickerContainerId}
          containers={containers}
          installedPlugins={installedPlugins}
          dimmed={widgetDrag?.mode === 'create'}
          onStartLibraryDrag={startLibraryDrag}
          onQuickAdd={(cid, wid) => void addWidgetInstance(cid, wid)}
          onClose={() => setPickerContainerId(null)}
        />
      ) : null}

      {/* 外层容器画布：12 栅格自由贴合 */}
      <div ref={canvasRef} className="desk-scroll min-h-0 flex-1 overflow-y-auto pr-0.5">
        {containers.length === 0 ? (
          <div
            className="flex h-48 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed px-6 text-center"
            style={{
              borderColor: 'var(--border-card)',
              background: 'var(--surface-subtle)',
            }}
          >
            <p className="text-[13px] font-semibold">工作台暂无容器</p>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              新建容器后，可从组件库拖入多个独立配置的组件
            </p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void addContainer('常用工作区')}
                className="fluent-pill cursor-pointer rounded-lg px-3 py-1 text-xs font-medium"
                style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
              >
                + 新增容器
              </button>
              <button
                type="button"
                onClick={() => void resetLayout()}
                className="fluent-pill cursor-pointer rounded-lg px-3 py-1 text-xs font-medium"
                style={{ background: 'var(--surface-card)', color: 'var(--text-primary)' }}
              >
                恢复默认布局
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-flow-dense grid-cols-12 gap-2.5 pb-2">
            {containers.map((container) => {
              const effectiveContainerCols =
                containerResize?.containerId === container.id
                  ? containerResize.colSpan
                  : container.colSpan;
              const renderedContainerSpan = isNarrowCanvas
                ? HOME_GRID_COLS
                : effectiveContainerCols;
              const isContainerBeingDragged = containerDrag?.containerId === container.id;
              const isContainerSortTarget =
                containerDrag?.targetContainerId === container.id &&
                containerDrag.containerId !== container.id;
              const isWidgetDropIntoEmpty =
                Boolean(widgetDrag) &&
                widgetDrag?.targetContainerId === container.id &&
                !widgetDrag?.targetInstanceId;
              const isResizingThisContainer = containerResize?.containerId === container.id;

              const visibleItems = container.items.filter((it) =>
                Boolean(resolveWidgetDefinition(it.widgetId, installedPlugins)),
              );
              const containerHeaderVisible = container.showHeader !== false;
              const showContainerChrome =
                editMode ||
                containerHeaderVisible ||
                isContainerSortTarget ||
                isWidgetDropIntoEmpty ||
                isResizingThisContainer ||
                visibleItems.length === 0;

              return (
                <section
                  key={container.id}
                  data-home-container-card={container.id}
                  data-home-container-body={container.id}
                  className={`group/container relative flex min-w-0 flex-col rounded-2xl border transition-all duration-150 ${
                    showContainerChrome ? 'dock-glass-pane' : ''
                  } ${isContainerBeingDragged ? 'scale-[0.98] opacity-40' : ''}`}
                  style={{
                    gridColumn: `span ${renderedContainerSpan} / span ${renderedContainerSpan}`,
                    background: isWidgetDropIntoEmpty
                      ? 'var(--accent-soft)'
                      : showContainerChrome
                        ? 'var(--surface-subtle)'
                        : 'transparent',
                    borderColor:
                      isContainerSortTarget || isWidgetDropIntoEmpty || isResizingThisContainer
                        ? 'var(--accent)'
                        : editMode
                          ? 'var(--accent-ring)'
                          : showContainerChrome
                            ? 'var(--border-card)'
                            : 'transparent',
                    borderStyle: editMode || isWidgetDropIntoEmpty ? 'dashed' : 'solid',
                    boxShadow: isContainerSortTarget
                      ? containerDrag?.placement === 'before'
                        ? 'inset 0 3px 0 0 var(--accent)'
                        : 'inset 0 -3px 0 0 var(--accent)'
                      : undefined,
                  }}
                >
                  {editMode || containerHeaderVisible ? (
                    <div
                      className="flex items-center justify-between gap-1.5 px-2.5 py-1.5"
                      style={{ borderBottom: '1px solid var(--border-divider)' }}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        <span
                          role="presentation"
                          onPointerDown={(e) => startContainerDrag(e, container.id)}
                          title="按住拖动容器顺序与相邻容器贴合"
                          className="inline-flex shrink-0 cursor-grab items-center opacity-55 transition-opacity hover:opacity-100 active:cursor-grabbing"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <GripVertical className="h-3.5 w-3.5" />
                        </span>

                        {editingTitleId === container.id ? (
                          <input
                            type="text"
                            autoFocus
                            value={titleDraft}
                            onChange={(e) => setTitleDraft(e.target.value)}
                            onBlur={() => {
                              void renameContainer(container.id, titleDraft);
                              setEditingTitleId(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                void renameContainer(container.id, titleDraft);
                                setEditingTitleId(null);
                              } else if (e.key === 'Escape') {
                                setEditingTitleId(null);
                              }
                            }}
                            className="min-w-0 flex-1 rounded px-1 py-0.5 text-[11px] font-semibold focus:outline-none"
                            style={{
                              background: 'var(--surface-input)',
                              color: 'var(--text-primary)',
                            }}
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTitleId(container.id);
                              setTitleDraft(container.title);
                            }}
                            title="点击修改容器名称"
                            className={`min-w-0 truncate text-left text-[11px] font-semibold hover:opacity-100 ${
                              containerHeaderVisible ? 'opacity-85' : 'line-through opacity-45'
                            }`}
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {container.title || '未命名容器'}
                          </button>
                        )}

                        {isResizingThisContainer || editMode ? (
                          <span
                            className="shrink-0 rounded px-1 py-px text-[9.5px] font-medium tabular-nums"
                            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                          >
                            {formatSpanHint(effectiveContainerCols)}
                          </span>
                        ) : null}
                      </div>

                      <div
                        className={`flex shrink-0 items-center gap-0.5 transition-opacity duration-150 ${
                          editMode || pickerContainerId === container.id
                            ? 'opacity-100'
                            : 'opacity-0 group-hover/container:opacity-100'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setPickerContainerId(
                              pickerContainerId === container.id ? null : container.id,
                            )
                          }
                          title="往此容器添加组件"
                          className="fluent-icon-btn inline-flex cursor-pointer items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                          style={
                            pickerContainerId === container.id
                              ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                              : undefined
                          }
                        >
                          <Plus className="h-3 w-3" />
                          <span>加组件</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void toggleContainerHeader(container.id)}
                          title={
                            containerHeaderVisible
                              ? '隐藏容器标题与外框（纯净模式，点「布局」可恢复）'
                              : '已隐藏容器标题（点击恢复显示）'
                          }
                          aria-label={containerHeaderVisible ? '隐藏容器标题' : '显示容器标题'}
                          className="fluent-icon-btn cursor-pointer rounded-md p-1"
                          style={!containerHeaderVisible ? { color: 'var(--accent)' } : undefined}
                        >
                          {containerHeaderVisible ? (
                            <Eye className="h-3 w-3" />
                          ) : (
                            <EyeOff className="h-3 w-3" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => void toggleContainerCompact(container.id)}
                          title={
                            container.compact
                              ? '当前内部紧贴（点击切为宽松间距）'
                              : '当前宽松间距（点击切为内部紧贴）'
                          }
                          aria-label="切换内部紧贴"
                          className="fluent-icon-btn cursor-pointer rounded-md p-1"
                          style={container.compact ? { color: 'var(--accent)' } : undefined}
                        >
                          {container.compact ? (
                            <Minimize2 className="h-3 w-3" />
                          ) : (
                            <Maximize2 className="h-3 w-3" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => void removeContainer(container.id)}
                          title="删除容器"
                          aria-label="删除容器"
                          className="fluent-icon-btn cursor-pointer rounded-md p-1 hover:!text-[var(--danger)]"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ) : null}

                  <div
                    data-home-inner-grid="true"
                    className={`grid flex-1 grid-flow-dense grid-cols-12 ${
                      !showContainerChrome
                        ? container.compact
                          ? 'gap-1.5 p-0'
                          : 'gap-2.5 p-0'
                        : container.compact
                          ? 'gap-1.5 p-1.5'
                          : 'gap-2.5 p-2.5'
                    }`}
                    style={{
                      gridAutoRows: `${HOME_ROW_PX}px`,
                    }}
                  >
                    {visibleItems.length === 0 ? (
                      <div
                        className="col-span-12 row-span-2 flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed text-center"
                        style={{
                          borderColor: 'var(--border-card)',
                          color: 'var(--text-muted)',
                        }}
                      >
                        <p className="text-[11px]">空容器 · 可从组件库或其他容器直接拖入组件</p>
                        <button
                          type="button"
                          onClick={() => setPickerContainerId(container.id)}
                          className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium"
                          style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                        >
                          <Plus className="h-3 w-3" />
                          打开组件库
                        </button>
                      </div>
                    ) : (
                      visibleItems.map((placement) => {
                        const def = resolveWidgetDefinition(placement.widgetId, installedPlugins);
                        if (!def) return null;
                        const Icon = def.icon;
                        const WidgetComp = def.component;
                        const pinnedDesktop = pinnedWidgetIds.has(placement.widgetId);
                        const isResizingThis = widgetResize?.instanceId === placement.instanceId;
                        const liveCols = isResizingThis ? widgetResize.colSpan : placement.colSpan;
                        const liveRows = isResizingThis ? widgetResize.rowSpan : placement.rowSpan;
                        const displayCols = isNarrowCanvas ? (liveCols <= 6 ? 6 : 12) : liveCols;

                        const isBeingDragged =
                          widgetDrag?.mode === 'move' &&
                          widgetDrag.instanceId === placement.instanceId;
                        const isSortHover =
                          widgetDrag?.targetInstanceId === placement.instanceId &&
                          widgetDrag.instanceId !== placement.instanceId;

                        const dropAppId = isDropAppId(def.targetModuleId)
                          ? def.targetModuleId
                          : undefined;
                        const canDropHere = Boolean(
                          dropAppId &&
                          transferState.active &&
                          canAcceptTransfer(dropAppId, transferState.payload),
                        );
                        const isDropHovered = Boolean(
                          dropAppId && transferState.hoveredApp === dropAppId,
                        );

                        const cardTitle = placement.customTitle?.trim() || def.name;
                        const widgetHeaderVisible = placement.showHeader !== false;

                        const cardStyle: CSSProperties = {
                          gridColumn: `span ${displayCols} / span ${displayCols}`,
                          gridRow: `span ${liveRows} / span ${liveRows}`,
                          ...(isResizingThis
                            ? {
                                borderColor: 'var(--accent)',
                                boxShadow: '0 0 0 1.5px var(--accent-ring)',
                                zIndex: 20,
                              }
                            : isSortHover
                              ? {
                                  borderColor: 'var(--accent)',
                                  boxShadow:
                                    widgetDrag?.placement === 'before'
                                      ? 'inset 3px 0 0 0 var(--accent), 0 0 0 1px var(--accent-ring)'
                                      : 'inset -3px 0 0 0 var(--accent), 0 0 0 1px var(--accent-ring)',
                                }
                              : isDropHovered
                                ? {
                                    borderColor: 'var(--accent)',
                                    boxShadow: '0 0 0 2px var(--accent-ring)',
                                    background: 'var(--accent-soft)',
                                  }
                                : canDropHere
                                  ? {
                                      borderColor: 'var(--accent-ring)',
                                      borderStyle: 'dashed',
                                    }
                                  : {}),
                        };

                        return (
                          <article
                            key={placement.instanceId}
                            data-home-instance-id={placement.instanceId}
                            data-home-widget-id={placement.widgetId}
                            data-home-container-id={container.id}
                            data-drop-app={dropAppId}
                            className={`fluent-card group relative flex min-h-0 min-w-0 flex-col gap-1.5 overflow-hidden rounded-xl p-2.5 transition-[transform,opacity,border-color,box-shadow] duration-150 ${
                              isBeingDragged ? 'scale-[0.97] opacity-35' : ''
                            } ${isDropHovered ? 'scale-[1.01]' : ''}`}
                            style={cardStyle}
                          >
                            {editMode || widgetHeaderVisible ? (
                              <header className="flex shrink-0 items-center justify-between gap-1">
                                <div
                                  onPointerDown={(e) =>
                                    startInstanceDrag(e, placement.instanceId, placement.widgetId)
                                  }
                                  title="按住拖到容器内外自动贴合 · 轻点配置此卡片（分类/筛选/名称）"
                                  className="flex min-w-0 flex-1 cursor-grab items-center gap-1.5 select-none active:cursor-grabbing"
                                >
                                  <GripVertical
                                    className={`h-3 w-3 shrink-0 transition-opacity duration-150 ${
                                      editMode
                                        ? 'inline-block opacity-60'
                                        : 'hidden group-hover:inline-block group-hover:opacity-55'
                                    }`}
                                    style={{ color: 'var(--text-muted)' }}
                                  />
                                  <span
                                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-white"
                                    style={{ background: def.accentGradient }}
                                  >
                                    <Icon className="h-3 w-3" />
                                  </span>
                                  <span
                                    className={`truncate text-[11.5px] font-semibold ${
                                      widgetHeaderVisible ? '' : 'line-through opacity-45'
                                    }`}
                                  >
                                    {cardTitle}
                                  </span>
                                  {isResizingThis ? (
                                    <span
                                      className="shrink-0 rounded px-1 py-px text-[9.5px] font-semibold tabular-nums"
                                      style={{
                                        background: 'var(--accent)',
                                        color: 'var(--on-accent)',
                                      }}
                                    >
                                      {liveCols}×{liveRows}
                                    </span>
                                  ) : null}
                                </div>

                                <div className="flex shrink-0 items-center gap-0.5">
                                  <button
                                    type="button"
                                    aria-label={
                                      widgetHeaderVisible
                                        ? `隐藏 ${cardTitle} 标题`
                                        : `显示 ${cardTitle} 标题`
                                    }
                                    title={
                                      widgetHeaderVisible
                                        ? '隐藏组件标题（界面更简洁）'
                                        : '已隐藏组件标题（点击恢复显示）'
                                    }
                                    onClick={() =>
                                      void toggleWidgetInstanceHeader(placement.instanceId)
                                    }
                                    className={`fluent-icon-btn cursor-pointer rounded-md p-1 ${
                                      editMode || !widgetHeaderVisible ? '' : 'fluent-fade-actions'
                                    }`}
                                    style={
                                      !widgetHeaderVisible ? { color: 'var(--accent)' } : undefined
                                    }
                                  >
                                    {widgetHeaderVisible ? (
                                      <Eye className="h-3 w-3" />
                                    ) : (
                                      <EyeOff className="h-3 w-3" />
                                    )}
                                  </button>

                                  <button
                                    type="button"
                                    aria-label={`${cardTitle} 设置`}
                                    title={`配置「${cardTitle}」（独立分类、筛选与标题）`}
                                    onClick={() => setSettingsInstanceId(placement.instanceId)}
                                    className="fluent-fade-actions fluent-icon-btn cursor-pointer rounded-md p-1"
                                  >
                                    <Settings2 className="h-3 w-3" />
                                  </button>

                                  <button
                                    type="button"
                                    aria-label={
                                      pinnedDesktop
                                        ? `从桌面收回 ${def.name}`
                                        : `固定 ${def.name} 到桌面`
                                    }
                                    title={
                                      pinnedDesktop ? '已固定到桌面（点击收回）' : '固定到桌面'
                                    }
                                    onClick={() => void togglePinToDesktop(placement.widgetId)}
                                    className={`fluent-icon-btn cursor-pointer rounded-md p-1 ${
                                      pinnedDesktop ? '' : 'fluent-fade-actions'
                                    }`}
                                    style={
                                      pinnedDesktop
                                        ? {
                                            background: 'var(--accent-soft)',
                                            color: 'var(--accent)',
                                          }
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

                                  {editMode ? (
                                    <button
                                      type="button"
                                      aria-label={`移出首页 ${cardTitle}`}
                                      title="从首页移除此卡片"
                                      onClick={() =>
                                        void removeWidgetInstance(placement.instanceId)
                                      }
                                      className="fluent-icon-btn cursor-pointer rounded-md p-1 hover:!text-[var(--danger)]"
                                    >
                                      <X className="h-3 w-3" />
                                    </button>
                                  ) : null}
                                </div>
                              </header>
                            ) : (
                              <div
                                className="pointer-events-none absolute top-1.5 right-1.5 z-10 flex items-center gap-0.5 rounded-lg border px-1 py-0.5 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100"
                                style={{
                                  background: 'var(--surface-overlay)',
                                  borderColor: 'var(--border-card)',
                                }}
                              >
                                <span
                                  role="presentation"
                                  onPointerDown={(e) =>
                                    startInstanceDrag(e, placement.instanceId, placement.widgetId)
                                  }
                                  title={`按住拖动「${cardTitle}」 · 轻点独立配置`}
                                  className="inline-flex cursor-grab items-center p-0.5 active:cursor-grabbing"
                                  style={{ color: 'var(--text-muted)' }}
                                >
                                  <GripVertical className="h-3 w-3" />
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void toggleWidgetInstanceHeader(placement.instanceId)
                                  }
                                  title="恢复显示组件标题"
                                  aria-label={`显示 ${cardTitle} 标题`}
                                  className="fluent-icon-btn cursor-pointer rounded p-0.5"
                                >
                                  <Eye className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setSettingsInstanceId(placement.instanceId)}
                                  title="配置此卡片"
                                  aria-label={`${cardTitle} 设置`}
                                  className="fluent-icon-btn cursor-pointer rounded p-0.5"
                                >
                                  <Settings2 className="h-3 w-3" />
                                </button>
                              </div>
                            )}

                            <div className="desk-scroll min-h-0 flex-1 overflow-y-auto pr-0.5">
                              <WidgetComp
                                mode="dashboard"
                                isVisible={isVisible}
                                size={liveCols >= 8 ? 'full' : 'half'}
                                theme={theme}
                                instanceConfig={placement.config}
                                onOpenModule={openModule}
                                acquireDragLock={acquireDragLock}
                                notify={notify}
                              />
                            </div>

                            <div
                              role="presentation"
                              onPointerDown={(e) =>
                                startWidgetResize(e, placement.instanceId, liveCols, liveRows)
                              }
                              title="按住拖角自由调整组件宽高并自动贴合"
                              className={`absolute right-0.5 bottom-0.5 flex h-4 w-4 cursor-nwse-resize items-end justify-end p-0.5 transition-opacity ${
                                editMode || isResizingThis
                                  ? 'opacity-90'
                                  : 'opacity-0 group-hover:opacity-75 hover:!opacity-100'
                              }`}
                            >
                              <span
                                className="h-2 w-2 rounded-br-[3px] border-r-2 border-b-2"
                                style={{
                                  borderColor: isResizingThis
                                    ? 'var(--accent)'
                                    : 'var(--text-muted)',
                                }}
                              />
                            </div>
                          </article>
                        );
                      })
                    )}
                  </div>

                  {!isNarrowCanvas ? (
                    <div
                      role="presentation"
                      onPointerDown={(e) =>
                        startContainerResize(e, container.id, effectiveContainerCols)
                      }
                      title="按住拖角调整容器宽度（如拖至半宽可让两个容器并排贴合）"
                      className={`absolute right-0 bottom-0 flex h-5 w-5 cursor-ew-resize items-end justify-end p-1 transition-opacity ${
                        editMode || isResizingThisContainer
                          ? 'opacity-95'
                          : 'opacity-0 group-hover/container:opacity-75 hover:!opacity-100'
                      }`}
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-br-[4px] border-r-2 border-b-2"
                        style={{
                          borderColor: isResizingThisContainer
                            ? 'var(--accent)'
                            : 'var(--accent-ring)',
                        }}
                      />
                    </div>
                  ) : null}
                </section>
              );
            })}

            {widgetDrag ? (
              <div
                data-home-new-container="true"
                className="col-span-12 flex items-center justify-center gap-1.5 rounded-2xl border border-dashed py-3 text-xs font-medium transition-colors"
                style={{
                  borderColor: widgetDrag.overNewContainer ? 'var(--accent)' : 'var(--accent-ring)',
                  background: widgetDrag.overNewContainer
                    ? 'var(--accent-soft)'
                    : 'var(--surface-subtle)',
                  color: widgetDrag.overNewContainer ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>
                  {widgetDrag.mode === 'create'
                    ? '松手放入新建独立容器'
                    : '松手放入新建独立容器（不与原容器贴合）'}
                </span>
              </div>
            ) : null}
          </div>
        )}
      </div>

      <footer
        className="flex shrink-0 items-center justify-between pt-1.5 text-[10.5px]"
        style={{
          borderTop: '1px solid var(--border-divider)',
          color: 'var(--text-muted)',
        }}
      >
        <span className="truncate">
          {editMode
            ? '拖右下角调宽高 · 点卡片标题独立配分类 · 点眼睛显隐标题'
            : '点「组件库」拖入多份组件 · 轻点卡片标题独立配置分组/筛选'}
        </span>
        {editMode ? (
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void setAllHeadersVisible(!anyHeaderVisible)}
              className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 hover:opacity-100"
              style={{ color: 'var(--accent)', background: 'var(--accent-soft)' }}
            >
              {anyHeaderVisible ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
              {anyHeaderVisible ? '隐藏全部标题' : '显示全部标题'}
            </button>
            <button
              type="button"
              onClick={() => void resetLayout()}
              className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 hover:opacity-100"
              style={{ color: 'var(--text-secondary)' }}
            >
              <RotateCcw className="h-3 w-3" />
              恢复默认
            </button>
          </div>
        ) : null}
      </footer>

      {draggingDef && widgetDrag && DragGhostIcon
        ? createPortal(
            <div
              className="pointer-events-none fixed z-50 flex items-center gap-2 rounded-xl border px-3 py-1.5 shadow-lg backdrop-blur-md"
              style={{
                left: Math.max(12, Math.min(window.innerWidth - 180, widgetDrag.x - 56)),
                top: Math.max(12, Math.min(window.innerHeight - 44, widgetDrag.y - 18)),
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
              <span className="text-[11.5px] font-semibold">
                {widgetDrag.mode === 'create' ? `+ ${draggingDef.name}` : draggingDef.name}
              </span>
            </div>,
            document.body,
          )
        : null}

      {draggingContainerTitle && containerDrag
        ? createPortal(
            <div
              className="pointer-events-none fixed z-50 flex items-center gap-1.5 rounded-xl border px-3 py-1.5 shadow-lg backdrop-blur-md"
              style={{
                left: Math.max(12, Math.min(window.innerWidth - 168, containerDrag.x - 56)),
                top: Math.max(12, Math.min(window.innerHeight - 44, containerDrag.y - 18)),
                background: 'var(--surface-panel-solid)',
                borderColor: 'var(--accent)',
                color: 'var(--text-primary)',
              }}
            >
              <Box className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
              <span className="text-[11.5px] font-semibold">容器：{draggingContainerTitle}</span>
            </div>,
            document.body,
          )
        : null}
    </section>
  );
});
