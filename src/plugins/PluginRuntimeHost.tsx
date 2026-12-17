import { Pin, PinOff, Power, Settings2, ShieldCheck } from 'lucide-react';

import type { DockTheme } from '@/types/dock';
import type { ToastTone } from '@/types/module';
import type { InstalledPluginRecord } from '@/types/plugin';
import { buildPluginGradient, resolvePluginIcon } from './pluginIcons';
import { PluginSandboxFrame } from './PluginSandboxFrame';

interface PluginRuntimeHostProps {
  plugin: InstalledPluginRecord;
  theme: DockTheme;
  pinnedDesktop?: boolean;
  onNotify: (message: string, tone?: ToastTone, durationMs?: number) => void;
  onRequestFocus: () => void;
  onTogglePinDesktop?: (pluginId: string) => void;
  onOpenSettings: (pluginId: string) => void;
  onStopPlugin: (pluginId: string) => void;
}

/**
 * 侧边栏独立视图中的插件运行宿主（带顶部操作条：固定到桌面、参数设置、一键停止）。
 */
export function PluginRuntimeHost({
  plugin,
  theme,
  pinnedDesktop = false,
  onNotify,
  onRequestFocus,
  onTogglePinDesktop,
  onOpenSettings,
  onStopPlugin,
}: PluginRuntimeHostProps) {
  const Icon = resolvePluginIcon(plugin.manifest.iconName);

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-white shadow-xs"
            style={{
              background: buildPluginGradient(
                plugin.manifest.accentColor,
                plugin.manifest.accentGradient,
              ),
            }}
          >
            <Icon className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="truncate text-[12.5px] font-semibold">{plugin.manifest.name}</h2>
              <span
                className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-px text-[9.5px] font-medium"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                <ShieldCheck className="h-2.5 w-2.5" />v{plugin.manifest.version}
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onTogglePinDesktop ? (
            <button
              type="button"
              title={
                pinnedDesktop
                  ? `已固定到桌面（点击收回「${plugin.manifest.name}」）`
                  : `将「${plugin.manifest.name}」固定为桌面透明框`
              }
              onClick={() => onTogglePinDesktop(plugin.id)}
              className="fluent-pill fluent-icon-btn inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
              style={
                pinnedDesktop
                  ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                  : { background: 'var(--surface-subtle)' }
              }
            >
              {pinnedDesktop ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
              {pinnedDesktop ? '收回桌面' : '固定桌面'}
            </button>
          ) : null}

          <button
            type="button"
            title={`配置「${plugin.manifest.name}」首页卡片、桌面固定与参数`}
            onClick={() => onOpenSettings(plugin.id)}
            className="fluent-pill fluent-icon-btn inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
            style={{ background: 'var(--surface-subtle)' }}
          >
            <Settings2 className="h-3 w-3" />
            设置
          </button>

          <button
            type="button"
            title={`停止运行「${plugin.manifest.name}」（释放沙箱与桌面窗口，可随时重新启用）`}
            onClick={() => onStopPlugin(plugin.id)}
            className="fluent-pill fluent-icon-btn inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
            style={{ background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }}
          >
            <Power className="h-3 w-3" />
            停止
          </button>
        </div>
      </div>

      <PluginSandboxFrame
        plugin={plugin}
        theme={theme}
        onNotify={onNotify}
        onRequestFocus={onRequestFocus}
        className="relative min-h-0 flex-1 overflow-hidden rounded-2xl border"
      />
    </section>
  );
}
