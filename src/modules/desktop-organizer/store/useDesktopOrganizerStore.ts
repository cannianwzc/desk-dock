import { create } from 'zustand';

import { desktopOrganizerBridge } from '@/bridge/desktopOrganizerBridge';
import { fsBridge } from '@/bridge/fsBridge';
import { toBridgeError } from '@/bridge/runtime';
import { storageBridge } from '@/bridge/storageBridge';
import { widgetBridge } from '@/bridge/widgetBridge';
import type {
  DesktopEntry,
  DesktopOrganizerConfig,
  VirtualBoxConfig,
  VirtualBoxIconKey,
} from '@/types/desktopOrganizer';
import type { ToastTone } from '@/types/module';
import {
  type DesktopWidgetState,
  isDesktopBoxWidgetId,
  toDesktopBoxWidgetId,
} from '@/types/widget';
import {
  createCustomBoxId,
  createDefaultOrganizerConfig,
  CUSTOM_BOX_ACCENTS,
  DESKTOP_ORGANIZER_MODULE_ID,
  groupDesktopEntriesByBox,
  normalizeDesktopPathKey,
  sanitizeOrganizerConfig,
} from '@/utils/desktopOrganizer';

interface FeedbackMessage {
  id: number;
  message: string;
  tone: ToastTone;
}

interface DesktopOrganizerState {
  config: DesktopOrganizerConfig;
  entries: DesktopEntry[];
  userDesktopDir: string | null;
  publicDesktopDir: string | null;
  iconsVisible: boolean;
  widgetStates: DesktopWidgetState[];
  iconMap: Record<string, string>;
  loading: boolean;
  busyAction: boolean;
  hydrated: boolean;
  lastFeedback: FeedbackMessage | null;

  init: () => Promise<void>;
  refreshScan: (silent?: boolean) => Promise<void>;
  toggleIconsVisible: () => Promise<void>;
  setRestoreIconsOnExit: (enabled: boolean) => Promise<void>;
  setIncludePublicDesktop: (include: boolean) => Promise<void>;
  openAllBoxesGrid: (resetLayout?: boolean) => Promise<void>;
  closeAllBoxes: () => Promise<void>;
  toggleBoxOnDesktop: (boxId: string) => Promise<void>;
  toggleBoxEnabled: (boxId: string) => Promise<void>;
  addCustomBox: (input: {
    name: string;
    iconKey: VirtualBoxIconKey;
    accentGradient: string;
    keywords: string[];
    extensions: string[];
  }) => Promise<void>;
  updateBox: (
    boxId: string,
    patch: Partial<
      Pick<VirtualBoxConfig, 'name' | 'iconKey' | 'accentGradient' | 'keywords' | 'extensions'>
    >,
  ) => Promise<void>;
  deleteCustomBox: (boxId: string) => Promise<void>;
  reassignEntry: (path: string, targetBoxId: string) => Promise<void>;
  hideEntry: (path: string) => Promise<void>;
  restoreAllHidden: () => Promise<void>;
  resetAllOverrides: () => Promise<void>;
  openEntry: (entry: DesktopEntry) => Promise<void>;
  revealEntry: (entry: DesktopEntry) => Promise<void>;
}

let feedbackSeq = 0;
let listenersBound = false;

