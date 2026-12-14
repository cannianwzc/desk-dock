import { ArrowLeft, ChevronRight, Settings2 } from 'lucide-react';
import { useMemo, useState } from 'react';

import {
  type DockModuleCategory,
  type DockModuleDefinition,
  MODULE_CATEGORIES,
} from '@/types/module';

type ModuleFilter = 'all' | 'enabled' | DockModuleCategory;

interface ModuleManagerPanelProps {
  modules: readonly DockModuleDefinition[];
  enabledModules: string[];
  configurableModuleIds?: ReadonlySet<string>;
  isHorizontal: boolean;
  onToggleModule: (moduleId: string) => void;
  onOpenModule: (moduleId: string) => void;
  onOpenModuleSettings?: (moduleId: string) => void;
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
  onToggleModule,
  onOpenModule,
  onOpenModuleSettings,
  onClose,
}: ModuleManagerPanelProps) {
  const [filter, setFilter] = useState<ModuleFilter>('all');

  const enabledCount = useMemo(
    () => modules.filter((mod) => enabledModules.includes(mod.id)).length,
    [enabledModules, modules],
  );

  const visibleModules = useMemo(() => {
    return modules.filter((mod) => {
      if (filter === 'all') return true;
      if (filter === 'enabled') return enabledModules.includes(mod.id);
      return mod.category === filter;
    });
  }, [enabledModules, filter, modules]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <div
          className="no-scrollbar flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-xl p-0.5"
          style={{ background: 'var(--surface-subtle)' }}
        >
          {FILTER_TABS.map((tab) => {
            const active = filter === tab.id;
            const count =
              tab.id === 'all' ? modules.length : tab.id === 'enabled' ? enabledCount : null;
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

      <div className="desk-scroll min-h-0 flex-1 overflow-y-auto pr-0.5">
        {visibleModules.length === 0 ? (
          <div
            className="flex h-36 items-center justify-center rounded-2xl text-xs"
            style={{ background: 'var(--surface-subtle)', color: 'var(--text-muted)' }}
          >
            当前分类暂无可用积木
          </div>
        ) : (
          <div className={`grid gap-2 pb-1 ${isHorizontal ? 'grid-cols-3' : 'grid-cols-2'}`}>
            {visibleModules.map((mod) => {
              const enabled = enabledModules.includes(mod.id);
              const hasSettings = Boolean(
                onOpenModuleSettings && configurableModuleIds?.has(mod.id),
              );
              const Icon = mod.icon;
              return (
                <article
                  key={mod.id}
                  className={`fluent-card group flex flex-col justify-between gap-2 rounded-2xl p-3 text-left ${
                    enabled ? '' : 'opacity-75'
                  }`}
                >
                  {/* 顶部独立操作区：左侧图标 + 右侧设置按钮与独立胶囊开关 */}
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-106"
                      style={{
                        background: mod.accentGradient,
                        filter: enabled ? undefined : 'grayscale(0.45)',
                      }}
                    >
                      <Icon className="h-4 w-4" />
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
                          title={enabled ? `点击停用「${mod.name}」` : `点击启用「${mod.name}」`}
                          onClick={() => onToggleModule(mod.id)}
                          className="fluent-switch relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5"
                          style={{
                            background: enabled ? 'var(--accent)' : 'var(--surface-subtle-hover)',
                          }}
                        >
                          <span className="fluent-switch-thumb" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 下方独立信息与打开入口区：优先打开专属设置，也可一键进入积木 */}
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
        )}
      </div>
    </div>
  );
}
