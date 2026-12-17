import { useCallback, useEffect, useMemo, useState } from 'react';

import { storageBridge } from '@/bridge/storageBridge';
import { normalizePluginSettingsSchema } from '@/types/plugin';
import type {
  SettingPrimitiveValue,
  SettingSectionSchema,
  SettingValuesMap,
} from '@/types/settings';
import { resolveDefaultSettings } from '@/types/settings';

const pluginListeners = new Map<string, Set<() => void>>();
const settingsCache = new Map<string, SettingValuesMap>();

function storageKey(pluginId: string): string {
  return `plugin-settings-${pluginId}`;
}

function sanitizeMap(raw: unknown): SettingValuesMap | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null;
  }
  const clean: SettingValuesMap = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string') {
      clean[k] = v;
    }
  }
  return clean;
}

function notifyPlugin(pluginId: string) {
  const set = pluginListeners.get(pluginId);
  if (!set) return;
  for (const fn of set) {
    fn();
  }
}

export function subscribePluginSettings(pluginId: string, listener: () => void): () => void {
  let set = pluginListeners.get(pluginId);
  if (!set) {
    set = new Set();
    pluginListeners.set(pluginId, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
  };
}

export async function loadPluginSettings(
  pluginId: string,
  rawSchema?: unknown,
): Promise<SettingValuesMap> {
  const schema = normalizePluginSettingsSchema(rawSchema);
  const defaults = resolveDefaultSettings(schema);
  const res = await storageBridge.loadModule<SettingValuesMap>(
    storageKey(pluginId),
    {},
    sanitizeMap,
  );
  const persisted = res.status === 'loaded' ? res.data : {};
  const merged = { ...defaults, ...persisted };
  settingsCache.set(pluginId, persisted);
  return merged;
}

export async function updatePluginSetting(
  pluginId: string,
  key: string,
  value: SettingPrimitiveValue,
): Promise<void> {
  const prev = settingsCache.get(pluginId) ?? {};
  const next = { ...prev, [key]: value };
  settingsCache.set(pluginId, next);
  notifyPlugin(pluginId);
  await storageBridge.saveModule<SettingValuesMap>(storageKey(pluginId), next);
}

export async function resetPluginSettings(pluginId: string): Promise<void> {
  settingsCache.set(pluginId, {});
  notifyPlugin(pluginId);
  await storageBridge.saveModule<SettingValuesMap>(storageKey(pluginId), {});
}

export function usePluginSettings(pluginId: string, rawSchema?: unknown) {
  const schema: SettingSectionSchema[] = useMemo(
    () => normalizePluginSettingsSchema(rawSchema),
    [rawSchema],
  );
  const defaults = useMemo(() => resolveDefaultSettings(schema), [schema]);

  const [values, setValues] = useState<SettingValuesMap>(() => ({
    ...defaults,
    ...(settingsCache.get(pluginId) ?? {}),
  }));

  useEffect(() => {
    let active = true;
    const syncFromCache = () => {
      if (!active) return;
      setValues({
        ...defaults,
        ...(settingsCache.get(pluginId) ?? {}),
      });
    };

    const unsub = subscribePluginSettings(pluginId, syncFromCache);
    void loadPluginSettings(pluginId, schema).then((merged) => {
      if (active) setValues(merged);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [defaults, pluginId, schema]);

  const setSetting = useCallback(
    (key: string, value: SettingPrimitiveValue) => {
      void updatePluginSetting(pluginId, key, value);
    },
    [pluginId],
  );

  const reset = useCallback(() => {
    void resetPluginSettings(pluginId);
  }, [pluginId]);

  return { schema, values, setSetting, reset };
}
