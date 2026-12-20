import { useCallback, useEffect, useMemo, useRef } from 'react';

import { clipboardBridge } from '@/bridge/clipboardBridge';
import { pluginBridge } from '@/bridge/pluginBridge';
import { toBridgeError } from '@/bridge/runtime';
import { storageBridge } from '@/bridge/storageBridge';
import type { DockTheme } from '@/types/dock';
import type { ToastTone } from '@/types/module';
import type { InstalledPluginRecord } from '@/types/plugin';
import { loadPluginSettings, subscribePluginSettings } from './usePluginSettings';

const THEME_VAR_KEYS = [
  '--text-primary',
  '--text-secondary',
  '--text-muted',
  '--surface-card',
  '--surface-card-hover',
  '--surface-subtle',
  '--surface-subtle-hover',
  '--surface-input',
  '--border-card',
  '--border-divider',
  '--accent',
  '--accent-soft',
  '--accent-hover',
  '--accent-ring',
  '--on-accent',
  '--success',
  '--danger',
  '--danger-soft',
  '--warning',
  '--warning-soft',
  '--surface-panel-solid',
  '--surface-overlay',
  '--border-card-hover',
] as const;

function readThemeVars(targetEl?: HTMLElement | null): Record<string, string> {
  const styles = getComputedStyle(targetEl ?? document.documentElement);
  const out: Record<string, string> = {};
  for (const key of THEME_VAR_KEYS) {
    const val = styles.getPropertyValue(key).trim();
    if (val) out[key] = val;
  }
  return out;
}

function makeSandboxToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tok-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeToastTone(raw: unknown): ToastTone {
  return raw === 'success' || raw === 'warning' || raw === 'error' ? raw : 'info';
}

interface PluginSandboxFrameProps {
  plugin: InstalledPluginRecord;
  theme?: DockTheme;
  /** 当外部样式变化（例如桌面透明框浓度/层级变化）时触发重新同步 CSS 变量 */
  styleRevision?: string;
  className?: string;
  onNotify: (message: string, tone?: ToastTone, durationMs?: number) => void;
  onRequestFocus?: () => void;
}

/**
 * 共享隔离沙箱内核组件：
 * 供「侧边栏完整视图（PluginRuntimeHost）」、「首页 Bento 卡片」与「桌面透明框小组件」三端统一复用。
 * - 通过 `http://deskdock-plugin.localhost/<id>/index.html` 加载本地已校验插件包；
 * - iframe 锁定 `sandbox="allow-scripts allow-forms"`（无 allow-same-origin），令牌校验 postMessage 通信；
 * - 自动从宿主容器读取最新主题/透明框 CSS 变量并实时推送到插件内部。
 */
