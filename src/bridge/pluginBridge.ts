import { listen } from '@tauri-apps/api/event';

import type {
  FeedbackSubmitRequest,
  FeedbackSubmitResponse,
  InstalledPluginRecord,
  PluginHttpResponse,
  StoreCatalogResponse,
  StoreConfig,
} from '@/types/plugin';
import { invokeBridge, isTauriRuntime } from './runtime';

let previewStoreUrl = 'http://127.0.0.1:8787';

export const pluginBridge = {
  async getStoreConfig(): Promise<StoreConfig> {
    if (!isTauriRuntime()) {
      return { storeUrl: previewStoreUrl };
    }
    return invokeBridge<StoreConfig>('store_get_config');
  },

  async setStoreUrl(storeUrl: string): Promise<StoreConfig> {
    if (!isTauriRuntime()) {
      previewStoreUrl = storeUrl.trim().replace(/\/+$/, '');
      return { storeUrl: previewStoreUrl };
    }
    return invokeBridge<StoreConfig>('store_set_url', { storeUrl });
  },

  async fetchCatalog(): Promise<StoreCatalogResponse> {
    if (!isTauriRuntime()) {
      const resp = await fetch(`${previewStoreUrl}/api/modules`);
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      return (await resp.json()) as StoreCatalogResponse;
    }
    return invokeBridge<StoreCatalogResponse>('store_fetch_catalog');
  },

  async submitFeedback(payload: FeedbackSubmitRequest): Promise<FeedbackSubmitResponse> {
    if (!isTauriRuntime()) {
      const resp = await fetch(`${previewStoreUrl}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await resp.json().catch(() => ({}))) as Partial<FeedbackSubmitResponse> & {
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || `提交失败（HTTP ${resp.status}）`);
      }
      return {
        id: data.id ?? '',
        createdAt: data.createdAt ?? new Date().toISOString(),
      };
    }
    return invokeBridge<FeedbackSubmitResponse>('store_submit_feedback', { payload });
  },

  async listInstalled(): Promise<InstalledPluginRecord[]> {
    if (!isTauriRuntime()) {
      return [];
    }
    return invokeBridge<InstalledPluginRecord[]>('plugin_list_installed');
  },

  async installPlugin(pluginId: string): Promise<InstalledPluginRecord> {
    if (!isTauriRuntime()) {
      throw new Error('模块本地安装仅在 DeskDock 桌面端可用');
    }
    return invokeBridge<InstalledPluginRecord>('plugin_install', { pluginId });
  },

  async setPluginEnabled(pluginId: string, enabled: boolean): Promise<InstalledPluginRecord[]> {
    if (!isTauriRuntime()) {
      return [];
    }
    return invokeBridge<InstalledPluginRecord[]>('plugin_set_enabled', { pluginId, enabled });
  },

  async uninstallPlugin(pluginId: string, clearData = true): Promise<InstalledPluginRecord[]> {
    if (!isTauriRuntime()) {
      return [];
    }
    return invokeBridge<InstalledPluginRecord[]>('plugin_uninstall', { pluginId, clearData });
  },

  async httpPost(
    pluginId: string,
    url: string,
    headers: Record<string, string>,
    body: string,
  ): Promise<PluginHttpResponse> {
    if (!isTauriRuntime()) {
      throw new Error('插件网络代理仅在 DeskDock 桌面端可用');
    }
    return invokeBridge<PluginHttpResponse>('plugin_http_post', { pluginId, url, headers, body });
  },

  async onPluginsChanged(handler: (records: InstalledPluginRecord[]) => void): Promise<() => void> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<InstalledPluginRecord[]>('plugins://changed', (event) => {
      handler(event.payload);
    });
  },
};
