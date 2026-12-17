import { useEffect, useState } from 'react';

import { pluginBridge } from '@/bridge/pluginBridge';
import type { InstalledPluginRecord } from '@/types/plugin';

let cachedPlugins: InstalledPluginRecord[] = [];
let loadedOnce = false;
let loadPromise: Promise<InstalledPluginRecord[]> | null = null;
let bridgeSubscribed = false;
const listeners = new Set<() => void>();

function notifyAll() {
  for (const fn of listeners) {
    fn();
  }
}

async function ensureLoaded(force = false): Promise<InstalledPluginRecord[]> {
  if (!bridgeSubscribed) {
    bridgeSubscribed = true;
    void pluginBridge.onPluginsChanged((next) => {
      cachedPlugins = next;
      loadedOnce = true;
      notifyAll();
    });
  }
  if (!force && loadedOnce) {
    return cachedPlugins;
  }
  if (loadPromise) {
    return loadPromise;
  }
  loadPromise = (async () => {
    try {
      const list = await pluginBridge.listInstalled().catch(() => cachedPlugins);
      cachedPlugins = list;
      loadedOnce = true;
      notifyAll();
      return cachedPlugins;
    } finally {
      loadPromise = null;
    }
  })();
  return loadPromise;
}

/**
 * 跨窗口（主侧边栏 / 首页工作台 / 独立桌面小组件窗口）实时读取已安装商店模块清单。
 */
export function useInstalledPlugins(): {
  plugins: InstalledPluginRecord[];
  enabledPlugins: InstalledPluginRecord[];
  loaded: boolean;
} {
  const [plugins, setPlugins] = useState<InstalledPluginRecord[]>(cachedPlugins);
  const [loaded, setLoaded] = useState<boolean>(loadedOnce);

  useEffect(() => {
    const sync = () => {
      setPlugins(cachedPlugins);
      setLoaded(loadedOnce);
    };
    listeners.add(sync);
    sync();
    void ensureLoaded().then(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);

  const enabledPlugins = plugins.filter((item) => item.enabled);
  return { plugins, enabledPlugins, loaded };
}
