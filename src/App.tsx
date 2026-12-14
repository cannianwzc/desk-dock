import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { widgetBridge } from '@/bridge/widgetBridge';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { SidebarShell } from '@/components/SidebarShell';
import { getModuleById, REGISTERED_MODULES } from '@/modules/registry';
import { useDockStore } from '@/store/useDockStore';
import { useToastStore } from '@/store/useToastStore';
import type { ResizeDirection } from '@/types/dock';
import type { DockModuleDefinition, DockModuleHostContext } from '@/types/module';
import type { WidgetId } from '@/types/widget';
import { getWidgetByModuleId, WIDGET_REGISTRY } from '@/widgets/registry';

const ModuleManagerPanel = lazy(() =>
  import('@/components/ModuleManagerPanel').then((m) => ({ default: m.ModuleManagerPanel })),
);
const SettingsPanel = lazy(() =>
  import('@/components/SettingsPanel').then((m) => ({ default: m.SettingsPanel })),
);
const AppSettingsView = lazy(() =>
  import('@/widgets/AppSettingsView').then((m) => ({ default: m.AppSettingsView })),
);

const CONFIGURABLE_MODULE_IDS: ReadonlySet<string> = new Set(
  WIDGET_REGISTRY.map((w) => w.targetModuleId).filter((id): id is string => Boolean(id)),
);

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

