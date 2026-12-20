import { GripVertical, Plus, X } from 'lucide-react';
import { memo, type PointerEvent as ReactPointerEvent, useMemo } from 'react';

import type { InstalledPluginRecord } from '@/types/plugin';
import { toPluginWidgetId, type WidgetId } from '@/types/widget';
import { resolveWidgetDefinition, WIDGET_REGISTRY } from '@/widgets/registry';
import type { HomeContainer } from '../types';

interface WidgetPickerPopoverProps {
  targetContainerId: string;
  containers: readonly HomeContainer[];
  installedPlugins: readonly InstalledPluginRecord[];
  dimmed?: boolean;
  onStartLibraryDrag: (e: ReactPointerEvent<HTMLElement>, widgetId: WidgetId) => void;
  onQuickAdd: (containerId: string, widgetId: WidgetId) => void;
  onClose: () => void;
}

export const WidgetPickerPopover = memo(function WidgetPickerPopover({
  targetContainerId,
  containers,
  installedPlugins,
  dimmed = false,
  onStartLibraryDrag,
  onQuickAdd,
  onClose,
}: WidgetPickerPopoverProps) {
  const targetContainer = containers.find((c) => c.id === targetContainerId);

  const countByWidget = useMemo(() => {
    const map = new Map<WidgetId, number>();
    for (const c of containers) {
      for (const it of c.items) {
        map.set(it.widgetId, (map.get(it.widgetId) ?? 0) + 1);
      }
    }
    return map;
  }, [containers]);

  const allCandidates = useMemo(() => {
    const ids: WidgetId[] = WIDGET_REGISTRY.map((d) => d.id);
    for (const p of installedPlugins) {
      if (p.enabled) {
        ids.push(toPluginWidgetId(p.id));
      }
    }
    return ids
      .map((id) => resolveWidgetDefinition(id, installedPlugins))
      .filter((def): def is NonNullable<typeof def> => Boolean(def));
  }, [installedPlugins]);

  return (
    <div
      className={`dock-glass-pane fluent-enter rounded-xl border p-2.5 shadow-lg transition-opacity duration-150 ${
        dimmed ? 'pointer-events-none opacity-30' : ''
      }`}
      style={{
        background: 'var(--surface-overlay)',
        borderColor: 'var(--accent-ring)',
      }}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold">
            首页组件库 · 拖入任意容器或点击添加到「{targetContainer?.title || '容器'}」
          </p>
          <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            按住组件卡片可直接拖到下方任意容器/位置；同一组件可拖出多个副本并分别配置分类
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭组件库"
          className="fluent-icon-btn shrink-0 cursor-pointer rounded-md p-1"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {allCandidates.map((def) => {
          const Icon = def.icon;
          const count = countByWidget.get(def.id) ?? 0;

          return (
            <div
              key={def.id}
              onPointerDown={(e) => onStartLibraryDrag(e, def.id)}
              title={`按住拖入下方任意容器 · 同类型可放多个独立配置卡片`}
              className="group flex cursor-grab items-center justify-between gap-2 rounded-lg border px-2 py-1.5 transition-colors select-none hover:border-[var(--accent-ring)] active:cursor-grabbing"
              style={{
                background: 'var(--surface-card)',
                borderColor: 'var(--border-card)',
              }}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <GripVertical
                  className="h-3.5 w-3.5 shrink-0 opacity-45 group-hover:opacity-90"
                  style={{ color: 'var(--text-muted)' }}
                />
                <span
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-white"
                  style={{ background: def.accentGradient }}
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1">
                    <span className="truncate text-[11.5px] font-semibold">{def.name}</span>
                    {def.isPlugin ? (
                      <span
                        className="shrink-0 rounded px-1 py-px text-[9px] font-medium"
                        style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                      >
                        插件
                      </span>
                    ) : null}
                    {count > 0 ? (
                      <span
                        className="shrink-0 rounded px-1 py-px text-[9px] font-medium tabular-nums"
                        style={{
                          background: 'var(--surface-subtle-hover)',
                          color: 'var(--text-muted)',
                        }}
                      >
                        已放 {count}
                      </span>
                    ) : null}
                  </div>
                  <p className="truncate text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    {def.description}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onQuickAdd(targetContainerId, def.id);
                }}
                title={`新增一份「${def.name}」到「${targetContainer?.title || '容器'}」`}
                className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-2 py-0.5 text-[10.5px] font-medium"
                style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
              >
                <Plus className="h-3 w-3" />
                {count > 0 ? '再添一个' : '添加'}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
});
