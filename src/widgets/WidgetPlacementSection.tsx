import { Columns2, Layers, Monitor, Pin, Square } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { toBridgeError } from '@/bridge/runtime';
import { widgetBridge } from '@/bridge/widgetBridge';
import type { ToastTone } from '@/types/module';
import type { DesktopWidgetState, WidgetId, WidgetLayer, WidgetSize } from '@/types/widget';

export interface HomeSlotBinding {
  enabled: boolean;
  size: WidgetSize;
  onToggleEnabled: () => void;
  onToggleSize: () => void;
}

interface WidgetPlacementSectionProps {
  widgetId: WidgetId;
  widgetName: string;
  disabled?: boolean;
  disabledReason?: string;
  homeSlot?: HomeSlotBinding;
  onNotify?: (message: string, tone?: ToastTone) => void;
}

/**
 * 通用「桌面固定 + 首页卡片」配置区块：
 * 内置积木与模块商店下载的扩展统一复用，保证交互、透明度与层级控制完全一致。
 */
export function WidgetPlacementSection({
  widgetId,
  widgetName,
  disabled = false,
  disabledReason,
  homeSlot,
  onNotify,
}: WidgetPlacementSectionProps) {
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

  const isPinnedDesktop = Boolean(desktopState?.open);
  const layer: WidgetLayer = desktopState?.layer ?? 'desktop';
  const opacityPct = Math.round((desktopState?.opacity ?? 0.18) * 100);

  const handleToggleDesktopPin = async () => {
    if (disabled && !isPinnedDesktop) {
      onNotify?.(disabledReason ?? '请先启用该模块后再固定到桌面', 'warning');
      return;
    }
    setBusy(true);
    try {
      if (isPinnedDesktop) {
        await widgetBridge.closeWidget(widgetId);
        onNotify?.(`已从桌面收回「${widgetName}」`, 'info');
      } else {
        await widgetBridge.openWidget(widgetId, layer);
        onNotify?.(`已将「${widgetName}」固定到桌面`, 'success');
      }
      await loadDesktopState();
    } catch (err) {
      onNotify?.(toBridgeError(err, '切换桌面固定状态失败').message, 'error');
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
    <div className="fluent-card space-y-2.5 rounded-2xl p-3">
      <div className="flex items-center gap-1.5">
        <Monitor className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
        <span className="text-[12px] font-semibold">桌面固定与首页卡片</span>
      </div>

      <div className="flex items-center justify-between gap-2.5">
        <div className="min-w-0">
          <p className="text-[11.5px] font-medium">固定到桌面显示</p>
          <p className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            {disabled
              ? (disabledReason ?? '模块已停止，开启后可固定为桌面透明框')
              : '作为独立透明微组件常驻桌面，支持拖边框缩放与 Win+D 防隐藏'}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          disabled={busy || (disabled && !isPinnedDesktop)}
          aria-checked={isPinnedDesktop}
          aria-label={`固定 ${widgetName} 到桌面`}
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
        <div className="space-y-2.5 pt-2" style={{ borderTop: '1px solid var(--border-divider)' }}>
          <div className="flex items-center justify-between gap-2.5">
            <div className="min-w-0">
              <p className="text-[11.5px] font-medium">在「我的工作台」首页展示</p>
              <p className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                开启后作为首页卡片展示，支持拖拽排序与半宽/整行切换
              </p>
            </div>
            <button
              type="button"
              role="switch"
              disabled={disabled && !homeSlot.enabled}
              aria-checked={homeSlot.enabled}
              aria-label="首页显示开关"
              onClick={homeSlot.onToggleEnabled}
              className="fluent-switch relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 disabled:opacity-50"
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
  );
}
