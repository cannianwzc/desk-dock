import { useCallback, useEffect, useMemo, useState } from 'react';

import { storageBridge } from '@/bridge/storageBridge';
import type { SettingPrimitiveValue, SettingValuesMap } from '@/types/settings';
import { resolveDefaultSettings } from '@/types/settings';
import type { WidgetId } from '@/types/widget';
import { getWidgetById } from './registry';

const WIDGET_SETTINGS_STORAGE_ID = 'widget-settings';

interface PersistedWidgetSettings {
  version: 1;
  byWidget: Partial<Record<WidgetId, SettingValuesMap>>;
}

const EMPTY_DATA: PersistedWidgetSettings = { version: 1, byWidget: {} };

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function sanitizeSettingsFile(raw: unknown): PersistedWidgetSettings | null {
  if (!isRecord(raw) || !isRecord(raw.byWidget)) {
    return null;
  }
  const byWidget: Partial<Record<WidgetId, SettingValuesMap>> = {};
  for (const [wid, map] of Object.entries(raw.byWidget)) {
    if (!isRecord(map)) continue;
    const clean: SettingValuesMap = {};
    for (const [k, v] of Object.entries(map)) {
      if (typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string') {
        clean[k] = v;
      }
    }
    byWidget[wid as WidgetId] = clean;
  }
  return { version: 1, byWidget };
}

let cachedFile: PersistedWidgetSettings = EMPTY_DATA;
let loadedOnce = false;
let loadPromise: Promise<PersistedWidgetSettings> | null = null;
const listeners = new Set<() => void>();
let bridgeSubscribed = false;

function notifyAll() {
  for (const fn of listeners) {
    fn();
  }
}

async function ensureLoaded(force = false): Promise<PersistedWidgetSettings> {
  if (!bridgeSubscribed) {
    bridgeSubscribed = true;
    void storageBridge.onModuleUpdated(WIDGET_SETTINGS_STORAGE_ID, () => {
      void ensureLoaded(true);
    });
  }
  if (!force && loadedOnce) {
    return cachedFile;
  }
  if (loadPromise) {
    return loadPromise;
  }
  loadPromise = (async () => {
    try {
      const res = await storageBridge.loadModule<PersistedWidgetSettings>(
        WIDGET_SETTINGS_STORAGE_ID,
        EMPTY_DATA,
        sanitizeSettingsFile,
      );
      if (res.status === 'loaded' || res.status === 'empty') {
        cachedFile = res.data;
        loadedOnce = true;
        notifyAll();
      }
      return cachedFile;
    } finally {
      loadPromise = null;
    }
  })();
  return loadPromise;
}

export async function updateWidgetSetting(
  widgetId: WidgetId,
  key: string,
  value: SettingPrimitiveValue,
): Promise<void> {
  await ensureLoaded();
  const nextByWidget: Partial<Record<WidgetId, SettingValuesMap>> = {
    ...cachedFile.byWidget,
    [widgetId]: {
      ...(cachedFile.byWidget[widgetId] ?? {}),
      [key]: value,
    },
  };
  cachedFile = { version: 1, byWidget: nextByWidget };
  notifyAll();
  await storageBridge.saveModule<PersistedWidgetSettings>(WIDGET_SETTINGS_STORAGE_ID, cachedFile);
}

export async function resetWidgetSettings(widgetId: WidgetId): Promise<void> {
  await ensureLoaded();
  const nextByWidget: Partial<Record<WidgetId, SettingValuesMap>> = { ...cachedFile.byWidget };
  delete nextByWidget[widgetId];
  cachedFile = { version: 1, byWidget: nextByWidget };
  notifyAll();
  await storageBridge.saveModule<PersistedWidgetSettings>(WIDGET_SETTINGS_STORAGE_ID, cachedFile);
}

function readMerged(widgetId: WidgetId): SettingValuesMap {
  const def = getWidgetById(widgetId);
  const defaults = resolveDefaultSettings(def?.settingsSchema);
  return {
    ...defaults,
    ...(cachedFile.byWidget[widgetId] ?? {}),
  };
}

/**
 * 读取并实时订阅单个应用/微组件的专属配置（跨主窗口与桌面微组件窗口自动同步）。
 * 若传入 `instanceConfig`，则以该首页实例的独立配置覆盖全局默认值。
 */
export function useWidgetSettings(widgetId: WidgetId, instanceConfig?: SettingValuesMap) {
  const [baseValues, setBaseValues] = useState<SettingValuesMap>(() => readMerged(widgetId));

  useEffect(() => {
    const sync = () => setBaseValues(readMerged(widgetId));
    listeners.add(sync);
    sync();
    void ensureLoaded().then(sync);
    return () => {
      listeners.delete(sync);
    };
  }, [widgetId]);

  const values = useMemo<SettingValuesMap>(
    () => (instanceConfig ? { ...baseValues, ...instanceConfig } : baseValues),
    [baseValues, instanceConfig],
  );

  const setSetting = useCallback(
    (key: string, value: SettingPrimitiveValue) => {
      void updateWidgetSetting(widgetId, key, value);
    },
    [widgetId],
  );

  const reset = useCallback(() => {
    void resetWidgetSettings(widgetId);
  }, [widgetId]);

  return { values, setSetting, reset };
}
