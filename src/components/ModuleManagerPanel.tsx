import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Download,
  GripVertical,
  LayoutDashboard,
  Loader2,
  MessageSquarePlus,
  Package,
  Pin,
  PinOff,
  Power,
  RefreshCw,
  Settings2,
  Store,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { StoreAnnouncementBar } from '@/components/StoreAnnouncementBar';
import { buildPluginGradient, resolvePluginIcon } from '@/plugins/pluginIcons';
import {
  type DockModuleCategory,
  type DockModuleDefinition,
  MODULE_CATEGORIES,
} from '@/types/module';
import {
  type InstalledPluginRecord,
  PERMISSION_LABELS,
  type StoreAnnouncement,
  type StoreModuleSummary,
} from '@/types/plugin';
import { toPluginWidgetId } from '@/types/widget';
import { usePointerGridSort } from '@/utils/usePointerGridSort';

type PanelTab = 'installed' | 'store';
type ModuleFilter = 'all' | 'enabled' | DockModuleCategory;

interface ModuleManagerPanelProps {
  modules: readonly DockModuleDefinition[];
  enabledModules: string[];
  configurableModuleIds?: ReadonlySet<string>;
  isHorizontal: boolean;
  installedPlugins: InstalledPluginRecord[];
  homeWidgetIds?: ReadonlySet<string>;
  pinnedDesktopWidgetIds?: ReadonlySet<string>;
  storeUrl: string;
  storeName: string;
  announcements: StoreAnnouncement[];
  catalog: StoreModuleSummary[];
  catalogLoading: boolean;
  catalogError: string | null;
  busyPluginIds: Record<string, boolean>;
  onAcquireDragLock: () => () => void;
  onToggleModule: (moduleId: string) => void;
  onReorderModules: (fromId: string, toId: string) => void;
  onOpenModule: (moduleId: string) => void;
  onOpenModuleSettings?: (moduleId: string) => void;
  onRefreshCatalog: () => void;
  onSaveStoreUrl: (url: string) => Promise<void>;
  onAnnouncementAction: (announcement: StoreAnnouncement) => void;
  onOpenFeedback: () => void;
  onInstallPlugin: (pluginId: string) => Promise<void>;
  onTogglePluginEnabled: (pluginId: string, enabled: boolean) => Promise<void>;
  onTogglePluginHome?: (pluginId: string) => Promise<void>;
  onTogglePluginDesktop?: (pluginId: string) => Promise<void>;
  onUninstallPlugin: (pluginId: string) => Promise<void>;
  onOpenPlugin: (pluginId: string) => void;
  onOpenPluginSettings: (pluginId: string) => void;
  onClose: () => void;
}

const FILTER_TABS: readonly { id: ModuleFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'enabled', label: '已启用' },
  ...(Object.entries(MODULE_CATEGORIES) as [DockModuleCategory, { label: string }][]).map(
    ([id, meta]) => ({ id, label: meta.label }),
  ),
];

