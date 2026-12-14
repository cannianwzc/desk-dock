import {
  ArrowLeft,
  ArrowUpRight,
  Columns2,
  Layers,
  Monitor,
  Pin,
  RotateCcw,
  Square,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { widgetBridge } from '@/bridge/widgetBridge';
import { SettingsForm } from '@/components/settings/SettingsForm';
import type { DesktopWidgetState, WidgetId, WidgetLayer, WidgetSize } from '@/types/widget';
import { getWidgetById } from './registry';
import { useWidgetSettings } from './useWidgetSettings';

interface HomeSlotBinding {
  enabled: boolean;
  size: WidgetSize;
  onToggleEnabled: () => void;
  onToggleSize: () => void;
}

interface AppSettingsViewProps {
  widgetId: WidgetId;
  homeSlot?: HomeSlotBinding;
  onBack: () => void;
  onOpenModule?: (moduleId: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

/**
 * 通用组件化应用设置页：
 * - 上半区：所有应用共享的「固定到桌面、桌面层级、透明框浓度、首页显示与尺寸」配置；
 * - 下半区：由应用自身 `settingsSchema` 声明式驱动的专属配置（兼容未来 AI 应用 API Key / 模型 / 样式等）。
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
  const [desktopState, setDesktopState] = useState<DesktopWidgetState | null>(null);
  const [busy, setBusy] = useState(false);

  const loadDesktopState = useCallback(async () => {
    const list = await widgetBridge.listStates().catch(() => []);
    const found = list.find((item) => item.widgetId === widgetId) ?? null;
    setDesktopState(found);
  }, [widgetId]);

  useEffect(() => {
    void loadDesktopState();
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void widgetBridge
      .onWidgetsChanged((states) => {
        if (!disposed) {
          setDesktopState(states.find((item) => item.widgetId === widgetId) ?? null);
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
  }, [loadDesktopState, widgetId]);

  if (!def) {
    return null;
  }

  const Icon = def.icon;
  const isPinnedDesktop = Boolean(desktopState?.open);
  const layer: WidgetLayer = desktopState?.layer ?? 'desktop';
  const opacityPct = Math.round((desktopState?.opacity ?? 0.18) * 100);

  const handleToggleDesktopPin = async () => {
    setBusy(true);
    try {
      if (isPinnedDesktop) {
        await widgetBridge.closeWidget(widgetId);
        onNotify?.(`已从桌面收回「${def.name}」`, 'info');
      } else {
        await widgetBridge.openWidget(widgetId, layer);
        onNotify?.(`已将「${def.name}」固定到桌面`, 'success');
      }
      await loadDesktopState();
    } finally {
      setBusy(false);
    }
  };

  const handleSetLayer = async (nextLayer: WidgetLayer) => {
    setDesktopState((prev) => (prev ? { ...prev, layer: nextLayer } : prev));
    await widgetBridge.setLayer(widgetId, nextLayer);
    onNotify?.(
      nextLayer === 'topmost' ? '已切换为悬浮置顶模式' : '已切换为贴桌面透明框模式',
      'info',
    );
  };

  const handleOpacityChange = (pct: number) => {
    const nextVal = Math.max(0.06, Math.min(0.85, pct / 100));
    setDesktopState((prev) => (prev ? { ...prev, opacity: nextVal } : prev));
    void widgetBridge.setOpacity(widgetId, nextVal);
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
        {/* 通用区：桌面固定、层级、透明框浓度与首页展示 */}
        <div className="fluent-card space-y-2.5 rounded-2xl p-3">
          <div className="flex items-center gap-1.5">
            <Monitor className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
            <span className="text-[12px] font-semibold">桌面固定与展示方式</span>
          </div>

          <div className="flex items-center justify-between gap-2.5">
            <div className="min-w-0">
              <p className="text-[11.5px] font-medium">固定到桌面显示</p>
              <p className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                作为独立透明微组件常驻桌面，支持拖边框缩放与 Win+D 防隐藏
              </p>
            </div>
            <button
              type="button"
              role="switch"
              disabled={busy}
              aria-checked={isPinnedDesktop}
              aria-label={`固定 ${def.name} 到桌面`}
              onClick={() => void handleToggleDesktopPin()}
              className="fluent-switch relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 disabled:opacity-50"
              style={{
                background: isPinnedDesktop ? 'var(--accent)' : 'var(--surface-subtle-hover)',
              }}
            >
              <span className="fluent-switch-thumb" />
            </button>
          </div>

          <div className="space-y-1.5">
            <p className="text-[11.5px] font-medium">桌面窗口层级</p>
            <div
              className="grid grid-cols-2 gap-1 rounded-xl p-0.5"
              style={{ background: 'var(--surface-subtle)' }}
            >
              <button
                type="button"
                onClick={() => void handleSetLayer('desktop')}
                className="fluent-pill inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
                style={
                  layer === 'desktop'
                    ? {
                        background: 'var(--surface-card-hover)',
                        color: 'var(--text-primary)',
                        boxShadow: 'var(--shadow-card)',
                      }
                    : { color: 'var(--text-secondary)' }
                }
              >
                <Layers className="h-3 w-3" />
                贴桌面背景透明框
              </button>
              <button
                type="button"
                onClick={() => void handleSetLayer('topmost')}
                className="fluent-pill inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
                style={
                  layer === 'topmost'
                    ? {
                        background: 'var(--surface-card-hover)',
                        color: 'var(--text-primary)',
                        boxShadow: 'var(--shadow-card)',
                      }
                    : { color: 'var(--text-secondary)' }
                }
              >
                <Pin className="h-3 w-3" />
                悬浮置顶
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-medium">透明框底色浓度</span>
              <span
                className="rounded-md px-1.5 py-px text-[10.5px] font-semibold tabular-nums"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                {opacityPct}%
              </span>
            </div>
            <input
              type="range"
              min={6}
              max={85}
              step={2}
              value={opacityPct}
              onChange={(e) => handleOpacityChange(Number(e.target.value))}
              className="h-1.5 w-full cursor-pointer appearance-none rounded-full"
              style={{ background: 'var(--surface-subtle-hover)', accentColor: 'var(--accent)' }}
            />
          </div>

          {homeSlot ? (
            <div
              className="space-y-2.5 pt-2"
              style={{ borderTop: '1px solid var(--border-divider)' }}
            >
              <div className="flex items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-[11.5px] font-medium">在「我的工作台」首页展示</p>
                  <p className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    关闭后仅从首页隐藏，不影响独立积木与桌面小组件
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={homeSlot.enabled}
                  aria-label="首页显示开关"
                  onClick={homeSlot.onToggleEnabled}
                  className="fluent-switch relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5"
                  style={{
                    background: homeSlot.enabled ? 'var(--accent)' : 'var(--surface-subtle-hover)',
                  }}
                >
                  <span className="fluent-switch-thumb" />
                </button>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11.5px] font-medium">首页卡片宽度</p>
                <div
                  className="grid grid-cols-2 gap-1 rounded-xl p-0.5"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (homeSlot.size !== 'half') homeSlot.onToggleSize();
                    }}
                    className="fluent-pill inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
                    style={
                      homeSlot.size === 'half'
                        ? {
                            background: 'var(--surface-card-hover)',
                            color: 'var(--text-primary)',
                            boxShadow: 'var(--shadow-card)',
                          }
                        : { color: 'var(--text-secondary)' }
                    }
                  >
                    <Columns2 className="h-3 w-3" />
                    半宽（1 列）
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (homeSlot.size !== 'full') homeSlot.onToggleSize();
                    }}
                    className="fluent-pill inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
                    style={
                      homeSlot.size === 'full'
                        ? {
                            background: 'var(--surface-card-hover)',
                            color: 'var(--text-primary)',
                            boxShadow: 'var(--shadow-card)',
                          }
                        : { color: 'var(--text-secondary)' }
                    }
                  >
                    <Square className="h-3 w-3" />
                    整行（2 列）
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        {/* 应用专属设置区（声明式 Schema 驱动） */}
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
