import {
  ArrowRightLeft,
  EyeOff,
  FileText,
  Folder,
  FolderOpen,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { memo, type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { desktopOrganizerBridge } from '@/bridge/desktopOrganizerBridge';
import { fsBridge } from '@/bridge/fsBridge';
import { toBridgeError } from '@/bridge/runtime';
import { storageBridge } from '@/bridge/storageBridge';
import type {
  DesktopEntry,
  DesktopOrganizerConfig,
  VirtualBoxViewMode,
} from '@/types/desktopOrganizer';
import type { WidgetComponentProps } from '@/types/widget';
import {
  createDefaultOrganizerConfig,
  DESKTOP_ORGANIZER_MODULE_ID,
  groupDesktopEntriesByBox,
  normalizeDesktopPathKey,
  sanitizeOrganizerConfig,
} from '@/utils/desktopOrganizer';

interface DesktopBoxWidgetBodyProps extends WidgetComponentProps {
  boxId: string;
}

interface ContextMenuState {
  entry: DesktopEntry;
  x: number;
  y: number;
}

export const DesktopBoxWidgetBody = memo(function DesktopBoxWidgetBody({
  boxId,
  onRequestFocus,
  notify,
}: DesktopBoxWidgetBodyProps) {
  const [config, setConfig] = useState<DesktopOrganizerConfig>(() =>
    createDefaultOrganizerConfig(),
  );
  const [entries, setEntries] = useState<DesktopEntry[]>([]);
  const [icons, setIcons] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const reload = useCallback(async () => {
    try {
      const loaded = await storageBridge.loadModule<DesktopOrganizerConfig>(
        DESKTOP_ORGANIZER_MODULE_ID,
        createDefaultOrganizerConfig(),
        sanitizeOrganizerConfig,
      );
      const nextConfig =
        loaded.status === 'loaded' || loaded.status === 'empty'
          ? sanitizeOrganizerConfig(loaded.data)
          : createDefaultOrganizerConfig();
      setConfig(nextConfig);

      const snapshot = await desktopOrganizerBridge.scanDesktop(nextConfig.includePublicDesktop);
      setEntries(snapshot.entries);

      const { grouped } = groupDesktopEntriesByBox(snapshot.entries, nextConfig);
      const boxEntries = grouped[boxId] ?? [];
      if (boxEntries.length > 0) {
        const fetched = await fsBridge
          .getIcons(boxEntries.map((item) => item.path))
          .catch(() => ({}));
        if (Object.keys(fetched).length > 0) {
          setIcons((prev) => ({ ...prev, ...fetched }));
        }
      }
    } catch (err) {
      notify(toBridgeError(err, '读取桌面内容失败').message, 'error');
    } finally {
      setLoading(false);
    }
  }, [boxId, notify]);

  useEffect(() => {
    void reload();
    let disposed = false;
    let unlistenStorage: (() => void) | undefined;
    let unlistenDesktop: (() => void) | undefined;

    void Promise.all([
      storageBridge.onModuleUpdated(DESKTOP_ORGANIZER_MODULE_ID, () => {
        if (!disposed) {
          void reload();
        }
      }),
      desktopOrganizerBridge.onDesktopChanged(() => {
        if (!disposed) {
          void reload();
        }
      }),
    ]).then(([uStorage, uDesktop]) => {
      if (disposed) {
        uStorage();
        uDesktop();
        return;
      }
      unlistenStorage = uStorage;
      unlistenDesktop = uDesktop;
    });

    return () => {
      disposed = true;
      unlistenStorage?.();
      unlistenDesktop?.();
    };
  }, [reload]);

  useEffect(() => {
    if (!contextMenu) return;
    const handleClose = () => setContextMenu(null);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('mousedown', handleClose);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handleClose);
      window.removeEventListener('keydown', handleKey);
    };
  }, [contextMenu]);

  const currentBox = useMemo(
    () => config.boxes.find((b) => b.id === boxId) ?? null,
    [config.boxes, boxId],
  );
  const viewMode: VirtualBoxViewMode = currentBox?.viewMode ?? 'grid';

  const boxEntries = useMemo(() => {
    const { grouped } = groupDesktopEntriesByBox(entries, config);
    const list = grouped[boxId] ?? [];
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return list;
    return list.filter(
      (item) =>
        item.displayName.toLowerCase().includes(trimmed) ||
        item.name.toLowerCase().includes(trimmed),
    );
  }, [entries, config, boxId, query]);

  const otherEnabledBoxes = useMemo(
    () => config.boxes.filter((b) => b.enabled && b.id !== boxId),
    [config.boxes, boxId],
  );

  const persistConfig = useCallback(
    async (updater: (prev: DesktopOrganizerConfig) => DesktopOrganizerConfig) => {
      const next = updater(config);
      setConfig(next);
      try {
        await storageBridge.saveModule(DESKTOP_ORGANIZER_MODULE_ID, next);
      } catch (err) {
        notify(toBridgeError(err, '保存桌面盒子配置失败').message, 'error');
      }
    },
    [config, notify],
  );

  const handleToggleViewMode = () => {
    const nextMode: VirtualBoxViewMode = viewMode === 'grid' ? 'list' : 'grid';
    void persistConfig((prev) => ({
      ...prev,
      boxes: prev.boxes.map((b) => (b.id === boxId ? { ...b, viewMode: nextMode } : b)),
    }));
  };

  const handleOpen = async (entry: DesktopEntry) => {
    try {
      await fsBridge.openPath(entry.path);
    } catch (err) {
      notify(toBridgeError(err, `无法打开「${entry.displayName}」`).message, 'error');
    }
  };

  const handleReveal = async (entry: DesktopEntry) => {
    setContextMenu(null);
    try {
      await fsBridge.revealInExplorer(entry.path);
    } catch (err) {
      notify(toBridgeError(err, `无法定位「${entry.displayName}」`).message, 'error');
    }
  };

  const handleMoveToVirtualBox = (entry: DesktopEntry, targetBoxId: string, targetName: string) => {
    setContextMenu(null);
    const key = normalizeDesktopPathKey(entry.path);
    void persistConfig((prev) => ({
      ...prev,
      itemOverrides: {
        ...prev.itemOverrides,
        [key]: targetBoxId,
      },
    }));
    notify(`已无损归类到「${targetName}」`, 'success', 1500);
  };

  const handleHideFromView = (entry: DesktopEntry) => {
    setContextMenu(null);
    const key = normalizeDesktopPathKey(entry.path);
    void persistConfig((prev) => ({
      ...prev,
      hiddenPaths: prev.hiddenPaths.includes(key) ? prev.hiddenPaths : [...prev.hiddenPaths, key],
    }));
    notify('已仅从盒子视图隐藏（未删除原文件）', 'info', 1800);
  };

  const handleItemContextMenu = (e: MouseEvent, entry: DesktopEntry) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = rootRef.current?.getBoundingClientRect();
    const relX = rect ? e.clientX - rect.left : 12;
    const relY = rect ? e.clientY - rect.top : 12;
    const maxX = Math.max(8, (rect?.width ?? 280) - 168);
    const maxY = Math.max(8, (rect?.height ?? 220) - 180);
    setContextMenu({
      entry,
      x: Math.max(6, Math.min(relX, maxX)),
      y: Math.max(6, Math.min(relY, maxY)),
    });
  };

  const handleToggleSearch = () => {
    if (searchOpen) {
      setQuery('');
      setSearchOpen(false);
    } else {
      setSearchOpen(true);
      onRequestFocus?.();
      window.setTimeout(() => searchInputRef.current?.focus(), 40);
    }
  };

  return (
    <div ref={rootRef} className="relative flex min-h-0 flex-1 flex-col gap-1.5">
      <div className="flex shrink-0 items-center justify-between gap-1">
        {searchOpen ? (
          <div
            className="flex min-w-0 flex-1 items-center gap-1 rounded-md border px-1.5 py-0.5"
            style={{
              background: 'var(--surface-input)',
              borderColor: 'var(--border-card)',
            }}
          >
            <Search className="h-3 w-3 shrink-0" style={{ color: 'var(--text-muted)' }} />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="筛选本盒文件..."
              className="min-w-0 flex-1 bg-transparent text-[11px] outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
            <button
              type="button"
              onClick={handleToggleSearch}
              aria-label="关闭搜索"
              className="cursor-pointer rounded p-0.5 opacity-70 hover:opacity-100"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          </div>
        ) : (
          <span className="truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            {loading ? '扫描中…' : `${boxEntries.length} 项 · 右键可改归属`}
          </span>
        )}

        <div className="flex shrink-0 items-center gap-0.5">
          {!searchOpen ? (
            <button
              type="button"
              onClick={handleToggleSearch}
              title="搜索本盒子"
              aria-label="搜索本盒子"
              className="fluent-icon-btn cursor-pointer rounded-md p-1"
            >
              <Search className="h-3 w-3" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={handleToggleViewMode}
            title={viewMode === 'grid' ? '切换为紧凑列表视图' : '切换为图标网格视图'}
            aria-label="切换视图"
            className="fluent-icon-btn cursor-pointer rounded-md p-1"
          >
            {viewMode === 'grid' ? (
              <List className="h-3 w-3" />
            ) : (
              <LayoutGrid className="h-3 w-3" />
            )}
          </button>
          <button
            type="button"
            onClick={() => void reload()}
            title="立即刷新桌面项"
            aria-label="刷新"
            className="fluent-icon-btn cursor-pointer rounded-md p-1"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
        </div>
      </div>

      {boxEntries.length === 0 ? (
        <div
          className="flex flex-1 flex-col items-center justify-center rounded-lg py-6 text-center text-[11px]"
          style={{ color: 'var(--text-muted)' }}
        >
          <span>{query.trim() ? '未找到匹配文件' : '该分类下暂无桌面项目'}</span>
        </div>
      ) : viewMode === 'grid' ? (
        <div
          className="grid gap-1.5"
          style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(66px, 1fr))' }}
        >
          {boxEntries.map((entry) => {
            const iconUrl = Object.hasOwn(icons, entry.path) ? icons[entry.path] : undefined;
            return (
              <button
                key={entry.path}
                type="button"
                onClick={() => void handleOpen(entry)}
                onContextMenu={(e) => handleItemContextMenu(e, entry)}
                title={`${entry.displayName}\n${entry.path}\n单击打开 · 右键更多操作`}
                className="fluent-pill group flex cursor-pointer flex-col items-center gap-1 rounded-lg px-1.5 py-2 text-center select-none"
                style={{
                  background: 'var(--surface-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <div className="flex h-8 w-8 items-center justify-center">
                  {iconUrl ? (
                    <img
                      src={iconUrl}
                      alt=""
                      draggable={false}
                      className="h-7 w-7 object-contain transition-transform duration-150 group-hover:scale-105"
                    />
                  ) : entry.isDir ? (
                    <Folder className="h-6 w-6" style={{ color: 'var(--warning)' }} />
                  ) : (
                    <FileText className="h-6 w-6" style={{ color: 'var(--accent)' }} />
                  )}
                </div>
                <span className="line-clamp-2 w-full text-[10.5px] leading-tight font-medium break-all">
                  {entry.displayName}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          {boxEntries.map((entry) => {
            const iconUrl = Object.hasOwn(icons, entry.path) ? icons[entry.path] : undefined;
            return (
              <div
                key={entry.path}
                onContextMenu={(e) => handleItemContextMenu(e, entry)}
                className="fluent-pill group flex items-center gap-1.5 rounded-lg px-2 py-1"
                style={{
                  background: 'var(--surface-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <button
                  type="button"
                  onClick={() => void handleOpen(entry)}
                  title={`打开 ${entry.displayName}\n${entry.path}`}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left select-none"
                >
                  {iconUrl ? (
                    <img
                      src={iconUrl}
                      alt=""
                      draggable={false}
                      className="h-4 w-4 shrink-0 object-contain"
                    />
                  ) : entry.isDir ? (
                    <Folder className="h-4 w-4 shrink-0" style={{ color: 'var(--warning)' }} />
                  ) : (
                    <FileText className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
                  )}
                  <span className="min-w-0 flex-1 truncate text-[11px] font-medium">
                    {entry.displayName}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleReveal(entry)}
                  title="在资源管理器中定位"
                  aria-label="在资源管理器中定位"
                  className="fluent-icon-btn shrink-0 cursor-pointer rounded p-0.5 opacity-0 transition-opacity group-hover:opacity-100"
                >
                  <FolderOpen className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {contextMenu ? (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="fluent-enter absolute z-30 w-40 rounded-xl border p-1 shadow-lg"
          style={{
            left: contextMenu.x,
            top: contextMenu.y,
            background: 'var(--surface-panel-solid)',
            borderColor: 'var(--border-panel)',
            color: 'var(--text-primary)',
          }}
        >
          <button
            type="button"
            onClick={() => {
              const target = contextMenu.entry;
              setContextMenu(null);
              void handleOpen(target);
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] hover:bg-white/10"
          >
            <FileText className="h-3 w-3" />
            打开项目
          </button>
          <button
            type="button"
            onClick={() => void handleReveal(contextMenu.entry)}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] hover:bg-white/10"
          >
            <FolderOpen className="h-3 w-3" />
            打开所在位置
          </button>

          {otherEnabledBoxes.length > 0 ? (
            <>
              <div className="my-1 border-t" style={{ borderColor: 'var(--border-divider)' }} />
              <p
                className="flex items-center gap-1 px-2 py-0.5 text-[9.5px] font-medium"
                style={{ color: 'var(--text-muted)' }}
              >
                <ArrowRightLeft className="h-2.5 w-2.5" />
                无损移至虚拟盒子
              </p>
              <div className="max-h-24 overflow-y-auto">
                {otherEnabledBoxes.map((targetBox) => (
                  <button
                    key={targetBox.id}
                    type="button"
                    onClick={() =>
                      handleMoveToVirtualBox(contextMenu.entry, targetBox.id, targetBox.name)
                    }
                    className="flex w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[10.5px] hover:bg-white/10"
                  >
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ background: targetBox.accentGradient }}
                    />
                    <span className="truncate">{targetBox.name}</span>
                  </button>
                ))}
              </div>
            </>
          ) : null}

          <div className="my-1 border-t" style={{ borderColor: 'var(--border-divider)' }} />
          <button
            type="button"
            onClick={() => handleHideFromView(contextMenu.entry)}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] hover:bg-white/10"
            style={{ color: 'var(--text-secondary)' }}
          >
            <EyeOff className="h-3 w-3" />
            在盒子视图中隐藏
          </button>
        </div>
      ) : null}
    </div>
  );
});