export function ModuleManagerPanel({
  modules,
  enabledModules,
  configurableModuleIds,
  isHorizontal,
  installedPlugins,
  homeWidgetIds,
  pinnedDesktopWidgetIds,
  storeUrl: _storeUrl,
  storeName,
  announcements,
  catalog,
  catalogLoading,
  catalogError,
  busyPluginIds,
  onAcquireDragLock,
  onToggleModule,
  onReorderModules,
  onOpenModule,
  onOpenModuleSettings,
  onRefreshCatalog,
  onSaveStoreUrl: _onSaveStoreUrl,
  onAnnouncementAction,
  onOpenFeedback,
  onInstallPlugin,
  onTogglePluginEnabled,
  onTogglePluginHome,
  onTogglePluginDesktop,
  onUninstallPlugin,
  onOpenPlugin,
  onOpenPluginSettings,
  onClose,
}: ModuleManagerPanelProps) {
  const [activeTab, setActiveTab] = useState<PanelTab>('installed');
  const [filter, setFilter] = useState<ModuleFilter>('all');
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const autoFetchedRef = useRef(false);

  useEffect(() => {
    if (activeTab === 'store' && !autoFetchedRef.current && catalog.length === 0) {
      autoFetchedRef.current = true;
      onRefreshCatalog();
    }
  }, [activeTab, catalog.length, onRefreshCatalog]);

  const enabledOrderMap = useMemo(() => {
    const map = new Map<string, number>();
    enabledModules.forEach((id, idx) => map.set(id, idx));
    return map;
  }, [enabledModules]);

  const installedPluginMap = useMemo(() => {
    const map = new Map<string, InstalledPluginRecord>();
    installedPlugins.forEach((item) => map.set(item.id, item));
    return map;
  }, [installedPlugins]);

  const enabledCount = useMemo(
    () => modules.filter((mod) => enabledOrderMap.has(mod.id)).length,
    [enabledOrderMap, modules],
  );

  // 按已启用顺序优先排列，与左侧导航栏双向同步
  const visibleModules = useMemo(() => {
    const filtered = modules.filter((mod) => {
      if (filter === 'all') return true;
      if (filter === 'enabled') return enabledOrderMap.has(mod.id);
      return mod.category === filter;
    });
    return [...filtered].sort((a, b) => {
      const aIdx = enabledOrderMap.get(a.id);
      const bIdx = enabledOrderMap.get(b.id);
      if (aIdx !== undefined && bIdx !== undefined) return aIdx - bIdx;
      if (aIdx !== undefined) return -1;
      if (bIdx !== undefined) return 1;
      return 0;
    });
  }, [enabledOrderMap, filter, modules]);

  const visibleInstalledPlugins = useMemo(() => {
    return installedPlugins.filter((item) => {
      if (filter === 'all') return true;
      if (filter === 'enabled') return item.enabled;
      return item.manifest.category === filter;
    });
  }, [filter, installedPlugins]);

  const canDragSort = activeTab === 'installed' && (filter === 'all' || filter === 'enabled');

  const { draggingId, hoverTargetId, hoverPlacement, ghostPos, startSortPointer } =
    usePointerGridSort<string>({
      containerRef: scrollRef,
      acquireDragLock: onAcquireDragLock,
      disabled: !canDragSort,
      onDrop: (fromId, toId) => {
        if (enabledOrderMap.has(fromId) && enabledOrderMap.has(toId)) {
          onReorderModules(fromId, toId);
        }
      },
    });

  const draggingMod = draggingId ? modules.find((m) => m.id === draggingId) : null;
  const DragIcon = draggingMod?.icon;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      {/* 顶部主切换栏：已安装 | 模块商店 + 返回 */}
      <div className="flex items-center justify-between gap-2">
        <div
          className="flex min-w-0 items-center gap-0.5 rounded-xl p-0.5"
          style={{ background: 'var(--surface-subtle)' }}
        >
          <button
            type="button"
            onClick={() => setActiveTab('installed')}
            className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium"
            style={
              activeTab === 'installed'
                ? {
                    background: 'var(--surface-card-hover)',
                    color: 'var(--text-primary)',
                    boxShadow: 'var(--shadow-card)',
                  }
                : { color: 'var(--text-secondary)' }
            }
          >
            <Package className="h-3.5 w-3.5" />
            <span>已安装</span>
            <span className="text-[10px] opacity-65">
              {modules.length + installedPlugins.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('store')}
            className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium"
            style={
              activeTab === 'store'
                ? {
                    background: 'var(--accent)',
                    color: 'var(--on-accent)',
                    boxShadow: 'var(--shadow-card)',
                  }
                : { color: 'var(--text-secondary)' }
            }
          >
            <Store className="h-3.5 w-3.5" />
            <span>模块商店</span>
            {catalog.length > 0 ? (
              <span className="text-[10px] opacity-80">{catalog.length}</span>
            ) : null}
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenFeedback}
            title="提交功能建议、Bug 反馈或插件许愿"
            className="fluent-pill fluent-icon-btn inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <MessageSquarePlus className="h-3 w-3" />
            <span>反馈</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            title="返回工作台"
            className="fluent-pill fluent-icon-btn inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
            style={{ background: 'var(--surface-subtle)' }}
          >
            <ArrowLeft className="h-3 w-3" />
            返回
          </button>
        </div>
      </div>

      {/* 子栏：已安装分类筛选 或 模块商店服务端地址栏 */}
      {activeTab === 'installed' ? (
        <div
          className="no-scrollbar flex min-w-0 shrink-0 items-center gap-0.5 overflow-x-auto rounded-xl p-0.5"
          style={{ background: 'var(--surface-subtle)' }}
        >
          {FILTER_TABS.map((tab) => {
            const active = filter === tab.id;
            const count =
              tab.id === 'all'
                ? modules.length + installedPlugins.length
                : tab.id === 'enabled'
                  ? enabledCount + installedPlugins.filter((p) => p.enabled).length
                  : null;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
                style={
                  active
                    ? {
                        background: 'var(--surface-card-hover)',
                        color: 'var(--text-primary)',
                        boxShadow: 'var(--shadow-card)',
                      }
                    : { color: 'var(--text-secondary)' }
                }
              >
                <span>{tab.label}</span>
                {count !== null ? <span className="text-[10px] opacity-65">{count}</span> : null}
              </button>
            );
          })}
        </div>
      ) : (
        <div
          className="flex shrink-0 items-center justify-between gap-2 rounded-xl px-2.5 py-1.5"
          style={{ background: 'var(--surface-subtle)' }}
        >
          <div className="flex min-w-0 items-center gap-2 text-[11px]">
            <span
              aria-hidden="true"
              className={`h-2 w-2 shrink-0 rounded-full ${catalogLoading ? 'animate-pulse' : ''}`}
              style={{
                background: catalogError
                  ? 'var(--danger)'
                  : catalogLoading
                    ? 'var(--accent)'
                    : 'var(--success, #22c55e)',
              }}
            />
            <span className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
              {catalogLoading ? '正在连接商店…' : catalogError ? '商店连接异常' : '商店已连接'}
            </span>
            {!catalogLoading && !catalogError ? (
              <span className="shrink-0 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                · 共 {catalog.length} 款扩展
              </span>
            ) : null}
          </div>
          <button
            type="button"
            disabled={catalogLoading}
            onClick={onRefreshCatalog}
            title="刷新商店模块目录"
            className="fluent-icon-btn shrink-0 cursor-pointer rounded-lg p-1 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${catalogLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      )}

      {/* 模块商店顶部固定轮播公告（不随下方模块列表滚动） */}
      {activeTab === 'store' && announcements.length > 0 ? (
        <StoreAnnouncementBar announcements={announcements} onAction={onAnnouncementAction} />
      ) : null}

      {/* 主体滚动区 */}
      <div ref={scrollRef} className="desk-scroll min-h-0 flex-1 overflow-y-auto pr-0.5">
        {activeTab === 'installed' ? (
          <div className="space-y-3 pb-1">
            {visibleModules.length === 0 && visibleInstalledPlugins.length === 0 ? (
              <div
                className="flex h-36 items-center justify-center rounded-2xl text-xs"
                style={{ background: 'var(--surface-subtle)', color: 'var(--text-muted)' }}
              >
                当前分类暂无已安装模块
              </div>
            ) : null}

            {/* 内置积木区 */}
            {visibleModules.length > 0 ? (
              <div className={`grid gap-2 ${isHorizontal ? 'grid-cols-3' : 'grid-cols-2'}`}>
                {visibleModules.map((mod) => {
                  const enabled = enabledOrderMap.has(mod.id);
                  const hasSettings = Boolean(
                    onOpenModuleSettings && configurableModuleIds?.has(mod.id),
                  );
                  const isBeingDragged = draggingId === mod.id;
                  const isHoverTarget = hoverTargetId === mod.id && !isBeingDragged;
                  const Icon = mod.icon;
                  return (
                    <article
                      key={mod.id}
                      data-sort-id={enabled && canDragSort ? mod.id : undefined}
                      className={`fluent-card group relative flex flex-col justify-between gap-2 rounded-2xl p-3 text-left transition-all duration-150 ${
                        isBeingDragged ? 'scale-[0.97] opacity-35' : enabled ? '' : 'opacity-75'
                      }`}
                      style={
                        isHoverTarget
                          ? {
                              boxShadow: '0 0 0 2px var(--accent)',
                            }
                          : undefined
                      }
                    >
                      {isHoverTarget && hoverPlacement ? (
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none absolute top-2 bottom-2 z-20 w-[3px] rounded-full ${
                            hoverPlacement === 'before' ? '-left-1.5' : '-right-1.5'
                          }`}
                          style={{ background: 'var(--accent)' }}
                        />
                      ) : null}

                      {/* 顶部独立操作区：左侧可拖拽图标 + 右侧设置按钮与独立胶囊开关 */}
                      <div className="flex items-center justify-between gap-2">
                        <div
                          onPointerDown={
                            enabled && canDragSort ? startSortPointer(mod.id) : undefined
                          }
                          title={
                            enabled && canDragSort
                              ? '按住拖拉拽调整应用顺序（与左侧导航栏同步）'
                              : undefined
                          }
                          className={`flex items-center gap-1 select-none ${
                            enabled && canDragSort ? 'cursor-grab active:cursor-grabbing' : ''
                          }`}
                        >
                          {enabled && canDragSort ? (
                            <GripVertical
                              className="h-3.5 w-3.5 shrink-0 opacity-35 transition-opacity group-hover:opacity-75"
                              style={{ color: 'var(--text-muted)' }}
                            />
                          ) : null}
                          <div
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-106"
                            style={{
                              background: mod.accentGradient,
                              filter: enabled ? undefined : 'grayscale(0.45)',
                            }}
                          >
                            <Icon className="h-4 w-4" />
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {hasSettings ? (
                            <button
                              type="button"
                              aria-label={`${mod.name} 设置`}
                              title={`打开「${mod.name}」专属设置（固定到桌面、展示样式等）`}
                              onClick={() => onOpenModuleSettings?.(mod.id)}
                              className="fluent-icon-btn cursor-pointer rounded-lg p-1.5"
                              style={{ background: 'var(--surface-subtle)' }}
                            >
                              <Settings2 className="h-3.5 w-3.5" />
                            </button>
                          ) : null}

                          {mod.core ? (
                            <span
                              title="核心底座积木，默认常驻开启"
                              className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-medium"
                              style={{
                                background: 'var(--surface-subtle)',
                                color: 'var(--text-muted)',
                              }}
                            >
                              核心
                            </span>
                          ) : (
                            <button
                              type="button"
                              role="switch"
                              aria-checked={enabled}
                              aria-label={enabled ? `停用 ${mod.name}` : `启用 ${mod.name}`}
                              title={
                                enabled ? `点击停用「${mod.name}」` : `点击启用「${mod.name}」`
                              }
                              onClick={() => onToggleModule(mod.id)}
                              className="fluent-switch relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5"
                              style={{
                                background: enabled
                                  ? 'var(--accent)'
                                  : 'var(--surface-subtle-hover)',
                              }}
                            >
                              <span className="fluent-switch-thumb" />
                            </button>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={!enabled && !hasSettings}
                        onClick={() => {
                          if (hasSettings) {
                            onOpenModuleSettings?.(mod.id);
                          } else if (enabled) {
                            onOpenModule(mod.id);
                          }
                        }}
                        title={
                          hasSettings
                            ? `点击打开「${mod.name}」应用设置页`
                            : enabled
                              ? `进入「${mod.name}」 (v${mod.version})`
                              : '请先打开右上角开关启用此积木'
                        }
                        className={`-m-1 min-w-0 rounded-xl p-1 text-left transition-colors focus:outline-none ${
                          enabled || hasSettings
                            ? 'cursor-pointer hover:bg-black/[0.03] dark:hover:bg-white/[0.05]'
                            : 'cursor-default'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-[12.5px] font-semibold">{mod.name}</span>
                            <span
                              className="shrink-0 rounded px-1 py-px text-[9.5px] font-medium"
                              style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                            >
                              v{mod.version}
                            </span>
                          </div>
                          {enabled ? (
                            <ChevronRight
                              className="fluent-fade-actions h-3.5 w-3.5 shrink-0"
                              style={{ color: 'var(--text-muted)' }}
                            />
                          ) : null}
                        </div>
                        <p
                          className="mt-1 line-clamp-2 text-[11px] leading-relaxed"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {mod.description}
                        </p>
                      </button>
                    </article>
                  );
                })}
              </div>
            ) : null}

            {/* 已下载商店模块区 */}
            {visibleInstalledPlugins.length > 0 ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between px-0.5">
                  <span
                    className="text-[11px] font-semibold"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    已下载的商店扩展（{visibleInstalledPlugins.length}）
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('store')}
                    className="cursor-pointer text-[10.5px] font-medium hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    去商店发现更多 →
                  </button>
                </div>

                <div className={`grid gap-2 ${isHorizontal ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  {visibleInstalledPlugins.map((plugin) => {
                    const Icon = resolvePluginIcon(plugin.manifest.iconName);
                    const busy = Boolean(busyPluginIds[plugin.id]);
                    const widgetId = toPluginWidgetId(plugin.id);
                    const inHome = Boolean(homeWidgetIds?.has(widgetId));
                    const pinnedDesktop = Boolean(pinnedDesktopWidgetIds?.has(widgetId));
                    return (
                      <article
                        key={plugin.id}
                        className={`fluent-card group flex flex-col justify-between gap-2 rounded-2xl p-3 text-left transition-all duration-150 ${
                          plugin.enabled ? '' : 'opacity-75'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
                            style={{
                              background: buildPluginGradient(
                                plugin.manifest.accentColor,
                                plugin.manifest.accentGradient,
                              ),
                              filter: plugin.enabled ? undefined : 'grayscale(0.55)',
                            }}
                          >
                            <Icon className="h-4 w-4" />
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {plugin.enabled && onTogglePluginHome ? (
                              <button
                                type="button"
                                aria-label={inHome ? '从首页移出' : '添加到首页卡片'}
                                title={
                                  inHome
                                    ? '已在「我的工作台」首页显示（点击移出）'
                                    : '添加到「我的工作台」首页卡片'
                                }
                                onClick={() => void onTogglePluginHome(plugin.id)}
                                className="fluent-icon-btn cursor-pointer rounded-lg p-1.5"
                                style={
                                  inHome
                                    ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                                    : { background: 'var(--surface-subtle)' }
                                }
                              >
                                <LayoutDashboard className="h-3.5 w-3.5" />
                              </button>
                            ) : null}

                            {plugin.enabled && onTogglePluginDesktop ? (
                              <button
                                type="button"
                                aria-label={pinnedDesktop ? '从桌面收回' : '固定到桌面'}
                                title={
                                  pinnedDesktop
                                    ? '已固定到桌面（点击收回）'
                                    : '固定为桌面独立透明框'
                                }
                                onClick={() => void onTogglePluginDesktop(plugin.id)}
                                className="fluent-icon-btn cursor-pointer rounded-lg p-1.5"
                                style={
                                  pinnedDesktop
                                    ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                                    : { background: 'var(--surface-subtle)' }
                                }
                              >
                                {pinnedDesktop ? (
                                  <PinOff className="h-3.5 w-3.5" />
                                ) : (
                                  <Pin className="h-3.5 w-3.5" />
                                )}
                              </button>
                            ) : null}

                            <button
                              type="button"
                              aria-label={`${plugin.manifest.name} 设置`}
                              title={`打开「${plugin.manifest.name}」参数与卡片设置`}
                              onClick={() => onOpenPluginSettings(plugin.id)}
                              className="fluent-icon-btn cursor-pointer rounded-lg p-1.5"
                              style={{ background: 'var(--surface-subtle)' }}
                            >
                              <Settings2 className="h-3.5 w-3.5" />
                            </button>

                            <button
                              type="button"
                              disabled={busy}
                              aria-label={`卸载 ${plugin.manifest.name}`}
                              title={`彻底卸载「${plugin.manifest.name}」并删除本地包`}
                              onClick={() => void onUninstallPlugin(plugin.id)}
                              className="fluent-icon-btn cursor-pointer rounded-lg p-1.5 disabled:opacity-45"
                              style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>

                            <button
                              type="button"
                              role="switch"
                              disabled={busy}
                              aria-checked={plugin.enabled}
                              aria-label={
                                plugin.enabled
                                  ? `停止 ${plugin.manifest.name}`
                                  : `启用 ${plugin.manifest.name}`
                              }
                              title={
                                plugin.enabled
                                  ? `点击停止「${plugin.manifest.name}」并释放沙箱`
                                  : `点击启用「${plugin.manifest.name}」`
                              }
                              onClick={() => void onTogglePluginEnabled(plugin.id, !plugin.enabled)}
                              className="fluent-switch relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 disabled:opacity-50"
                              style={{
                                background: plugin.enabled
                                  ? 'var(--accent)'
                                  : 'var(--surface-subtle-hover)',
                              }}
                            >
                              <span className="fluent-switch-thumb" />
                            </button>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            if (plugin.enabled) {
                              onOpenPlugin(plugin.id);
                            } else {
                              onOpenPluginSettings(plugin.id);
                            }
                          }}
                          title={
                            plugin.enabled
                              ? `打开「${plugin.manifest.name}」`
                              : `「${plugin.manifest.name}」已停止，点击进入设置或开启右上角开关`
                          }
                          className="-m-1 min-w-0 cursor-pointer rounded-xl p-1 text-left transition-colors hover:bg-black/[0.03] focus:outline-none dark:hover:bg-white/[0.05]"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate text-[12.5px] font-semibold">
                                {plugin.manifest.name}
                              </span>
                              <span
                                className="shrink-0 rounded px-1 py-px text-[9.5px] font-medium"
                                style={{
                                  background: plugin.enabled
                                    ? 'var(--accent-soft)'
                                    : 'var(--surface-subtle)',
                                  color: plugin.enabled ? 'var(--accent)' : 'var(--text-muted)',
                                }}
                              >
                                {plugin.enabled ? '运行中' : '已停止'}
                              </span>
                            </div>
                            <ChevronRight
                              className="h-3.5 w-3.5 shrink-0 opacity-50"
                              style={{ color: 'var(--text-muted)' }}
                            />
                          </div>
                          <p
                            className="mt-1 line-clamp-2 text-[11px] leading-relaxed"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {plugin.manifest.description}
                          </p>
                        </button>
                      </article>
                    );
                  })}
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('store')}
                className="fluent-card flex w-full cursor-pointer items-center justify-between gap-2 rounded-2xl border border-dashed p-3 text-left"
                style={{ borderColor: 'var(--border-card)' }}
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white"
                    style={{ background: 'var(--icon-dusk)' }}
                  >
                    <Store className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-[12px] font-semibold">前往模块商店下载扩展</p>
                    <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      一键下载番茄专注钟、AI 快捷助手、程序员工具箱到本地直接使用，支持启停与卸载
                    </p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
              </button>
            )}
          </div>
        ) : (
          /* 模块商店页面 */
          <div className="space-y-2.5 pb-1">
            {catalogLoading && catalog.length === 0 ? (
              <div
                className="flex h-44 flex-col items-center justify-center gap-2 rounded-2xl text-xs"
                style={{ background: 'var(--surface-subtle)', color: 'var(--text-muted)' }}
              >
                <Loader2 className="h-5 w-5 animate-spin" style={{ color: 'var(--accent)' }} />
                <span>正在连接模块商店…</span>
              </div>
            ) : catalogError ? (
              <div className="fluent-card flex flex-col items-center justify-center gap-2 rounded-2xl p-4 text-center">
                <p className="text-[12px] font-semibold">暂时无法连接模块商店</p>
                <p
                  className="max-w-full text-[11px] break-all"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {catalogError}
                </p>
                <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  请检查网络后点击下方按钮重试
                </p>
                <button
                  type="button"
                  onClick={onRefreshCatalog}
                  className="fluent-pill mt-1 inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1 text-[11px] font-semibold text-white"
                  style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
                >
                  <RefreshCw className="h-3 w-3" />
                  重试连接
                </button>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between px-0.5 text-[10.5px]">
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {storeName} · 共 {catalog.length} 款模块（SHA-256 校验 · 沙箱隔离运行）
                  </span>
                </div>

                <div className={`grid gap-2 ${isHorizontal ? 'grid-cols-2' : 'grid-cols-1'}`}>
                  {catalog.map((item) => {
                    const installed = installedPluginMap.get(item.id);
                    const busy = Boolean(busyPluginIds[item.id]);
                    const Icon = resolvePluginIcon(item.iconName);
                    const sizeKb = Math.max(1, Math.round(item.sizeBytes / 1024));

                    return (
                      <article
                        key={item.id}
                        className="fluent-card flex flex-col gap-2.5 rounded-2xl p-3 text-left"
                      >
                        <div className="flex items-start gap-2.5">
                          <div
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
                            style={{
                              background: buildPluginGradient(
                                item.accentColor,
                                item.accentGradient,
                              ),
                            }}
                          >
                            <Icon className="h-5 w-5" />
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span className="truncate text-[13px] font-semibold">
                                  {item.name}
                                </span>
                                <span
                                  className="shrink-0 rounded px-1 py-px text-[9.5px] font-medium"
                                  style={{
                                    background: 'var(--accent-soft)',
                                    color: 'var(--accent)',
                                  }}
                                >
                                  v{item.version}
                                </span>
                              </div>
                              <span
                                className="shrink-0 text-[10px]"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                {sizeKb} KB
                              </span>
                            </div>

                            <p
                              className="mt-1 text-[11px] leading-relaxed"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              {item.description}
                            </p>

                            <div className="mt-1.5 flex flex-wrap items-center gap-1">
                              <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                {item.author}
                              </span>
                              {item.permissions.map((perm) => (
                                <span
                                  key={perm}
                                  className="rounded px-1.5 py-px text-[9.5px]"
                                  style={{
                                    background: 'var(--surface-subtle)',
                                    color: 'var(--text-secondary)',
                                  }}
                                >
                                  {PERMISSION_LABELS[perm] ?? perm}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>

                        <div
                          className="flex items-center justify-between gap-2 pt-2"
                          style={{ borderTop: '1px solid var(--border-divider)' }}
                        >
                          {installed ? (
                            <>
                              <span
                                className="inline-flex items-center gap-1 text-[10.5px] font-medium"
                                style={{
                                  color: installed.enabled ? 'var(--accent)' : 'var(--text-muted)',
                                }}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {installed.enabled ? '已安装 · 运行中' : '已安装 · 已停止'}
                              </span>

                              <div className="flex items-center gap-1">
                                {installed.enabled ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => onOpenPlugin(item.id)}
                                      className="fluent-pill cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white"
                                      style={{
                                        background: 'var(--accent)',
                                        color: 'var(--on-accent)',
                                      }}
                                    >
                                      打开
                                    </button>
                                    {onTogglePluginHome ? (
                                      <button
                                        type="button"
                                        title={
                                          homeWidgetIds?.has(toPluginWidgetId(item.id))
                                            ? '已在首页展示（点此移出）'
                                            : '添加到「我的工作台」首页卡片'
                                        }
                                        onClick={() => void onTogglePluginHome(item.id)}
                                        className="fluent-icon-btn cursor-pointer rounded-lg p-1.5"
                                        style={
                                          homeWidgetIds?.has(toPluginWidgetId(item.id))
                                            ? {
                                                background: 'var(--accent-soft)',
                                                color: 'var(--accent)',
                                              }
                                            : { background: 'var(--surface-subtle)' }
                                        }
                                      >
                                        <LayoutDashboard className="h-3.5 w-3.5" />
                                      </button>
                                    ) : null}
                                    {onTogglePluginDesktop ? (
                                      <button
                                        type="button"
                                        title={
                                          pinnedDesktopWidgetIds?.has(toPluginWidgetId(item.id))
                                            ? '已固定到桌面（点此收回）'
                                            : '固定为桌面透明框'
                                        }
                                        onClick={() => void onTogglePluginDesktop(item.id)}
                                        className="fluent-icon-btn cursor-pointer rounded-lg p-1.5"
                                        style={
                                          pinnedDesktopWidgetIds?.has(toPluginWidgetId(item.id))
                                            ? {
                                                background: 'var(--accent-soft)',
                                                color: 'var(--accent)',
                                              }
                                            : { background: 'var(--surface-subtle)' }
                                        }
                                      >
                                        {pinnedDesktopWidgetIds?.has(toPluginWidgetId(item.id)) ? (
                                          <PinOff className="h-3.5 w-3.5" />
                                        ) : (
                                          <Pin className="h-3.5 w-3.5" />
                                        )}
                                      </button>
                                    ) : null}
                                    <button
                                      type="button"
                                      disabled={busy}
                                      title="停止运行"
                                      onClick={() => void onTogglePluginEnabled(item.id, false)}
                                      className="fluent-icon-btn cursor-pointer rounded-lg p-1.5 disabled:opacity-50"
                                      style={{ background: 'var(--surface-subtle)' }}
                                    >
                                      <Power className="h-3.5 w-3.5" />
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void onTogglePluginEnabled(item.id, true)}
                                    className="fluent-pill cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                                    style={{
                                      background: 'var(--accent)',
                                      color: 'var(--on-accent)',
                                    }}
                                  >
                                    重新启用
                                  </button>
                                )}

                                <button
                                  type="button"
                                  title="应用设置"
                                  onClick={() => onOpenPluginSettings(item.id)}
                                  className="fluent-icon-btn cursor-pointer rounded-lg p-1.5"
                                  style={{ background: 'var(--surface-subtle)' }}
                                >
                                  <Settings2 className="h-3.5 w-3.5" />
                                </button>

                                <button
                                  type="button"
                                  disabled={busy}
                                  title="彻底卸载"
                                  onClick={() => void onUninstallPlugin(item.id)}
                                  className="fluent-icon-btn cursor-pointer rounded-lg p-1.5 disabled:opacity-50"
                                  style={{
                                    background: 'var(--danger-soft)',
                                    color: 'var(--danger)',
                                  }}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </>
                          ) : (
                            <>
                              <span
                                className="text-[10.5px]"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                下载到本地沙箱 · 即装即用
                              </span>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void onInstallPlugin(item.id)}
                                className="fluent-pill inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                                style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
                              >
                                {busy ? (
                                  <>
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                    下载校验中…
                                  </>
                                ) : (
                                  <>
                                    <Download className="h-3 w-3" />
                                    下载安装
                                  </>
                                )}
                              </button>
                            </>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <footer
        className="pt-1 text-[10.5px]"
        style={{ borderTop: '1px solid var(--border-divider)', color: 'var(--text-muted)' }}
      >
        {activeTab === 'installed'
          ? '内置积木支持左上角拖拉拽排序 · 商店扩展支持随时停止释放或彻底卸载'
          : `${storeName} · 模块均经 SHA-256 校验并在本地沙箱隔离运行`}
      </footer>

      {draggingMod && ghostPos && DragIcon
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
                style={{ background: draggingMod.accentGradient }}
              >
                <DragIcon className="h-3 w-3" />
              </span>
              <span className="text-[11.5px] font-semibold">{draggingMod.name}</span>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
