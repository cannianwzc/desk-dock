import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { toBridgeError } from '@/bridge/runtime';
import { systemBridge } from '@/bridge/systemBridge';
import { widgetBridge } from '@/bridge/widgetBridge';
import { DragTransferOverlay } from '@/components/DragTransferOverlay';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { SidebarShell } from '@/components/SidebarShell';
import { useHomeStore } from '@/modules/home/store/useHomeStore';
import { getModuleById, REGISTERED_MODULES } from '@/modules/registry';
import { buildPluginGradient, resolvePluginIcon } from '@/plugins/pluginIcons';
import { useDockStore } from '@/store/useDockStore';
import { usePluginStore } from '@/store/usePluginStore';
import { useToastStore } from '@/store/useToastStore';
import { usePalette } from '@/theme/usePalette';
import type { ResizeDirection } from '@/types/dock';
import type { DockModuleDefinition, DockModuleHostContext } from '@/types/module';
import { fromPluginTabId, type StoreAnnouncement, toPluginTabId } from '@/types/plugin';
import { toPluginWidgetId, type WidgetId } from '@/types/widget';
import { registerCrossAppDropExecutor } from '@/utils/dragTransferBus';
import { executeCrossAppDrop } from '@/widgets/crossAppDropHandler';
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
const PluginRuntimeHost = lazy(() =>
  import('@/plugins/PluginRuntimeHost').then((m) => ({ default: m.PluginRuntimeHost })),
);
const PluginSettingsView = lazy(() =>
  import('@/plugins/PluginSettingsView').then((m) => ({ default: m.PluginSettingsView })),
);
const FeedbackModal = lazy(() =>
  import('@/components/FeedbackModal').then((m) => ({ default: m.FeedbackModal })),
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
    hasLightBg,
    hasDarkBg,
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
      hasLightBg: s.hasLightBg,
      hasDarkBg: s.hasDarkBg,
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

  const {
    homeSlots,
    desktopWidgetStates,
    homeHydrated,
    initHome,
    toggleHomeWidgetEnabled,
    toggleHomeWidgetSize,
    togglePinToDesktop,
  } = useHomeStore(
    useShallow((s) => ({
      homeSlots: s.slots,
      desktopWidgetStates: s.desktopStates,
      homeHydrated: s.hydrated,
      initHome: s.init,
      toggleHomeWidgetEnabled: s.toggleWidgetEnabled,
      toggleHomeWidgetSize: s.toggleWidgetSize,
      togglePinToDesktop: s.togglePinToDesktop,
    })),
  );

  const homeEnabledWidgetIds = useMemo(
    () => new Set<string>(homeSlots.filter((s) => s.enabled).map((s) => s.id)),
    [homeSlots],
  );

  const pinnedDesktopWidgetIds = useMemo(
    () => new Set<string>(desktopWidgetStates.filter((s) => s.open).map((s) => s.widgetId)),
    [desktopWidgetStates],
  );

  const {
    storeUrl,
    storeName,
    announcements,
    catalog,
    catalogLoading,
    catalogError,
    installedPlugins,
    busyPluginIds,
    initPlugins,
    refreshCatalog,
    setStoreUrl,
    submitFeedback,
    installPlugin,
    setPluginEnabled,
    uninstallPlugin,
  } = usePluginStore(
    useShallow((s) => ({
      storeUrl: s.storeUrl,
      storeName: s.storeName,
      announcements: s.announcements,
      catalog: s.catalog,
      catalogLoading: s.catalogLoading,
      catalogError: s.catalogError,
      installedPlugins: s.installed,
      busyPluginIds: s.busyIds,
      initPlugins: s.init,
      refreshCatalog: s.refreshCatalog,
      setStoreUrl: s.setStoreUrl,
      submitFeedback: s.submitFeedback,
      installPlugin: s.installPlugin,
      setPluginEnabled: s.setPluginEnabled,
      uninstallPlugin: s.uninstallPlugin,
    })),
  );

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void initPlugins()
      .then((fn) => {
        if (disposed) fn();
        else cleanup = fn;
      })
      .catch((err) => {
        console.error('[App] plugin store init error:', err);
      });
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [initPlugins]);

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

  const paletteId = useDockStore((s) => s.paletteId);
  const setPalette = useDockStore((s) => s.setPalette);
  const { palettes, active: activePalette } = usePalette(theme, paletteId, installedPlugins);

  const hasActiveBg = theme === 'dark' ? hasDarkBg : hasLightBg;
  useEffect(() => {
    document.documentElement.dataset.hasBg = hasActiveBg ? 'true' : 'false';
  }, [hasActiveBg]);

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

  useEffect(() => {
    return registerCrossAppDropExecutor((targetApp, payload) =>
      executeCrossAppDrop(targetApp, payload, notify),
    );
  }, [notify]);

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
      if (fromPluginTabId(fromId) || fromPluginTabId(toId)) {
        return;
      }
      void reorderEnabledModules(fromId, toId);
    },
    [reorderEnabledModules],
  );

  const [moduleSettingsWidgetId, setModuleSettingsWidgetId] = useState<WidgetId | null>(null);
  const [settingsPluginId, setSettingsPluginId] = useState<string | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);

  const handleToggleModuleManager = useCallback(() => {
    setModuleSettingsWidgetId(null);
    setSettingsPluginId(null);
    toggleShellOverlay('modules');
  }, [toggleShellOverlay]);

  const handleToggleSettings = useCallback(() => {
    setModuleSettingsWidgetId(null);
    setSettingsPluginId(null);
    toggleShellOverlay('settings');
  }, [toggleShellOverlay]);

  const handleCloseOverlay = useCallback(() => {
    setModuleSettingsWidgetId(null);
    setSettingsPluginId(null);
    setShellOverlay('none');
  }, [setShellOverlay]);

  const handleOpenModuleSettings = useCallback((moduleId: string) => {
    const widget = getWidgetByModuleId(moduleId);
    if (widget) {
      setSettingsPluginId(null);
      setModuleSettingsWidgetId(widget.id);
    }
  }, []);

  const handleOpenPlugin = useCallback(
    (pluginId: string) => {
      setSettingsPluginId(null);
      setModuleSettingsWidgetId(null);
      setActiveModuleId(toPluginTabId(pluginId));
    },
    [setActiveModuleId],
  );

  const handleOpenPluginSettings = useCallback(
    (pluginId: string) => {
      setModuleSettingsWidgetId(null);
      setSettingsPluginId(pluginId);
      setShellOverlay('modules');
    },
    [setShellOverlay],
  );

  const handleSaveStoreUrl = useCallback(
    async (url: string) => {
      try {
        await setStoreUrl(url);
        notify('商店源地址已更新并刷新目录', 'success');
      } catch (err) {
        notify(toBridgeError(err, '更新商店源地址失败').message, 'error');
      }
    },
    [notify, setStoreUrl],
  );

  const handleInstallPlugin = useCallback(
    async (pluginId: string) => {
      try {
        const record = await installPlugin(pluginId);
        notify(`已下载并安装「${record.manifest.name}」，可直接使用`, 'success');
      } catch (err) {
        notify(toBridgeError(err, '下载安装模块失败').message, 'error', 3600);
      }
    },
    [installPlugin, notify],
  );

  const handleAnnouncementAction = useCallback(
    (item: StoreAnnouncement) => {
      const value = item.actionValue.trim();
      if (!value || item.actionType === 'none') {
        return;
      }
      if (item.actionType === 'copy') {
        void systemBridge
          .writeClipboardText(value)
          .then(() => {
            notify(`已复制：${value}`, 'success');
          })
          .catch((err) => {
            notify(toBridgeError(err, '复制失败').message, 'error');
          });
        return;
      }
      if (item.actionType === 'url') {
        void systemBridge.openExternalUrl(value).catch((err) => {
          notify(toBridgeError(err, '打开链接失败').message, 'error');
        });
        return;
      }
      if (item.actionType === 'plugin') {
        const existing = installedPlugins.find((p) => p.id === value && p.enabled);
        if (existing) {
          handleOpenPlugin(value);
        } else {
          void handleInstallPlugin(value);
        }
      }
    },
    [handleInstallPlugin, handleOpenPlugin, installedPlugins, notify],
  );

  const handleOpenFeedback = useCallback(() => {
    setFeedbackOpen(true);
  }, []);

  const handleTogglePluginEnabled = useCallback(
    async (pluginId: string, enabled: boolean) => {
      try {
        const target = installedPlugins.find((p) => p.id === pluginId);
        await setPluginEnabled(pluginId, enabled);
        if (!enabled && paletteId === toPluginTabId(pluginId)) await setPalette('wine');
        if (!enabled && activeModuleId === toPluginTabId(pluginId)) {
          setActiveModuleId('home');
        }
        notify(
          enabled
            ? `已启用「${target?.manifest.name ?? pluginId}」`
            : `已停止「${target?.manifest.name ?? pluginId}」并释放沙箱实例`,
          enabled ? 'success' : 'info',
        );
      } catch (err) {
        notify(toBridgeError(err, '切换模块运行状态失败').message, 'error');
      }
    },
    [
      activeModuleId,
      installedPlugins,
      notify,
      paletteId,
      setPalette,
      setActiveModuleId,
      setPluginEnabled,
    ],
  );

  const handleUninstallPlugin = useCallback(
    async (pluginId: string) => {
      try {
        const target = installedPlugins.find((p) => p.id === pluginId);
        await uninstallPlugin(pluginId, true);
        if (paletteId === toPluginTabId(pluginId)) await setPalette('wine');
        if (activeModuleId === toPluginTabId(pluginId)) {
          setActiveModuleId('home');
        }
        if (settingsPluginId === pluginId) {
          setSettingsPluginId(null);
        }
        notify(`已彻底卸载「${target?.manifest.name ?? pluginId}」`, 'info');
      } catch (err) {
        notify(toBridgeError(err, '卸载模块失败').message, 'error');
      }
    },
    [
      activeModuleId,
      installedPlugins,
      notify,
      setActiveModuleId,
      settingsPluginId,
      paletteId,
      setPalette,
      uninstallPlugin,
    ],
  );

  const handleRequestPluginFocus = useCallback(() => {
    void setFocusable(true);
  }, [setFocusable]);

  const handleTogglePluginHome = useCallback(
    async (pluginId: string) => {
      if (!homeHydrated) {
        await initHome();
      }
      const widgetId = toPluginWidgetId(pluginId);
      const wasEnabled = homeEnabledWidgetIds.has(widgetId);
      await toggleHomeWidgetEnabled(widgetId);
      const target = installedPlugins.find((p) => p.id === pluginId);
      notify(
        wasEnabled
          ? `已将「${target?.manifest.name ?? pluginId}」从首页移出`
          : `已将「${target?.manifest.name ?? pluginId}」添加到「我的工作台」首页`,
        wasEnabled ? 'info' : 'success',
      );
    },
    [
      homeEnabledWidgetIds,
      homeHydrated,
      initHome,
      installedPlugins,
      notify,
      toggleHomeWidgetEnabled,
    ],
  );

  const handleTogglePluginDesktop = useCallback(
    async (pluginId: string) => {
      const widgetId = toPluginWidgetId(pluginId);
      await togglePinToDesktop(widgetId);
    },
    [togglePinToDesktop],
  );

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

  const activeTabs = useMemo(() => {
    const builtinTabs = enabledModules
      .map((id) => getModuleById(id))
      .filter((mod): mod is DockModuleDefinition => Boolean(mod));

    const fallbackComponent = REGISTERED_MODULES[0]?.component ?? (() => null);
    const pluginTabs: DockModuleDefinition[] = installedPlugins
      .filter((item) => item.enabled)
      .map((item) => ({
        id: toPluginTabId(item.id),
        name: item.manifest.name,
        description: item.manifest.description,
        version: item.manifest.version,
        category: 'utility',
        accentGradient: buildPluginGradient(
          item.manifest.accentColor,
          item.manifest.accentGradient,
        ),
        icon: resolvePluginIcon(item.manifest.iconName),
        enabledByDefault: false,
        component: fallbackComponent,
      }));

    return [...builtinTabs, ...pluginTabs];
  }, [enabledModules, installedPlugins]);

  const activePluginId = fromPluginTabId(activeModuleId);
  const activePlugin = useMemo(
    () =>
      activePluginId
        ? (installedPlugins.find((item) => item.id === activePluginId && item.enabled) ?? null)
        : null,
    [activePluginId, installedPlugins],
  );

  const settingsPlugin = useMemo(
    () =>
      settingsPluginId
        ? (installedPlugins.find((item) => item.id === settingsPluginId) ?? null)
        : null,
    [installedPlugins, settingsPluginId],
  );

  useEffect(() => {
    if (activePluginId && !activePlugin) {
      setActiveModuleId('home');
    }
  }, [activePlugin, activePluginId, setActiveModuleId]);

  const activeModule = activePlugin
    ? null
    : (getModuleById(activeModuleId) ?? activeTabs[0] ?? REGISTERED_MODULES[0]);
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
          {activePlugin ? (
            <ErrorBoundary
              variant="module"
              resetKey={`plugin:${activePlugin.id}:${activePlugin.installedAt}`}
              label={activePlugin.manifest.name}
              onFallbackAction={handleToggleModuleManager}
              fallbackActionLabel="积木与商店"
            >
              <Suspense fallback={null}>
                <PluginRuntimeHost
                  plugin={activePlugin}
                  theme={theme}
                  pinnedDesktop={pinnedDesktopWidgetIds.has(toPluginWidgetId(activePlugin.id))}
                  onNotify={notify}
                  onRequestFocus={handleRequestPluginFocus}
                  onTogglePinDesktop={(pid) => void handleTogglePluginDesktop(pid)}
                  onOpenSettings={handleOpenPluginSettings}
                  onStopPlugin={(pid) => void handleTogglePluginEnabled(pid, false)}
                />
              </Suspense>
            </ErrorBoundary>
          ) : ActiveModuleComponent && activeModule ? (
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
              resetKey={settingsPlugin?.id ?? moduleSettingsWidgetId ?? 'modules'}
              label="积木扩展与商店"
              onFallbackAction={handleCloseOverlay}
              fallbackActionLabel="返回工作台"
            >
              <Suspense fallback={null}>
                {settingsPlugin ? (
                  <PluginSettingsView
                    plugin={settingsPlugin}
                    busy={Boolean(busyPluginIds[settingsPlugin.id])}
                    homeSlot={(() => {
                      const wid = toPluginWidgetId(settingsPlugin.id);
                      const slot = homeSlots.find((s) => s.id === wid);
                      return {
                        enabled: Boolean(slot?.enabled),
                        size: slot?.size ?? 'full',
                        onToggleEnabled: () => void handleTogglePluginHome(settingsPlugin.id),
                        onToggleSize: () => void toggleHomeWidgetSize(wid),
                      };
                    })()}
                    onBack={() => setSettingsPluginId(null)}
                    onOpenPlugin={handleOpenPlugin}
                    onToggleEnabled={(pid, en) => void handleTogglePluginEnabled(pid, en)}
                    onUninstall={(pid) => void handleUninstallPlugin(pid)}
                    onNotify={notify}
                  />
                ) : moduleSettingsWidgetId ? (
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
                    installedPlugins={installedPlugins}
                    homeWidgetIds={homeEnabledWidgetIds}
                    pinnedDesktopWidgetIds={pinnedDesktopWidgetIds}
                    storeUrl={storeUrl}
                    storeName={storeName}
                    announcements={announcements}
                    catalog={catalog}
                    catalogLoading={catalogLoading}
                    catalogError={catalogError}
                    busyPluginIds={busyPluginIds}
                    onAcquireDragLock={acquireDragLock}
                    onToggleModule={handleToggleModule}
                    onReorderModules={handleReorderModules}
                    onOpenModule={setActiveModuleId}
                    onOpenModuleSettings={handleOpenModuleSettings}
                    onRefreshCatalog={() => void refreshCatalog()}
                    onSaveStoreUrl={handleSaveStoreUrl}
                    onAnnouncementAction={handleAnnouncementAction}
                    onOpenFeedback={handleOpenFeedback}
                    onInstallPlugin={handleInstallPlugin}
                    onTogglePluginEnabled={handleTogglePluginEnabled}
                    onTogglePluginHome={handleTogglePluginHome}
                    onTogglePluginDesktop={handleTogglePluginDesktop}
                    onUninstallPlugin={handleUninstallPlugin}
                    onOpenPlugin={handleOpenPlugin}
                    onOpenPluginSettings={handleOpenPluginSettings}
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
                  palettes={palettes}
                  activePalette={activePalette}
                  onSelectPalette={setPalette}
                  theme={theme}
                  pinned={pinned}
                  edge={edge}
                  onToggleTheme={handleToggleTheme}
                  onTogglePin={handleTogglePin}
                  onUploadBackground={uploadBackgroundFile}
                  onClearBackground={clearBackground}
                  onChangeBgOpacity={setBgOpacity}
                  onAcquireDragLock={acquireDragLock}
                  onOpenFeedback={handleOpenFeedback}
                  onNotify={notify}
                  onClose={handleCloseOverlay}
                />
              </Suspense>
            </ErrorBoundary>
          </div>
        ) : null}
      </SidebarShell>
      <Suspense fallback={null}>
        <FeedbackModal
          open={feedbackOpen}
          storeUrl={storeUrl}
          onAcquireDragLock={acquireDragLock}
          onSubmit={submitFeedback}
          onSuccess={() => {
            notify('感谢你的反馈！已成功送达 DeskDock 服务端', 'success', 3200);
          }}
          onClose={() => setFeedbackOpen(false)}
        />
      </Suspense>
      <DragTransferOverlay />
    </>
  );
}

export default App;
