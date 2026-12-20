import type { PluginTheme } from '@/theme/palettes';
import type { SettingSectionSchema } from './settings';

export const PLUGIN_TAB_PREFIX = 'plugin:';

export function toPluginTabId(pluginId: string): string {
  return `${PLUGIN_TAB_PREFIX}${pluginId}`;
}

export function fromPluginTabId(tabId: string): string | null {
  return tabId.startsWith(PLUGIN_TAB_PREFIX) ? tabId.slice(PLUGIN_TAB_PREFIX.length) : null;
}

export interface StoreConfig {
  storeUrl: string;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  category: string;
  iconName: string;
  accentColor: string;
  accentGradient?: string;
  permissions: string[];
  settingsSchema?: SettingSectionSchema[];
  theme?: PluginTheme;
}

export interface StoreModuleSummary extends PluginManifest {
  sizeBytes: number;
  sha256: string;
  updatedAt: string;
}

export interface StoreCatalogResponse {
  storeName: string;
  apiVersion: number;
  modules: StoreModuleSummary[];
}

export interface InstalledPluginRecord {
  id: string;
  manifest: PluginManifest;
  enabled: boolean;
  installedAt: number;
  sha256: string;
  sizeBytes: number;
  sourceUrl: string;
}

export interface PluginHttpResponse {
  status: number;
  body: string;
}

export const PERMISSION_LABELS: Record<string, string> = {
  storage: '本地存储',
  clipboard: '剪贴板写入',
  notify: '桌面提示',
  network: '网络请求',
};

export function normalizePluginSettingsSchema(raw: unknown): SettingSectionSchema[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter(
    (item): item is SettingSectionSchema =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as SettingSectionSchema).id === 'string' &&
      typeof (item as SettingSectionSchema).title === 'string' &&
      Array.isArray((item as SettingSectionSchema).fields),
  );
}