export const useDesktopOrganizerStore = create<DesktopOrganizerState>((set, get) => {
  const pushFeedback = (message: string, tone: ToastTone = 'info') => {
    feedbackSeq += 1;
    set({ lastFeedback: { id: feedbackSeq, message, tone } });
  };

  const persistConfig = async (next: DesktopOrganizerConfig) => {
    set({ config: next });
    try {
      await storageBridge.saveModule(DESKTOP_ORGANIZER_MODULE_ID, next);
    } catch (err) {
      pushFeedback(toBridgeError(err, '保存桌面整理配置失败').message, 'error');
    }
  };

  const hydrateIcons = async (entries: readonly DesktopEntry[]) => {
    const existing = get().iconMap;
    const missing = entries.map((e) => e.path).filter((p) => !Object.hasOwn(existing, p));
    if (missing.length === 0) return;
    const fetched = await fsBridge.getIcons(missing).catch(() => ({}));
    if (Object.keys(fetched).length > 0) {
      set((state) => ({ iconMap: { ...state.iconMap, ...fetched } }));
    }
  };

  const loadConfigFromDisk = async (): Promise<DesktopOrganizerConfig> => {
    const loaded = await storageBridge.loadModule<DesktopOrganizerConfig>(
      DESKTOP_ORGANIZER_MODULE_ID,
      createDefaultOrganizerConfig(),
      sanitizeOrganizerConfig,
    );
    const next =
      loaded.status === 'loaded' || loaded.status === 'empty'
        ? sanitizeOrganizerConfig(loaded.data)
        : createDefaultOrganizerConfig();
    set({ config: next });
    return next;
  };

  return {
    config: createDefaultOrganizerConfig(),
    entries: [],
    userDesktopDir: null,
    publicDesktopDir: null,
    iconsVisible: true,
    widgetStates: [],
    iconMap: {},
    loading: false,
    busyAction: false,
    hydrated: false,
    lastFeedback: null,

    async init() {
      set({ loading: true });
      try {
        const cfg = await loadConfigFromDisk();
        const [snapshot, widgets] = await Promise.all([
          desktopOrganizerBridge.scanDesktop(cfg.includePublicDesktop),
          widgetBridge.listStates().catch(() => []),
        ]);
        void desktopOrganizerBridge.setRestoreIconsOnExit(cfg.restoreIconsOnExit);
        set({
          entries: snapshot.entries,
          userDesktopDir: snapshot.userDesktopDir,
          publicDesktopDir: snapshot.publicDesktopDir,
          iconsVisible: snapshot.iconsVisible,
          widgetStates: widgets,
          hydrated: true,
          loading: false,
        });
        void hydrateIcons(snapshot.entries);
      } catch (err) {
        set({ hydrated: true, loading: false });
        pushFeedback(toBridgeError(err, '扫描桌面失败').message, 'error');
      }

      if (!listenersBound) {
        listenersBound = true;
        void desktopOrganizerBridge.onDesktopChanged(() => {
          void get().refreshScan(true);
        });
        void desktopOrganizerBridge.onDesktopIconsChanged((visible) => {
          set({ iconsVisible: visible });
        });
        void widgetBridge.onWidgetsChanged((states) => {
          set({ widgetStates: states });
        });
        void storageBridge.onModuleUpdated(DESKTOP_ORGANIZER_MODULE_ID, () => {
          void loadConfigFromDisk().then((cfg) => {
            void desktopOrganizerBridge.setRestoreIconsOnExit(cfg.restoreIconsOnExit);
          });
        });
      }
    },

    async refreshScan(silent = false) {
      if (!silent) {
        set({ loading: true });
      }
      try {
        const cfg = get().config;
        const [snapshot, widgets] = await Promise.all([
          desktopOrganizerBridge.scanDesktop(cfg.includePublicDesktop),
          widgetBridge.listStates().catch(() => get().widgetStates),
        ]);
        set({
          entries: snapshot.entries,
          userDesktopDir: snapshot.userDesktopDir,
          publicDesktopDir: snapshot.publicDesktopDir,
          iconsVisible: snapshot.iconsVisible,
          widgetStates: widgets,
          loading: false,
        });
        void hydrateIcons(snapshot.entries);
        if (!silent) {
          pushFeedback(`已刷新桌面，共扫描到 ${snapshot.entries.length} 项`, 'info');
        }
      } catch (err) {
        set({ loading: false });
        if (!silent) {
          pushFeedback(toBridgeError(err, '刷新桌面扫描失败').message, 'error');
        }
      }
    },

    async toggleIconsVisible() {
      const { iconsVisible, config } = get();
      const targetVisible = !iconsVisible;
      set({ busyAction: true });
      try {
        const actual = await desktopOrganizerBridge.setDesktopIconsVisible(
          targetVisible,
          config.restoreIconsOnExit,
        );
        set({ iconsVisible: actual, busyAction: false });
        pushFeedback(
          actual
            ? '已恢复显示 Windows 原生桌面图标'
            : '已隐藏原生桌面图标（可在托盘或此处随时恢复）',
          'success',
        );
      } catch (err) {
        set({ busyAction: false });
        pushFeedback(toBridgeError(err, '切换原生桌面图标失败').message, 'error');
      }
    },

    async setRestoreIconsOnExit(enabled) {
      const next: DesktopOrganizerConfig = { ...get().config, restoreIconsOnExit: enabled };
      await persistConfig(next);
      await desktopOrganizerBridge.setRestoreIconsOnExit(enabled).catch(() => undefined);
    },

    async setIncludePublicDesktop(include) {
      const next: DesktopOrganizerConfig = { ...get().config, includePublicDesktop: include };
      await persistConfig(next);
      await get().refreshScan(true);
    },

    async openAllBoxesGrid(resetLayout = false) {
      const { config, entries } = get();
      const { grouped } = groupDesktopEntriesByBox(entries, config);
      const nonEmptyBoxIds = config.boxes
        .filter((b) => b.enabled && (grouped[b.id]?.length ?? 0) > 0)
        .map((b) => b.id);
      const targetIds =
        nonEmptyBoxIds.length > 0
          ? nonEmptyBoxIds
          : config.boxes
              .filter((b) => b.enabled)
              .slice(0, 4)
              .map((b) => b.id);

      if (targetIds.length === 0) {
        pushFeedback('请先启用至少一个虚拟盒子', 'warning');
        return;
      }

      set({ busyAction: true });
      try {
        await desktopOrganizerBridge.openBoxesGrid(targetIds, 'desktop', resetLayout);
        const latest = await widgetBridge.listStates().catch(() => get().widgetStates);
        set({ widgetStates: latest, busyAction: false });
        pushFeedback(
          resetLayout
            ? `已按网格重排 ${targetIds.length} 个桌面虚拟盒子`
            : `已在桌面展开 ${targetIds.length} 个虚拟盒子（支持双击标题栏卷起）`,
          'success',
        );
      } catch (err) {
        set({ busyAction: false });
        pushFeedback(toBridgeError(err, '展开桌面虚拟盒子失败').message, 'error');
      }
    },

    async closeAllBoxes() {
      set({ busyAction: true });
      try {
        await desktopOrganizerBridge.closeAllBoxes();
        const latest = await widgetBridge.listStates().catch(() => get().widgetStates);
        set({ widgetStates: latest, busyAction: false });
        pushFeedback('已收回全部桌面虚拟盒子', 'info');
      } catch (err) {
        set({ busyAction: false });
        pushFeedback(toBridgeError(err, '收回桌面盒子失败').message, 'error');
      }
    },

    async toggleBoxOnDesktop(boxId) {
      const widgetId = toDesktopBoxWidgetId(boxId);
      const current = get().widgetStates.find((w) => w.widgetId === widgetId);
      const boxName = get().config.boxes.find((b) => b.id === boxId)?.name ?? boxId;
      try {
        if (current?.open) {
          await widgetBridge.closeWidget(widgetId);
          pushFeedback(`已收回「${boxName}」盒子`, 'info');
        } else {
          await widgetBridge.openWidget(widgetId, current?.layer ?? 'desktop');
          pushFeedback(`已将「${boxName}」固定到桌面`, 'success');
        }
        const latest = await widgetBridge.listStates().catch(() => get().widgetStates);
        set({ widgetStates: latest });
      } catch (err) {
        pushFeedback(toBridgeError(err, `切换「${boxName}」失败`).message, 'error');
      }
    },

    async toggleBoxEnabled(boxId) {
      const prev = get().config;
      const target = prev.boxes.find((b) => b.id === boxId);
      if (!target) return;
      const nextEnabled = !target.enabled;
      const next: DesktopOrganizerConfig = {
        ...prev,
        boxes: prev.boxes.map((b) => (b.id === boxId ? { ...b, enabled: nextEnabled } : b)),
      };
      await persistConfig(next);
      if (!nextEnabled) {
        const widgetId = toDesktopBoxWidgetId(boxId);
        const openState = get().widgetStates.find((w) => w.widgetId === widgetId && w.open);
        if (openState) {
          await widgetBridge.closeWidget(widgetId).catch(() => undefined);
        }
      }
    },

    async addCustomBox({ name, iconKey, accentGradient, keywords, extensions }) {
      const trimmed = name.trim().slice(0, 20);
      if (!trimmed) {
        pushFeedback('请输入虚拟盒子名称', 'warning');
        return;
      }
      const prev = get().config;
      const id = createCustomBoxId(prev.boxes.map((b) => b.id));
      const newBox: VirtualBoxConfig = {
        id,
        name: trimmed,
        iconKey,
        accentGradient: accentGradient || CUSTOM_BOX_ACCENTS[0] || 'var(--icon-dusk)',
        keywords,
        extensions,
        viewMode: 'grid',
        enabled: true,
        isBuiltin: false,
      };
      const next: DesktopOrganizerConfig = {
        ...prev,
        boxes: [newBox, ...prev.boxes],
      };
      await persistConfig(next);
      pushFeedback(`已新建虚拟盒子「${trimmed}」`, 'success');
    },

    async updateBox(boxId, patch) {
      const prev = get().config;
      const next: DesktopOrganizerConfig = {
        ...prev,
        boxes: prev.boxes.map((b) =>
          b.id === boxId
            ? {
                ...b,
                ...patch,
                name: patch.name !== undefined ? patch.name.trim().slice(0, 20) || b.name : b.name,
              }
            : b,
        ),
      };
      await persistConfig(next);
      pushFeedback('已更新虚拟盒子规则', 'success');
    },

    async deleteCustomBox(boxId) {
      const prev = get().config;
      const target = prev.boxes.find((b) => b.id === boxId);
      if (!target || target.isBuiltin) return;

      const cleanedOverrides: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev.itemOverrides)) {
        if (v !== boxId) {
          cleanedOverrides[k] = v;
        }
      }
      const next: DesktopOrganizerConfig = {
        ...prev,
        boxes: prev.boxes.filter((b) => b.id !== boxId),
        itemOverrides: cleanedOverrides,
      };
      await desktopOrganizerBridge.removeDesktopBox(boxId).catch(() => undefined);
      await persistConfig(next);
      pushFeedback(`已删除自定义盒子「${target.name}」（原文件不受影响）`, 'info');
    },

    async reassignEntry(path, targetBoxId) {
      const prev = get().config;
      const key = normalizeDesktopPathKey(path);
      const targetName = prev.boxes.find((b) => b.id === targetBoxId)?.name ?? targetBoxId;
      const next: DesktopOrganizerConfig = {
        ...prev,
        itemOverrides: {
          ...prev.itemOverrides,
          [key]: targetBoxId,
        },
      };
      await persistConfig(next);
      pushFeedback(`已无损调整到「${targetName}」`, 'success');
    },

    async hideEntry(path) {
      const prev = get().config;
      const key = normalizeDesktopPathKey(path);
      if (prev.hiddenPaths.includes(key)) return;
      const next: DesktopOrganizerConfig = {
        ...prev,
        hiddenPaths: [...prev.hiddenPaths, key],
      };
      await persistConfig(next);
      pushFeedback('已仅从盒子视图隐藏（原文件保留在桌面）', 'info');
    },

    async restoreAllHidden() {
      const prev = get().config;
      if (prev.hiddenPaths.length === 0) return;
      await persistConfig({ ...prev, hiddenPaths: [] });
      pushFeedback('已恢复所有视图隐藏的桌面项目', 'success');
    },

    async resetAllOverrides() {
      const prev = get().config;
      if (Object.keys(prev.itemOverrides).length === 0) return;
      await persistConfig({ ...prev, itemOverrides: {} });
      pushFeedback('已恢复所有项目的自动分类归属', 'info');
    },

    async openEntry(entry) {
      try {
        await fsBridge.openPath(entry.path);
      } catch (err) {
        pushFeedback(toBridgeError(err, `无法打开「${entry.displayName}」`).message, 'error');
      }
    },

    async revealEntry(entry) {
      try {
        await fsBridge.revealInExplorer(entry.path);
      } catch (err) {
        pushFeedback(toBridgeError(err, `无法定位「${entry.displayName}」`).message, 'error');
      }
    },
  };
});

export function countOpenDesktopBoxes(states: readonly DesktopWidgetState[]): number {
  return states.filter((s) => s.open && isDesktopBoxWidgetId(s.widgetId)).length;
}
