import { ArrowLeft, ArrowUpRight, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { storageBridge } from '@/bridge/storageBridge';
import { SettingsForm } from '@/components/settings/SettingsForm';
import type {
  SegmentedOption,
  SettingPrimitiveValue,
  SettingSectionSchema,
  SettingValuesMap,
} from '@/types/settings';
import type { WidgetId } from '@/types/widget';
import { getWidgetById } from './registry';
import { useWidgetSettings } from './useWidgetSettings';
import { type HomeSlotBinding, WidgetPlacementSection } from './WidgetPlacementSection';

export interface WidgetInstanceBinding {
  instanceId: string;
  customTitle?: string;
  config?: SettingValuesMap;
  onChangeTitle: (title: string) => void;
  onChangeConfig: (key: string, value: SettingPrimitiveValue) => void;
  onResetConfig: () => void;
  onRemoveInstance: () => void;
}

interface AppSettingsViewProps {
  widgetId: WidgetId;
  homeSlot?: HomeSlotBinding;
  instanceBinding?: WidgetInstanceBinding;
  onBack: () => void;
  onOpenModule?: (moduleId: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

interface StoredShelfGroups {
  groups?: { id: string; name: string }[];
}

/**
 * 通用组件化应用设置页：
 * - 当传入 `instanceBinding` 时，支持为首页单个组件实例独立命名与独立配置（如文件格绑定特定分组 A / B）；
 * - 否则作为全局应用设置页，复用 `WidgetPlacementSection` 控制桌面固定与全局默认参数。
 */
export function AppSettingsView({
  widgetId,
  homeSlot,
  instanceBinding,
  onBack,
  onOpenModule,
  onNotify,
}: AppSettingsViewProps) {
  const def = getWidgetById(widgetId);
  const {
    values: mergedValues,
    setSetting,
    reset,
  } = useWidgetSettings(widgetId, instanceBinding?.config);
  const [fileGroups, setFileGroups] = useState<SegmentedOption[]>([]);
  const [titleDraft, setTitleDraft] = useState(instanceBinding?.customTitle ?? '');

  useEffect(() => {
    setTitleDraft(instanceBinding?.customTitle ?? '');
  }, [instanceBinding?.instanceId, instanceBinding?.customTitle]);

  // 为「常用文件格」动态拉取用户在文件收纳盒中创建的真实分组列表
  useEffect(() => {
    if (widgetId !== 'files') return;
    let disposed = false;
    void storageBridge
      .loadModule<StoredShelfGroups>('file-shelf', {})
      .then((res) => {
        if (disposed) return;
        const groups = Array.isArray(res.data?.groups) ? res.data.groups : [];
        setFileGroups(
          groups
            .filter((g) => g && typeof g.id === 'string' && typeof g.name === 'string')
            .map((g) => ({ value: g.id, label: `分组：${g.name}` })),
        );
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
    };
  }, [widgetId]);

  const effectiveSections = useMemo<readonly SettingSectionSchema[]>(() => {
    if (!def?.settingsSchema) return [];
    if (widgetId !== 'files' || fileGroups.length === 0) {
      return def.settingsSchema;
    }
    return def.settingsSchema.map((section) => ({
      ...section,
      fields: section.fields.map((field) => {
        if (field.type === 'select' && field.key === 'groupId') {
          return {
            ...field,
            options: [...field.options, ...fileGroups],
          };
        }
        return field;
      }),
    }));
  }, [def?.settingsSchema, fileGroups, widgetId]);

  if (!def) {
    return null;
  }

  const Icon = def.icon;
  const handleChangeField = (key: string, value: SettingPrimitiveValue) => {
    if (instanceBinding) {
      instanceBinding.onChangeConfig(key, value);
    } else {
      setSetting(key, value);
    }
  };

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
            <h2 className="truncate text-[12.5px] font-semibold">
              {instanceBinding?.customTitle?.trim() || def.name} ·{' '}
              {instanceBinding ? '独立卡片配置' : '设置'}
            </h2>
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
        {instanceBinding ? (
          <div className="fluent-card space-y-2 rounded-xl p-3">
            <div>
              <p className="text-[12px] font-semibold">当前首页卡片独立名称</p>
              <p className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                同一组件可在首页拖出多个副本并分别配置（例如：工作文件 /
                学习资料）；留空则使用默认名称
              </p>
            </div>
            <input
              type="text"
              value={titleDraft}
              maxLength={24}
              onChange={(e) => {
                setTitleDraft(e.target.value);
                instanceBinding.onChangeTitle(e.target.value);
              }}
              placeholder={def.name}
              className="w-full rounded-lg px-2.5 py-1.5 text-xs focus:outline-none"
              style={{
                background: 'var(--surface-input)',
                border: '1px solid var(--border-card)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
        ) : null}

        <WidgetPlacementSection
          widgetId={widgetId}
          widgetName={def.name}
          homeSlot={instanceBinding ? undefined : homeSlot}
          onNotify={onNotify}
        />

        {effectiveSections.length > 0 ? (
          <SettingsForm
            sections={effectiveSections}
            values={mergedValues}
            onChange={handleChangeField}
          />
        ) : null}

        <div className="flex items-center justify-between gap-2 pb-1">
          {instanceBinding ? (
            <button
              type="button"
              onClick={() => {
                instanceBinding.onRemoveInstance();
                onBack();
              }}
              className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px]"
              style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
            >
              <Trash2 className="h-3 w-3" />
              从首页移除此卡片
            </button>
          ) : (
            <span />
          )}

          <button
            type="button"
            onClick={() => {
              if (instanceBinding) {
                instanceBinding.onResetConfig();
                setTitleDraft('');
                onNotify?.('已恢复该卡片默认配置', 'info');
              } else {
                reset();
                onNotify?.(`已恢复「${def.name}」默认专属设置`, 'info');
              }
            }}
            className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px]"
            style={{ background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }}
          >
            <RotateCcw className="h-3 w-3" />
            {instanceBinding ? '重置此卡片配置' : '恢复默认设置'}
          </button>
        </div>
      </div>
    </section>
  );
}
