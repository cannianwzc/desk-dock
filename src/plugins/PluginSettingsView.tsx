import { ArrowLeft, ArrowUpRight, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { pluginBridge } from '@/bridge/pluginBridge';
import { toBridgeError } from '@/bridge/runtime';
import { SettingsForm } from '@/components/settings/SettingsForm';
import type { ToastTone } from '@/types/module';
import { type InstalledPluginRecord, PERMISSION_LABELS } from '@/types/plugin';
import { toPluginWidgetId } from '@/types/widget';
import { type HomeSlotBinding, WidgetPlacementSection } from '@/widgets/WidgetPlacementSection';
import { buildPluginGradient, resolvePluginIcon } from './pluginIcons';
import { usePluginSettings } from './usePluginSettings';

interface PluginSettingsViewProps {
  plugin: InstalledPluginRecord;
  busy?: boolean;
  homeSlot?: HomeSlotBinding;
  onBack: () => void;
  onOpenPlugin: (pluginId: string) => void;
  onToggleEnabled?: (pluginId: string, enabled: boolean) => void;
  onUninstall?: (pluginId: string) => void;
  onNotify?: (message: string, tone?: ToastTone) => void;
}

export function PluginSettingsView({
  plugin,
  busy = false,
  homeSlot,
  onBack,
  onOpenPlugin,
  onToggleEnabled,
  onUninstall,
  onNotify,
}: PluginSettingsViewProps) {
  const { schema, values, setSetting, reset } = usePluginSettings(
    plugin.id,
    plugin.manifest.settingsSchema,
  );
  const [confirmUninstall, setConfirmUninstall] = useState(false);
  const [localBusy, setLocalBusy] = useState(false);

  const isBusy = busy || localBusy;

  const handleToggleEnabled = async (nextEnabled: boolean) => {
    if (onToggleEnabled) {
      onToggleEnabled(plugin.id, nextEnabled);
      return;
    }
    setLocalBusy(true);
    try {
      await pluginBridge.setPluginEnabled(plugin.id, nextEnabled);
      onNotify?.(
        nextEnabled ? `已启用「${plugin.manifest.name}」` : `已停止「${plugin.manifest.name}」`,
        nextEnabled ? 'success' : 'info',
      );
      if (!nextEnabled) onBack();
    } catch (err) {
      onNotify?.(toBridgeError(err, '切换模块状态失败').message, 'error');
    } finally {
      setLocalBusy(false);
    }
  };

  const handleUninstall = async () => {
    if (onUninstall) {
      onUninstall(plugin.id);
      return;
    }
    setLocalBusy(true);
    try {
      await pluginBridge.uninstallPlugin(plugin.id, true);
      onNotify?.(`已彻底卸载「${plugin.manifest.name}」`, 'info');
      onBack();
    } catch (err) {
      onNotify?.(toBridgeError(err, '卸载模块失败').message, 'error');
    } finally {
      setLocalBusy(false);
    }
  };

  const Icon = resolvePluginIcon(plugin.manifest.iconName);
  const sizeKb = Math.max(1, Math.round(plugin.sizeBytes / 1024));
  const widgetId = toPluginWidgetId(plugin.id);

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
            style={{
              background: buildPluginGradient(
                plugin.manifest.accentColor,
                plugin.manifest.accentGradient,
              ),
            }}
          >
            <Icon className="h-3.5 w-3.5" />
          </span>

          <h2 className="truncate text-[12.5px] font-semibold">{plugin.manifest.name} · 设置</h2>
        </div>

        {plugin.enabled ? (
          <button
            type="button"
            onClick={() => onOpenPlugin(plugin.id)}
            className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            打开应用
            <ArrowUpRight className="h-3 w-3" />
          </button>
        ) : null}
      </div>

      <div className="desk-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-0.5">
        <div className="fluent-card space-y-2.5 rounded-2xl p-3">
          <div className="flex items-center justify-between gap-2.5">
            <div className="min-w-0">
              <p className="text-[11.5px] font-semibold">模块运行状态</p>
              <p className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                {plugin.enabled
                  ? '运行中：支持侧边栏、首页卡片与独立桌面透明框'
                  : '已停止：已卸载沙箱实例并自动收回桌面小组件'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              disabled={isBusy}
              aria-checked={plugin.enabled}
              aria-label={plugin.enabled ? '停止模块' : '启用模块'}
              onClick={() => void handleToggleEnabled(!plugin.enabled)}
              className="fluent-switch relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 disabled:opacity-50"
              style={{
                background: plugin.enabled ? 'var(--accent)' : 'var(--surface-subtle-hover)',
              }}
            >
              <span className="fluent-switch-thumb" />
            </button>
          </div>

          <div
            className="space-y-1.5 pt-2 text-[10.5px]"
            style={{ borderTop: '1px solid var(--border-divider)', color: 'var(--text-secondary)' }}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium">v{plugin.manifest.version}</span>
              <span>·</span>
              <span>作者：{plugin.manifest.author}</span>
              <span>·</span>
              <span>体积：{sizeKb} KB</span>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <ShieldCheck className="h-3 w-3 shrink-0" style={{ color: 'var(--accent)' }} />
              {plugin.manifest.permissions.length > 0 ? (
                plugin.manifest.permissions.map((perm) => (
                  <span
                    key={perm}
                    className="rounded-md px-1.5 py-0.5 text-[10px]"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    {PERMISSION_LABELS[perm] ?? perm}
                  </span>
                ))
              ) : (
                <span>无特殊系统权限</span>
              )}
            </div>
          </div>
        </div>

        {/* 复用通用「桌面固定 + 首页卡片」组件 */}
        <WidgetPlacementSection
          widgetId={widgetId}
          widgetName={plugin.manifest.name}
          disabled={!plugin.enabled}
          disabledReason="请先开启上方「模块运行状态」，再添加到首页或固定到桌面"
          homeSlot={homeSlot}
          onNotify={onNotify}
        />

        {schema.length > 0 ? (
          <SettingsForm sections={schema} values={values} onChange={setSetting} />
        ) : (
          <div
            className="fluent-card rounded-2xl p-3 text-[11px]"
            style={{ color: 'var(--text-muted)' }}
          >
            该扩展模块暂无额外可配置参数。
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pb-1">
          {schema.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                reset();
                onNotify?.(`已恢复「${plugin.manifest.name}」默认参数`, 'info');
              }}
              className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px]"
              style={{ background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }}
            >
              <RotateCcw className="h-3 w-3" />
              恢复默认参数
            </button>
          ) : (
            <span />
          )}

          {confirmUninstall ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setConfirmUninstall(false)}
                className="fluent-pill cursor-pointer rounded-lg px-2 py-1 text-[11px]"
                style={{ background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }}
              >
                取消
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleUninstall()}
                className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
              >
                <Trash2 className="h-3 w-3" />
                确认彻底卸载
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setConfirmUninstall(true)}
              className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
              style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
            >
              <Trash2 className="h-3 w-3" />
              卸载模块
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