export function PluginSandboxFrame({
  plugin,
  theme,
  styleRevision,
  className = 'h-full w-full',
  onNotify,
  onRequestFocus,
}: PluginSandboxFrameProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const token = useMemo(
    () => makeSandboxToken(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plugin.id, plugin.installedAt],
  );

  const sandboxUrl = useMemo(
    () =>
      `http://deskdock-plugin.localhost/${encodeURIComponent(plugin.id)}/index.html?token=${encodeURIComponent(token)}&v=${plugin.installedAt}`,
    [plugin.id, plugin.installedAt, token],
  );

  const permissions = useMemo(
    () => new Set(plugin.manifest.permissions ?? []),
    [plugin.manifest.permissions],
  );

  const postToIframe = useCallback(
    (payload: Record<string, unknown>) => {
      const target = iframeRef.current?.contentWindow;
      if (!target) return;
      target.postMessage({ __deskdockHost: true, token, ...payload }, '*');
    },
    [token],
  );

  // 主题或桌面透明框样式变更时实时推送最新 CSS 变量
  useEffect(() => {
    const sync = () =>
      postToIframe({ type: 'host:theme', themeVars: readThemeVars(containerRef.current) });
    const id = window.requestAnimationFrame(sync);
    window.addEventListener('deskdock:palette', sync);
    return () => {
      window.cancelAnimationFrame(id);
      window.removeEventListener('deskdock:palette', sync);
    };
  }, [postToIframe, styleRevision, theme]);

  // 插件设置变化（含跨窗口修改）时实时同步到运行中的沙箱页面
  useEffect(() => {
    const pushSettings = () => {
      void loadPluginSettings(plugin.id, plugin.manifest.settingsSchema).then((settings) => {
        postToIframe({ type: 'host:settings', settings });
      });
    };
    const unsubLocal = subscribePluginSettings(plugin.id, pushSettings);
    let disposed = false;
    let unsubRemote: (() => void) | undefined;
    void storageBridge
      .onModuleUpdated(`plugin-settings-${plugin.id}`, () => {
        if (!disposed) pushSettings();
      })
      .then((fn) => {
        if (disposed) fn();
        else unsubRemote = fn;
      });
    return () => {
      disposed = true;
      unsubLocal();
      unsubRemote?.();
    };
  }, [plugin.id, plugin.manifest.settingsSchema, postToIframe]);

  // 监听来自插件沙箱的受控 RPC 消息
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const win = iframeRef.current?.contentWindow;
      if (!win || event.source !== win) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.__deskdockPlugin !== true || data.token !== token) return;

      if (data.type === 'bridge:focus') {
        onRequestFocus?.();
        return;
      }

      if (data.type === 'bridge:hello') {
        void loadPluginSettings(plugin.id, plugin.manifest.settingsSchema).then((settings) => {
          postToIframe({
            type: 'host:init',
            themeVars: readThemeVars(containerRef.current),
            settings,
          });
        });
        return;
      }

      if (data.type !== 'bridge:call' || typeof data.reqId !== 'string') return;
      const reqId = data.reqId;
      const method = typeof data.method === 'string' ? data.method : '';
      const payload = (data.payload ?? {}) as Record<string, unknown>;

      const replyOk = (result: unknown) => {
        postToIframe({ type: 'host:reply', reqId, ok: true, result });
      };
      const replyErr = (err: unknown) => {
        postToIframe({
          type: 'host:reply',
          reqId,
          ok: false,
          error: toBridgeError(err, '插件桥接调用失败').message,
        });
      };

      void (async () => {
        try {
          switch (method) {
            case 'notify': {
              const message = typeof payload.message === 'string' ? payload.message.trim() : '';
              if (message) {
                onNotify(message.slice(0, 140), normalizeToastTone(payload.kind));
              }
              replyOk(true);
              return;
            }
            case 'copyText': {
              if (!permissions.has('clipboard')) {
                throw new Error('插件未声明 clipboard 权限');
              }
              const text = typeof payload.text === 'string' ? payload.text : '';
              if (text) {
                await clipboardBridge.writeText(text);
              }
              replyOk(true);
              return;
            }
            case 'loadData': {
              if (!permissions.has('storage')) {
                throw new Error('插件未声明 storage 权限');
              }
              const res = await storageBridge.loadModule<unknown>(`plugin-${plugin.id}`, null);
              replyOk(res.status === 'loaded' ? res.data : null);
              return;
            }
            case 'saveData': {
              if (!permissions.has('storage')) {
                throw new Error('插件未声明 storage 权限');
              }
              await storageBridge.saveModule(`plugin-${plugin.id}`, payload.data ?? null);
              replyOk(true);
              return;
            }
            case 'getSettings': {
              const settings = await loadPluginSettings(plugin.id, plugin.manifest.settingsSchema);
              replyOk(settings);
              return;
            }
            case 'httpPost': {
              if (!permissions.has('network')) {
                throw new Error('插件未声明 network 权限');
              }
              const url = typeof payload.url === 'string' ? payload.url : '';
              const body = typeof payload.body === 'string' ? payload.body : '';
              const rawHeaders =
                typeof payload.headers === 'object' && payload.headers !== null
                  ? (payload.headers as Record<string, unknown>)
                  : {};
              const headers: Record<string, string> = {};
              for (const [k, v] of Object.entries(rawHeaders)) {
                if (typeof v === 'string') headers[k] = v;
              }
              const resp = await pluginBridge.httpPost(plugin.id, url, headers, body);
              replyOk(resp);
              return;
            }
            default:
              throw new Error(`未知插件能力方法: ${method}`);
          }
        } catch (err) {
          replyErr(err);
        }
      })();
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [
    onNotify,
    onRequestFocus,
    permissions,
    plugin.id,
    plugin.manifest.settingsSchema,
    postToIframe,
    token,
  ]);

  return (
    <div ref={containerRef} className={className}>
      <iframe
        ref={iframeRef}
        title={plugin.manifest.name}
        src={sandboxUrl}
        sandbox="allow-scripts allow-forms"
        referrerPolicy="no-referrer"
        className="h-full w-full border-0 bg-transparent"
      />
    </div>
  );
}
