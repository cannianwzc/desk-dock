import { ArrowLeft, ArrowUpRight, RotateCcw } from 'lucide-react';

import { SettingsForm } from '@/components/settings/SettingsForm';
import type { WidgetId } from '@/types/widget';
import { getWidgetById } from './registry';
import { useWidgetSettings } from './useWidgetSettings';
import { type HomeSlotBinding, WidgetPlacementSection } from './WidgetPlacementSection';

interface AppSettingsViewProps {
  widgetId: WidgetId;
  homeSlot?: HomeSlotBinding;
  onBack: () => void;
  onOpenModule?: (moduleId: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

/**
 * 通用组件化应用设置页：
 * - 上半区：复用 `WidgetPlacementSection` 控制桌面固定、层级、透明框浓度与首页卡片展示；
 * - 下半区：由应用自身 `settingsSchema` 声明式驱动的专属配置。
 */
export function AppSettingsView({
  widgetId,
  homeSlot,
  onBack,
  onOpenModule,
  onNotify,
}: AppSettingsViewProps) {
  const def = getWidgetById(widgetId);
  const { values, setSetting, reset } = useWidgetSettings(widgetId);

  if (!def) {
    return null;
  }

  const Icon = def.icon;

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            title="返回"
            className="fluent-pill fluent-icon-btn inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
            style={{ background: 'var(--surface-subtle)' }}
          >
            <ArrowLeft className="h-3 w-3" />
            返回
          </button>

          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-white"
            style={{ background: def.accentGradient }}
          >
            <Icon className="h-3.5 w-3.5" />
          </span>

          <div className="min-w-0">
            <h2 className="truncate text-[12.5px] font-semibold">{def.name} · 设置</h2>
          </div>
        </div>

        {def.targetModuleId && onOpenModule ? (
          <button
            type="button"
            onClick={() => onOpenModule(def.targetModuleId as string)}
            className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            完整积木
            <ArrowUpRight className="h-3 w-3" />
          </button>
        ) : null}
      </div>

      <div className="desk-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-0.5">
        <WidgetPlacementSection
          widgetId={widgetId}
          widgetName={def.name}
          homeSlot={homeSlot}
          onNotify={onNotify}
        />

        {def.settingsSchema && def.settingsSchema.length > 0 ? (
          <SettingsForm sections={def.settingsSchema} values={values} onChange={setSetting} />
        ) : null}

        <div className="flex justify-end pb-1">
          <button
            type="button"
            onClick={() => {
              reset();
              onNotify?.(`已恢复「${def.name}」默认专属设置`, 'info');
            }}
            className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px]"
            style={{ background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }}
          >
            <RotateCcw className="h-3 w-3" />
            恢复默认设置
          </button>
        </div>
      </div>
    </section>
  );
}
