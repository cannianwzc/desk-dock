import { Layers, Pin, X } from 'lucide-react';
import { memo, useEffect, useState } from 'react';

import { toBridgeError } from '@/bridge/runtime';
import { widgetBridge } from '@/bridge/widgetBridge';
import type { ToastTone } from '@/types/module';
import type { DesktopWidgetState, WidgetId, WidgetLayer } from '@/types/widget';
import { createPluginWidgetDefinition, WIDGET_REGISTRY } from './registry';
import { useInstalledPlugins } from './useInstalledPlugins';

interface DesktopWidgetsSectionProps {
  onNotify: (message: string, tone?: ToastTone, durationMs?: number) => void;
}

/**
 * 系统设置内的「桌面小组件管理」区块：即使关闭了自定义首页，
 * 也能集中钉出/收回任意桌面小组件、切换贴桌面置底或悬浮置顶，或一键全部收回。
 */
export const DesktopWidgetsSection = memo(function DesktopWidgetsSection({
  onNotify,
}: DesktopWidgetsSectionProps) {
  const [states, setStates] = useState<DesktopWidgetState[]>([]);
  const { enabledPlugins } = useInstalledPlugins();

  const allWidgetDefs = [
    ...WIDGET_REGISTRY,
    ...enabledPlugins.map((plugin) => createPluginWidgetDefinition(plugin)),
  ];

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void Promise.all([
      widgetBridge.listStates().catch(() => []),
      widgetBridge.onWidgetsChanged((next) => {
        if (!disposed) {
          setStates(next);
        }
      }),
    ]).then(([initial, unlistenFn]) => {
      if (disposed) {
        unlistenFn();
        return;
      }
      setStates(initial);
      unlisten = unlistenFn;
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const stateMap = new Map(states.map((s) => [s.widgetId, s]));
  const openCount = states.filter((s) => s.open).length;

  const handleToggleOpen = async (id: WidgetId, name: string) => {
    const current = stateMap.get(id);
    const isOpen = Boolean(current?.open);
    try {
      if (isOpen) {
        await widgetBridge.closeWidget(id);
        onNotify(`已从桌面收回「${name}」`, 'info');
      } else {
        await widgetBridge.openWidget(id, current?.layer ?? 'desktop');
        onNotify(`已将「${name}」固定到桌面`, 'success');
      }
      const latest = await widgetBridge.listStates().catch(() => states);
      setStates(latest);
    } catch (err) {
      onNotify(toBridgeError(err, '切换桌面小组件失败').message, 'error');
    }
  };

  const handleToggleLayer = async (id: WidgetId, nextLayer: WidgetLayer) => {
    try {
      await widgetBridge.setLayer(id, nextLayer);
      onNotify(nextLayer === 'topmost' ? '已切换为悬浮置顶' : '已切换为贴桌面置底', 'info');
    } catch (err) {
      onNotify(toBridgeError(err, '切换层级失败').message, 'error');
    }
  };

  const handleCloseAll = async () => {
    try {
      await widgetBridge.closeAllWidgets();
      onNotify('已收回全部桌面小组件', 'info');
    } catch (err) {
      onNotify(toBridgeError(err, '收回桌面小组件失败').message, 'error');
    }
  };

  return (
    <div className="fluent-card space-y-2 rounded-xl p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold">固定到桌面小组件</p>
          <p className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
            按需将微组件独立钉在桌面（建议同时开 1~3 个更省内存）
          </p>
        </div>
        {openCount > 0 ? (
          <button
            type="button"
            onClick={() => void handleCloseAll()}
            className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-medium"
            style={{ background: 'var(--surface-subtle)', color: 'var(--text-primary)' }}
          >
            <X className="h-3 w-3" />
            全部收回 ({openCount})
          </button>
        ) : null}
      </div>

      <div className="space-y-1.5">
        {allWidgetDefs.map((def) => {
          const Icon = def.icon;
          const st = stateMap.get(def.id);
          const isOpen = Boolean(st?.open);
          const layer: WidgetLayer = st?.layer ?? 'desktop';
          const isTopmost = layer === 'topmost';

          return (
            <div
              key={def.id}
              className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5"
              style={{ background: 'var(--surface-subtle)' }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-white"
                  style={{ background: def.accentGradient }}
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <span className="truncate text-[11.5px] font-medium">{def.name}</span>
                {def.isPlugin ? (
                  <span
                    className="shrink-0 rounded px-1 py-px text-[9px] font-medium"
                    style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    商店
                  </span>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {isOpen ? (
                  <button
                    type="button"
                    onClick={() =>
                      void handleToggleLayer(def.id, isTopmost ? 'desktop' : 'topmost')
                    }
                    title={
                      isTopmost
                        ? '当前悬浮置顶，点此切回贴桌面置底'
                        : '当前贴桌面置底，点此切为悬浮置顶'
                    }
                    className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                    style={
                      isTopmost
                        ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                        : { background: 'var(--surface-card)', color: 'var(--text-secondary)' }
                    }
                  >
                    {isTopmost ? (
                      <Pin className="h-2.5 w-2.5" />
                    ) : (
                      <Layers className="h-2.5 w-2.5" />
                    )}
                    {isTopmost ? '置顶' : '置底'}
                  </button>
                ) : null}

                <button
                  type="button"
                  role="switch"
                  aria-checked={isOpen}
                  aria-label={isOpen ? `收回桌面小组件 ${def.name}` : `将 ${def.name} 固定到桌面`}
                  onClick={() => void handleToggleOpen(def.id, def.name)}
                  className="fluent-switch relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5"
                  style={{
                    background: isOpen ? 'var(--accent)' : 'var(--surface-subtle-hover)',
                  }}
                >
                  <span className="fluent-switch-thumb" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
