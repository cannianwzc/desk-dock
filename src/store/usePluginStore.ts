import { create } from 'zustand';

import { toBridgeError } from '@/bridge/runtime';
import { pluginBridge } from '@/bridge/pluginBridge';
import type {
  FeedbackSubmitRequest,
  FeedbackSubmitResponse,
  InstalledPluginRecord,
  StoreAnnouncement,
  StoreModuleSummary,
} from '@/types/plugin';

interface PluginStoreState {
  hydrated: boolean;
  storeUrl: string;
  storeName: string;
  announcements: StoreAnnouncement[];
  catalog: StoreModuleSummary[];
  catalogLoading: boolean;
  catalogError: string | null;
  installed: InstalledPluginRecord[];
  busyIds: Record<string, boolean>;

  init: () => Promise<() => void>;
  refreshInstalled: () => Promise<void>;
  refreshCatalog: () => Promise<void>;
  setStoreUrl: (url: string) => Promise<void>;
  submitFeedback: (payload: FeedbackSubmitRequest) => Promise<FeedbackSubmitResponse>;
  installPlugin: (pluginId: string) => Promise<InstalledPluginRecord>;
  setPluginEnabled: (pluginId: string, enabled: boolean) => Promise<void>;
  uninstallPlugin: (pluginId: string, clearData?: boolean) => Promise<void>;
}

export const usePluginStore = create<PluginStoreState>((set, get) => ({
  hydrated: false,
  storeUrl: 'http://127.0.0.1:8787',
  storeName: 'DeskDock 官方模块商店',
  announcements: [],
  catalog: [],
  catalogLoading: false,
  catalogError: null,
  installed: [],
  busyIds: {},

  init: async () => {
    const [config, installed] = await Promise.all([
      pluginBridge.getStoreConfig().catch(() => ({ storeUrl: 'http://127.0.0.1:8787' })),
      pluginBridge.listInstalled().catch(() => []),
    ]);
    set({
      hydrated: true,
      storeUrl: config.storeUrl,
      installed,
    });
    const unlisten = await pluginBridge.onPluginsChanged((nextList) => {
      set({ installed: nextList });
    });
    return () => {
      unlisten();
    };
  },

  refreshInstalled: async () => {
    const installed = await pluginBridge.listInstalled();
    set({ installed });
  },

  refreshCatalog: async () => {
    set({ catalogLoading: true, catalogError: null });
    try {
      const res = await pluginBridge.fetchCatalog();
      set({
        storeName: res.storeName || 'DeskDock 模块商店',
        announcements: res.announcements ?? [],
        catalog: res.modules ?? [],
        catalogLoading: false,
        catalogError: null,
      });
    } catch (err) {
      set({
        catalogLoading: false,
        catalogError: toBridgeError(err, '无法连接模块商店服务端').message,
      });
    }
  },

  setStoreUrl: async (url) => {
    const cfg = await pluginBridge.setStoreUrl(url);
    set({ storeUrl: cfg.storeUrl });
    await get().refreshCatalog();
  },

  submitFeedback: async (payload) => {
    return pluginBridge.submitFeedback(payload);
  },

  installPlugin: async (pluginId) => {
    set((s) => ({ busyIds: { ...s.busyIds, [pluginId]: true } }));
    try {
      const record = await pluginBridge.installPlugin(pluginId);
      const installed = await pluginBridge.listInstalled();
      set({ installed });
      return record;
    } finally {
      set((s) => {
        const next = { ...s.busyIds };
        delete next[pluginId];
        return { busyIds: next };
      });
    }
  },

  setPluginEnabled: async (pluginId, enabled) => {
    set((s) => ({ busyIds: { ...s.busyIds, [pluginId]: true } }));
    try {
      const installed = await pluginBridge.setPluginEnabled(pluginId, enabled);
      set({ installed });
    } finally {
      set((s) => {
        const next = { ...s.busyIds };
        delete next[pluginId];
        return { busyIds: next };
      });
    }
  },

  uninstallPlugin: async (pluginId, clearData = true) => {
    set((s) => ({ busyIds: { ...s.busyIds, [pluginId]: true } }));
    try {
      const installed = await pluginBridge.uninstallPlugin(pluginId, clearData);
      set({ installed });
    } finally {
      set((s) => {
        const next = { ...s.busyIds };
        delete next[pluginId];
        return { busyIds: next };
      });
    }
  },
}));