export function App() {
  const {
    hydrated,
    expanded,
    pinned,
    edge,
    theme,
    nativeBackdrop,
    enabledModules,
    activeModuleId,
    shellOverlay,
  } = useDockStore(
    useShallow((s) => ({
      hydrated: s.hydrated,
      expanded: s.expanded,
      pinned: s.pinned,
      edge: s.edge,
      theme: s.theme,
      nativeBackdrop: s.nativeBackdrop,
      enabledModules: s.enabledModules,
      activeModuleId: s.activeModuleId,
      shellOverlay: s.shellOverlay,
    })),
  );

  const {
    init,
    uploadBackgroundFile,
    clearBackground,
    setBgOpacity,
    setExpanded,
    togglePinned,
    toggleTheme,
    beginDrag,
    beginResize,
    updateResize,
    endResize,
    acquireDragLock,
    setFocusable,
    setActiveModuleId,
    setShellOverlay,
    toggleShellOverlay,
    toggleModuleEnabled,
    reorderEnabledModules,
  } = useDockStore(
    useShallow((s) => ({
      init: s.init,
      uploadBackgroundFile: s.uploadBackgroundFile,
      clearBackground: s.clearBackground,
      setBgOpacity: s.setBgOpacity,
      setExpanded: s.setExpanded,
      togglePinned: s.togglePinned,
      toggleTheme: s.toggleTheme,
      beginDrag: s.beginDrag,
      beginResize: s.beginResize,
      updateResize: s.updateResize,
      endResize: s.endResize,
      acquireDragLock: s.acquireDragLock,
      setFocusable: s.setFocusable,
      setActiveModuleId: s.setActiveModuleId,
      setShellOverlay: s.setShellOverlay,
      toggleShellOverlay: s.toggleShellOverlay,
      toggleModuleEnabled: s.toggleModuleEnabled,
      reorderEnabledModules: s.reorderEnabledModules,
    })),
  );

  const notify = useToastStore((s) => s.notify);

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void init()
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          cleanup = fn;
        }
      })
      .catch((err) => {
        console.error('[App] init error:', err);
      });
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [init]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // 响应桌面独立小组件发来的“在侧边栏打开完整积木”跳转指令
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void widgetBridge
      .onNavigateModule((moduleId) => {
        if (!disposed) {
          setActiveModuleId(moduleId);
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
  }, [setActiveModuleId]);

  // 默认保持不抢占外部应用焦点（WS_EX_NOACTIVATE），仅在文本输入框交互时动态开启聚焦输入。
  useEffect(() => {
    let lastFocusable = false;
    let focusSeq = 0;

    const syncFocusable = (next: boolean, targetToFocus?: HTMLElement) => {
      const seq = ++focusSeq;
      if (next === lastFocusable) {
        if (next && targetToFocus && document.activeElement !== targetToFocus) {
          targetToFocus.focus();
        }
        return;
      }
      lastFocusable = next;
      void setFocusable(next).then(() => {
        if (next && seq === focusSeq && targetToFocus && targetToFocus.isConnected) {
          targetToFocus.focus();
        }
      });
    };

    const handleMouseDown = (event: MouseEvent) => {
      if (isTextEditable(event.target)) {
        syncFocusable(true, event.target);
      } else {
        syncFocusable(false);
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      if (isTextEditable(event.target)) {
        syncFocusable(true, event.target);
      }
    };

    const handleFocusOut = (event: FocusEvent) => {
      if (!isTextEditable(event.relatedTarget)) {
        syncFocusable(false);
      }
    };

    window.addEventListener('mousedown', handleMouseDown, true);
    window.addEventListener('focusin', handleFocusIn, true);
    window.addEventListener('focusout', handleFocusOut, true);
    return () => {
      window.removeEventListener('mousedown', handleMouseDown, true);
      window.removeEventListener('focusin', handleFocusIn, true);
      window.removeEventListener('focusout', handleFocusOut, true);
    };
  }, [setFocusable]);

  const handleExpand = useCallback(() => {
    void setExpanded(true);
  }, [setExpanded]);

  const handleTogglePin = useCallback(() => {
    void togglePinned();
  }, [togglePinned]);

  const handleToggleTheme = useCallback(() => {
    void toggleTheme();
  }, [toggleTheme]);

  const handleBeginDrag = useCallback(() => {
    void beginDrag();
  }, [beginDrag]);

  const handleBeginResize = useCallback(
    (direction: ResizeDirection) => {
      void beginResize(direction);
    },
    [beginResize],
  );

  const handleUpdateResize = useCallback(() => {
    void updateResize();
  }, [updateResize]);

  const handleEndResize = useCallback(() => {
    void endResize();
  }, [endResize]);

  const handleReorderModules = useCallback(
    (fromId: string, toId: string) => {
      void reorderEnabledModules(fromId, toId);
    },
    [reorderEnabledModules],
  );

  const [moduleSettingsWidgetId, setModuleSettingsWidgetId] = useState<WidgetId | null>(null);

  const handleToggleModuleManager = useCallback(() => {
    setModuleSettingsWidgetId(null);
    toggleShellOverlay('modules');
  }, [toggleShellOverlay]);

  const handleToggleSettings = useCallback(() => {
    setModuleSettingsWidgetId(null);
    toggleShellOverlay('settings');
  }, [toggleShellOverlay]);

  const handleCloseOverlay = useCallback(() => {
    setModuleSettingsWidgetId(null);
    setShellOverlay('none');
  }, [setShellOverlay]);

  const handleOpenModuleSettings = useCallback((moduleId: string) => {
    const widget = getWidgetByModuleId(moduleId);
    if (widget) {
      setModuleSettingsWidgetId(widget.id);
    }
  }, []);

  const handleToggleModule = useCallback(
    (id: string) => {
      void toggleModuleEnabled(id);
    },
    [toggleModuleEnabled],
  );

  const isModuleVisible = expanded && shellOverlay === 'none';

  const hostContext = useMemo<DockModuleHostContext>(
    () => ({
      edge,
      isHorizontal: edge === 'top',
      theme,
      isVisible: isModuleVisible,
      acquireDragLock,
      notify,
      openModule: setActiveModuleId,
    }),
    [edge, theme, isModuleVisible, acquireDragLock, notify, setActiveModuleId],
  );

  const activeTabs = useMemo(
    () =>
      enabledModules
        .map((id) => getModuleById(id))
        .filter((mod): mod is DockModuleDefinition => Boolean(mod)),
    [enabledModules],
  );

  const activeModule = getModuleById(activeModuleId) ?? activeTabs[0] ?? REGISTERED_MODULES[0];
  const ActiveModuleComponent = activeModule?.component;

  // 等 Rust 确认真实 enabledModules 后再挂载后台积木服务，避免已停用积木短暂初始化又卸载
  const activeBackgroundModules = useMemo(
    () =>
      hydrated
        ? REGISTERED_MODULES.filter(
            (mod) => enabledModules.includes(mod.id) && Boolean(mod.backgroundComponent),
          )
        : [],
    [hydrated, enabledModules],
  );

  return (
    <>
      {activeBackgroundModules.map((mod) => {
        const Background = mod.backgroundComponent;
        return Background ? (
          <ErrorBoundary
            key={mod.id}
            variant="silent"
            label={`bg:${mod.id}`}
            onError={() => notify(`后台服务「${mod.name}」发生异常并已隔离`, 'warning', 3200)}
          >
            <Background />
          </ErrorBoundary>
        ) : null;
      })}

      <SidebarShell
        expanded={expanded}
        pinned={pinned}
        edge={edge}
        theme={theme}
        nativeBackdrop={nativeBackdrop}
        tabs={activeTabs}
        activeModuleId={activeModuleId}
        shellOverlay={shellOverlay}
        onExpand={handleExpand}
        onTogglePin={handleTogglePin}
        onToggleTheme={handleToggleTheme}
        onBeginDrag={handleBeginDrag}
        onBeginResize={handleBeginResize}
        onUpdateResize={handleUpdateResize}
        onEndResize={handleEndResize}
        onAcquireDragLock={acquireDragLock}
        onSelectModule={setActiveModuleId}
        onReorderModules={handleReorderModules}
        onToggleModuleManager={handleToggleModuleManager}
        onToggleSettings={handleToggleSettings}
      >
        {/* 模块主视图常驻保活：打开设置/积木管理时仅 hidden + inert，避免丢失滚动与文件拖拽监听 */}
        <div
          inert={shellOverlay !== 'none' ? true : undefined}
          className={`min-h-0 min-w-0 flex-1 flex-col ${shellOverlay === 'none' ? 'fluent-enter flex' : 'hidden'}`}
        >
          {ActiveModuleComponent && activeModule ? (
            <ErrorBoundary
              variant="module"
              resetKey={activeModule.id}
              label={activeModule.name}
              onFallbackAction={handleToggleModuleManager}
              fallbackActionLabel="积木管理"
            >
              <Suspense fallback={null}>
                <ActiveModuleComponent host={hostContext} />
              </Suspense>
            </ErrorBoundary>
          ) : null}
        </div>

        {shellOverlay === 'modules' ? (
          <div className="fluent-enter flex min-h-0 min-w-0 flex-1 flex-col">
            <ErrorBoundary
              variant="module"
              resetKey={moduleSettingsWidgetId ?? 'modules'}
              label="积木扩展管理"
              onFallbackAction={handleCloseOverlay}
              fallbackActionLabel="返回工作台"
            >
              <Suspense fallback={null}>
                {moduleSettingsWidgetId ? (
                  <AppSettingsView
                    widgetId={moduleSettingsWidgetId}
                    onBack={() => setModuleSettingsWidgetId(null)}
                    onOpenModule={(modId) => {
                      setModuleSettingsWidgetId(null);
                      setActiveModuleId(modId);
                    }}
                    onNotify={notify}
                  />
                ) : (
                  <ModuleManagerPanel
                    modules={REGISTERED_MODULES}
                    enabledModules={enabledModules}
                    configurableModuleIds={CONFIGURABLE_MODULE_IDS}
                    isHorizontal={edge === 'top'}
                    onToggleModule={handleToggleModule}
                    onOpenModule={setActiveModuleId}
                    onOpenModuleSettings={handleOpenModuleSettings}
                    onClose={handleCloseOverlay}
                  />
                )}
              </Suspense>
            </ErrorBoundary>
          </div>
        ) : null}

        {shellOverlay === 'settings' ? (
          <div className="fluent-enter flex min-h-0 min-w-0 flex-1 flex-col">
            <ErrorBoundary
              variant="module"
              resetKey="settings"
              label="系统设置"
              onFallbackAction={handleCloseOverlay}
              fallbackActionLabel="返回工作台"
            >
              <Suspense fallback={null}>
                <SettingsPanel
                  theme={theme}
                  pinned={pinned}
                  edge={edge}
                  onToggleTheme={handleToggleTheme}
                  onTogglePin={handleTogglePin}
                  onUploadBackground={uploadBackgroundFile}
                  onClearBackground={clearBackground}
                  onChangeBgOpacity={setBgOpacity}
                  onAcquireDragLock={acquireDragLock}
                  onNotify={notify}
                  onClose={handleCloseOverlay}
                />
              </Suspense>
            </ErrorBoundary>
          </div>
        ) : null}
      </SidebarShell>
    </>
  );
}

export default App;
