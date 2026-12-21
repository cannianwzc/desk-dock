import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Droplet,
  GripHorizontal,
  Layers,
  Pin,
  X,
} from 'lucide-react';
import {
  type CSSProperties,
  type MouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import { dockBridge } from '@/bridge/dockBridge';
import { storageBridge } from '@/bridge/storageBridge';
import { widgetBridge } from '@/bridge/widgetBridge';
import { ResizeHandles } from '@/components/ResizeHandles';
import { usePalette } from '@/theme/usePalette';
import type { DesktopOrganizerConfig, VirtualBoxConfig } from '@/types/desktopOrganizer';
import type { DockTheme, ResizeDirection } from '@/types/dock';
import type { ToastTone } from '@/types/module';
import { fromDesktopBoxWidgetId, type WidgetId, type WidgetLayer } from '@/types/widget';
import {
  createDefaultOrganizerConfig,
  DESKTOP_ORGANIZER_MODULE_ID,
  sanitizeOrganizerConfig,
} from '@/utils/desktopOrganizer';
import { resolveDesktopBoxIcon } from './desktopBoxIcons';
import { resolveWidgetDefinition } from './registry';
import { useInstalledPlugins } from './useInstalledPlugins';

const TEXT_INPUT_TYPES = new Set([
  '',
  'text',
  'search',
  'url',
  'tel',
  'email',
  'password',
  'number',
]);

function isTextEditable(el: EventTarget | null): el is HTMLElement {
  if (el instanceof HTMLTextAreaElement) {
    return !el.readOnly && !el.disabled;
  }
  if (el instanceof HTMLInputElement) {
    return !el.readOnly && !el.disabled && TEXT_INPUT_TYPES.has((el.type || 'text').toLowerCase());
  }
  return el instanceof HTMLElement && el.isContentEditable;
}

const OPACITY_STEPS = [0.06, 0.18, 0.42, 0.76] as const;
const WIDGET_RESIZE_DIRECTIONS: readonly ResizeDirection[] = [
  'n',
  's',
  'e',
  'w',
  'ne',
  'nw',
  'se',
  'sw',
];

interface LocalToast {
  id: number;
  message: string;
  tone: ToastTone;
}

export function DesktopWidgetApp({ widgetId }: { widgetId: WidgetId }) {
  const { plugins: installedPlugins } = useInstalledPlugins();
  const boxId = fromDesktopBoxWidgetId(widgetId);
  const [boxMeta, setBoxMeta] = useState<VirtualBoxConfig | null>(null);
  const def = resolveWidgetDefinition(widgetId, installedPlugins);
  const [theme, setTheme] = useState<DockTheme>('dark');
  const [paletteId, setPaletteId] = useState('wine');
  const [nativeBackdrop, setNativeBackdrop] = useState(false);
  const [layer, setLayer] = useState<WidgetLayer>('desktop');
  const [opacity, setOpacity] = useState(0.18);
  const [collapsed, setCollapsed] = useState(false);
  const [toast, setToast] = useState<LocalToast | null>(null);
  const toastTimerRef = useRef<number | undefined>(undefined);
  const toastSeqRef = useRef(0);
  const lastHeaderDownAtRef = useRef(0);

  const notify = useCallback((message: string, tone: ToastTone = 'info', durationMs = 1800) => {
    const id = ++toastSeqRef.current;
    setToast({ id, message, tone });
    if (toastTimerRef.current !== undefined) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = undefined;
      setToast((curr) => (curr?.id === id ? null : curr));
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== undefined) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  usePalette(theme, paletteId, installedPlugins);

  useEffect(() => {
    if (!boxId) {
      setBoxMeta(null);
      return;
    }
    let disposed = false;
    let unlisten: (() => void) | undefined;

    const loadMeta = async () => {
      const loaded = await storageBridge.loadModule<DesktopOrganizerConfig>(
        DESKTOP_ORGANIZER_MODULE_ID,
        createDefaultOrganizerConfig(),
        sanitizeOrganizerConfig,
      );
      if (disposed) return;
      const cfg =
        loaded.status === 'loaded' || loaded.status === 'empty'
          ? sanitizeOrganizerConfig(loaded.data)
          : createDefaultOrganizerConfig();
      setBoxMeta(cfg.boxes.find((b) => b.id === boxId) ?? null);
    };

    void loadMeta();
    void storageBridge
      .onModuleUpdated(DESKTOP_ORGANIZER_MODULE_ID, () => {
        if (!disposed) {
          void loadMeta();
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [boxId]);

  useEffect(() => {
    let disposed = false;
    let unlistenDock: (() => void) | undefined;
    let unlistenWidgets: (() => void) | undefined;

    void Promise.all([
      dockBridge.getState(),
      widgetBridge.listStates(),
      dockBridge.onStateChanged((snap) => {
        if (!disposed) {
          setTheme(snap.theme);
          setPaletteId(snap.paletteId);
          setNativeBackdrop(snap.nativeBackdrop);
        }
      }),
      widgetBridge.onWidgetsChanged((states) => {
        if (disposed) return;
        const self = states.find((s) => s.widgetId === widgetId);
        if (self) {
          setLayer(self.layer);
          setOpacity(self.opacity);
          setCollapsed(Boolean(self.collapsed));
        }
      }),
    ]).then(([dockSnap, states, uDock, uWidgets]) => {
      if (disposed) {
        uDock();
        uWidgets();
        return;
      }
      unlistenDock = uDock;
      unlistenWidgets = uWidgets;
      setTheme(dockSnap.theme);
      setPaletteId(dockSnap.paletteId);
      setNativeBackdrop(dockSnap.nativeBackdrop);
      const self = states.find((s) => s.widgetId === widgetId);
      if (self) {
        setLayer(self.layer);
        setOpacity(self.opacity);
        setCollapsed(Boolean(self.collapsed));
      }
    });

    return () => {
      disposed = true;
      unlistenDock?.();
      unlistenWidgets?.();
    };
  }, [widgetId]);

  // 与主侧边栏一致：默认不抢占外部应用焦点，仅点击输入框时允许输入
  useEffect(() => {
    let lastFocusable = false;
    let seqCounter = 0;

    const syncFocusable = (next: boolean, target?: HTMLElement) => {
      const seq = ++seqCounter;
      if (next === lastFocusable) {
        if (next && target && document.activeElement !== target) {
          target.focus();
        }
        return;
      }
      lastFocusable = next;
      void widgetBridge.setFocusable(widgetId, next).then(() => {
        if (next && seq === seqCounter && target && target.isConnected) {
          target.focus();
        }
      });
    };

    const onMouseDown = (e: globalThis.MouseEvent) => {
      if (isTextEditable(e.target)) {
        syncFocusable(true, e.target);
      } else {
        syncFocusable(false);
      }
    };
    const onFocusIn = (e: FocusEvent) => {
      if (isTextEditable(e.target)) {
        syncFocusable(true, e.target);
      }
    };
    const onFocusOut = (e: FocusEvent) => {
      if (!isTextEditable(e.relatedTarget)) {
        syncFocusable(false);
      }
    };

    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('focusout', onFocusOut, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('focusin', onFocusIn, true);
      window.removeEventListener('focusout', onFocusOut, true);
    };
  }, [widgetId]);

  const handleHeaderMouseDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    const now = Date.now();
    if (now - lastHeaderDownAtRef.current < 320) {
      lastHeaderDownAtRef.current = 0;
      e.preventDefault();
      handleToggleCollapsed();
      return;
    }
    lastHeaderDownAtRef.current = now;
    void widgetBridge.beginDrag(widgetId);
    const persistOnce = () => {
      window.removeEventListener('mouseup', persistOnce);
      void widgetBridge.persistBounds(widgetId);
    };
    window.addEventListener('mouseup', persistOnce, { once: true });
    window.setTimeout(() => {
      void widgetBridge.persistBounds(widgetId);
    }, 350);
  };

  const handleToggleLayer = () => {
    const nextLayer: WidgetLayer = layer === 'desktop' ? 'topmost' : 'desktop';
    setLayer(nextLayer);
    void widgetBridge
      .setLayer(widgetId, nextLayer)
      .then(() => {
        notify(nextLayer === 'topmost' ? '已切换为悬浮置顶' : '已切换为贴桌面置底', 'info');
      })
      .catch(() => {
        setLayer(layer);
      });
  };

  const handleCycleOpacity = () => {
    let closestIdx = 0;
    let bestDiff = Number.POSITIVE_INFINITY;
    OPACITY_STEPS.forEach((step, idx) => {
      const diff = Math.abs(step - opacity);
      if (diff < bestDiff) {
        bestDiff = diff;
        closestIdx = idx;
      }
    });
    const nextOpacity = OPACITY_STEPS[(closestIdx + 1) % OPACITY_STEPS.length] ?? 0.18;
    setOpacity(nextOpacity);
    void widgetBridge.setOpacity(widgetId, nextOpacity);
    const label =
      nextOpacity <= 0.1
        ? '极简透明框'
        : nextOpacity <= 0.25
          ? '清透透明框'
          : nextOpacity <= 0.5
            ? '半透玻璃'
            : '高对比卡片';
    notify(`${label}（底色 ${Math.round(nextOpacity * 100)}%）`, 'info', 1400);
  };

  const handleToggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    void widgetBridge.setCollapsed(widgetId, next).catch(() => {
      setCollapsed(collapsed);
    });
  };

  const handleOpenInMain = useCallback((moduleId: string) => {
    void widgetBridge.openModuleInMain(moduleId);
  }, []);

  const handleBeginResize = useCallback(
    (direction: ResizeDirection) => {
      void widgetBridge.beginResize(widgetId, direction);
    },
    [widgetId],
  );

  const handleUpdateResize = useCallback(() => {
    void widgetBridge.updateResize(widgetId);
  }, [widgetId]);

  const handleEndResize = useCallback(() => {
    void widgetBridge.endResize(widgetId);
  }, [widgetId]);

  const handleRequestFocus = useCallback(() => {
    void widgetBridge.setFocusable(widgetId, true);
  }, [widgetId]);

  if (!def) {
    return null;
  }

  const Icon = boxMeta ? resolveDesktopBoxIcon(boxMeta.iconKey) : def.icon;
  const displayTitle = boxMeta?.name ?? def.name;
  const displayAccent = boxMeta?.accentGradient ?? def.accentGradient;
  const WidgetComp = def.component;
  const isTopmost = layer === 'topmost';
  const isLight = theme === 'light';
  const bgAlpha = Math.max(0.04, Math.min(0.92, opacity));

  const glass = (tone: 'card' | 'panel', alpha: number) =>
    `color-mix(in srgb, var(--tone-${tone}) ${Math.round(alpha * 100)}%, transparent)`;
  const desktopTransparentVars = !isTopmost
    ? ({
        '--surface-card': glass('card', Math.min(0.55, bgAlpha + 0.14)),
        '--surface-card-hover': glass('card', Math.min(0.76, bgAlpha + 0.28)),
        '--surface-subtle': glass('card', 0.24),
        '--surface-subtle-hover': glass('card', 0.4),
        '--surface-input': glass('card', 0.38),
        '--border-card': isLight ? 'rgba(255, 255, 255, 0.42)' : 'rgba(255, 255, 255, 0.18)',
        '--border-divider': isLight ? 'rgba(255, 255, 255, 0.35)' : 'rgba(255, 255, 255, 0.14)',
        '--shadow-card': 'none',
      } as CSSProperties)
    : undefined;

  const containerStyle: CSSProperties = isTopmost
    ? {
        backgroundColor: nativeBackdrop
          ? 'var(--surface-panel-native)'
          : glass('panel', Math.max(0.68, bgAlpha)),
        border: '1px solid var(--border-panel)',
        color: 'var(--text-primary)',
      }
    : {
        ...desktopTransparentVars,
        backgroundColor: glass('panel', bgAlpha),
        border: isLight
          ? '1px solid rgba(255, 255, 255, 0.56)'
          : '1px solid rgba(255, 255, 255, 0.24)',
        boxShadow: isLight
          ? 'inset 0 1px 0 rgba(255, 255, 255, 0.55)'
          : 'inset 0 1px 0 rgba(255, 255, 255, 0.14)',
        color: 'var(--text-primary)',
        textShadow: isLight
          ? '0 1px 2px rgba(255, 255, 255, 0.55)'
          : '0 1px 3px rgba(0, 0, 0, 0.55)',
      };

  return (
    <div
      className={`group/widget relative flex h-full w-full flex-col overflow-hidden rounded-[12px] ${isTopmost ? 'dock-shell' : ''}`}
      style={containerStyle}
    >
      <header
        className="flex h-8 shrink-0 items-center justify-between px-2.5"
        style={collapsed ? undefined : { borderBottom: '1px solid var(--border-divider)' }}
      >
        <div
          onMouseDown={handleHeaderMouseDown}
          title="按住拖动到桌面任意位置 · 双击卷起/展开"
          className="flex min-w-0 flex-1 cursor-grab items-center gap-1.5 py-1 select-none active:cursor-grabbing"
        >
          <span
            className="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md text-white"
            style={{ background: displayAccent }}
          >
            <Icon className="h-2.5 w-2.5" />
          </span>
          <span className="truncate text-[11.5px] font-semibold">{displayTitle}</span>
          <GripHorizontal
            className="h-3 w-3 shrink-0 opacity-45"
            style={{ color: 'var(--text-muted)' }}
          />
        </div>

        <div className="flex shrink-0 items-center gap-0.5 opacity-55 transition-opacity duration-150 group-hover/widget:opacity-100">
          <button
            type="button"
            aria-label={collapsed ? '展开盒子' : '卷起为标题条'}
            title={collapsed ? '展开内容（或双击标题栏）' : '卷起为细标题条（或双击标题栏）'}
            onClick={handleToggleCollapsed}
            className="fluent-icon-btn cursor-pointer rounded-md p-1"
          >
            {collapsed ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
          </button>

          <button
            type="button"
            aria-label={isTopmost ? '切换为贴桌面背景' : '切换为悬浮置顶'}
            title={
              isTopmost
                ? '当前悬浮置顶（点此切为贴桌面背景透明框）'
                : '当前贴桌面背景（Win+D 显示桌面不消失 · 点此切为悬浮置顶）'
            }
            onClick={handleToggleLayer}
            className="fluent-icon-btn cursor-pointer rounded-md p-1"
            style={
              isTopmost ? { background: 'var(--accent-soft)', color: 'var(--accent)' } : undefined
            }
          >
            {isTopmost ? <Pin className="h-3 w-3" /> : <Layers className="h-3 w-3" />}
          </button>

          <button
            type="button"
            aria-label="调节透明框底色浓度"
            title={`调节透明框底色浓度（当前 ${Math.round(bgAlpha * 100)}%）`}
            onClick={handleCycleOpacity}
            className="fluent-icon-btn cursor-pointer rounded-md p-1"
          >
            <Droplet className="h-3 w-3" />
          </button>

          {def.targetModuleId ? (
            <button
              type="button"
              aria-label="在侧边栏打开完整积木"
              title="在侧边栏打开完整积木"
              onClick={() => handleOpenInMain(def.targetModuleId as string)}
              className="fluent-icon-btn cursor-pointer rounded-md p-1"
            >
              <ArrowUpRight className="h-3 w-3" />
            </button>
          ) : null}

          <button
            type="button"
            aria-label="从桌面收回"
            title="从桌面收回"
            onClick={() => void widgetBridge.closeWidget(widgetId)}
            className="fluent-icon-btn cursor-pointer rounded-md p-1"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </header>

      {!collapsed ? (
        <div className="desk-scroll flex min-h-0 flex-1 flex-col overflow-y-auto p-2.5">
          <WidgetComp
            mode="desktop"
            isVisible={true}
            size="full"
            theme={theme}
            styleRevision={`${layer}:${bgAlpha.toFixed(2)}`}
            onOpenModule={handleOpenInMain}
            onRequestFocus={handleRequestFocus}
            notify={notify}
          />
        </div>
      ) : null}

      {toast && !collapsed ? (
        <div
          key={toast.id}
          role="status"
          className="fluent-enter pointer-events-none absolute right-2 bottom-2 left-2 z-20 truncate rounded-lg border px-2 py-1 text-center text-[10.5px] font-medium shadow-sm"
          style={{
            background: 'var(--surface-panel-solid)',
            borderColor:
              toast.tone === 'error'
                ? 'var(--danger)'
                : toast.tone === 'success'
                  ? 'var(--success)'
                  : 'var(--accent-ring)',
            color:
              toast.tone === 'error'
                ? 'var(--danger)'
                : toast.tone === 'success'
                  ? 'var(--success)'
                  : 'var(--accent)',
          }}
        >
          {toast.message}
        </div>
      ) : null}
      {!collapsed ? (
        <ResizeHandles
          directions={WIDGET_RESIZE_DIRECTIONS}
          onBeginResize={handleBeginResize}
          onUpdateResize={handleUpdateResize}
          onEndResize={handleEndResize}
          cornerHint="se"
        />
      ) : null}
    </div>
  );
}
