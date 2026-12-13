import { ArrowUpRight, Droplet, GripHorizontal, Layers, Pin, X } from 'lucide-react';
import { type MouseEvent, useCallback, useEffect, useRef, useState } from 'react';

import { dockBridge } from '@/bridge/dockBridge';
import { widgetBridge } from '@/bridge/widgetBridge';
import type { DockTheme } from '@/types/dock';
import type { ToastTone } from '@/types/module';
import type { WidgetId, WidgetLayer } from '@/types/widget';
import { getWidgetById } from './registry';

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

const OPACITY_STEPS = [0.94, 0.8, 0.62] as const;

interface LocalToast {
  id: number;
  message: string;
  tone: ToastTone;
}

export function DesktopWidgetApp({ widgetId }: { widgetId: WidgetId }) {
  const def = getWidgetById(widgetId);
  const [theme, setTheme] = useState<DockTheme>('light');
  const [nativeBackdrop, setNativeBackdrop] = useState(false);
  const [layer, setLayer] = useState<WidgetLayer>('desktop');
  const [opacity, setOpacity] = useState(0.92);
  const [toast, setToast] = useState<LocalToast | null>(null);
  const toastTimerRef = useRef<number | undefined>(undefined);
  const toastSeqRef = useRef(0);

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

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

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
          setNativeBackdrop(snap.nativeBackdrop);
        }
      }),
      widgetBridge.onWidgetsChanged((states) => {
        if (disposed) return;
        const self = states.find((s) => s.widgetId === widgetId);
        if (self) {
          setLayer(self.layer);
          setOpacity(self.opacity);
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
      setNativeBackdrop(dockSnap.nativeBackdrop);
      const self = states.find((s) => s.widgetId === widgetId);
      if (self) {
        setLayer(self.layer);
        setOpacity(self.opacity);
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
    const idx = OPACITY_STEPS.findIndex((step) => Math.abs(step - opacity) < 0.08);
    const nextOpacity = OPACITY_STEPS[(idx + 1) % OPACITY_STEPS.length] ?? 0.94;
    setOpacity(nextOpacity);
    void widgetBridge.setOpacity(widgetId, nextOpacity);
    notify(`透明度 ${Math.round(nextOpacity * 100)}%`, 'info', 1200);
  };

  const handleOpenInMain = useCallback((moduleId: string) => {
    void widgetBridge.openModuleInMain(moduleId);
  }, []);

  if (!def) {
    return null;
  }

  const Icon = def.icon;
  const WidgetComp = def.component;
  const isTopmost = layer === 'topmost';

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden"
      style={{
        opacity,
        background: nativeBackdrop ? 'var(--surface-panel-native)' : 'var(--surface-panel-solid)',
        border: '1px solid var(--border-panel)',
        color: 'var(--text-primary)',
      }}
    >
      <header
        className="flex h-8 shrink-0 items-center justify-between px-2.5"
        style={{ borderBottom: '1px solid var(--border-divider)' }}
      >
        <div
          onMouseDown={handleHeaderMouseDown}
          title="按住拖动到桌面任意位置"
          className="flex min-w-0 flex-1 cursor-grab items-center gap-1.5 py-1 select-none active:cursor-grabbing"
        >
          <span
            className="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md text-white"
            style={{ background: def.accentGradient }}
          >
            <Icon className="h-2.5 w-2.5" />
          </span>
          <span className="truncate text-[11.5px] font-semibold">{def.name}</span>
          <GripHorizontal
            className="h-3 w-3 shrink-0 opacity-45"
            style={{ color: 'var(--text-muted)' }}
          />
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label={isTopmost ? '切换为贴桌面置底' : '切换为悬浮置顶'}
            title={
              isTopmost
                ? '当前悬浮置顶（点此切为贴桌面置底）'
                : '当前贴桌面置底（点此切为悬浮置顶）'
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
            aria-label="调节透明度"
            title={`调节透明度（当前 ${Math.round(opacity * 100)}%）`}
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

      <div className="desk-scroll flex min-h-0 flex-1 flex-col overflow-y-auto p-2.5">
        <WidgetComp
          mode="desktop"
          isVisible={true}
          size="full"
          onOpenModule={handleOpenInMain}
          notify={notify}
        />
      </div>

      {toast ? (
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
    </div>
  );
}
