import {
  Eye,
  EyeOff,
  Grid2x2Check,
  LayoutGrid,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import type { DockModuleProps } from '@/types/module';
import { toDesktopBoxWidgetId } from '@/types/widget';
import { groupDesktopEntriesByBox } from '@/utils/desktopOrganizer';
import { BoxRuleEditor } from './components/BoxRuleEditor';
import { VirtualBoxCard } from './components/VirtualBoxCard';
import { countOpenDesktopBoxes, useDesktopOrganizerStore } from './store/useDesktopOrganizerStore';

export const DesktopOrganizerModule = memo(function DesktopOrganizerModule({
  host,
}: DockModuleProps) {
  const {
    config,
    entries,
    iconsVisible,
    widgetStates,
    iconMap,
    loading,
    busyAction,
    hydrated,
    lastFeedback,
  } = useDesktopOrganizerStore(
    useShallow((s) => ({
      config: s.config,
      entries: s.entries,
      iconsVisible: s.iconsVisible,
      widgetStates: s.widgetStates,
      iconMap: s.iconMap,
      loading: s.loading,
      busyAction: s.busyAction,
      hydrated: s.hydrated,
      lastFeedback: s.lastFeedback,
    })),
  );

  const {
    init,
    refreshScan,
    toggleIconsVisible,
    setRestoreIconsOnExit,
    setIncludePublicDesktop,
    openAllBoxesGrid,
    closeAllBoxes,
    toggleBoxOnDesktop,
    toggleBoxEnabled,
    addCustomBox,
    updateBox,
    deleteCustomBox,
    reassignEntry,
    hideEntry,
    restoreAllHidden,
    resetAllOverrides,
    openEntry,
    revealEntry,
  } = useDesktopOrganizerStore(
    useShallow((s) => ({
      init: s.init,
      refreshScan: s.refreshScan,
      toggleIconsVisible: s.toggleIconsVisible,
      setRestoreIconsOnExit: s.setRestoreIconsOnExit,
      setIncludePublicDesktop: s.setIncludePublicDesktop,
      openAllBoxesGrid: s.openAllBoxesGrid,
      closeAllBoxes: s.closeAllBoxes,
      toggleBoxOnDesktop: s.toggleBoxOnDesktop,
      toggleBoxEnabled: s.toggleBoxEnabled,
      addCustomBox: s.addCustomBox,
      updateBox: s.updateBox,
      deleteCustomBox: s.deleteCustomBox,
      reassignEntry: s.reassignEntry,
      hideEntry: s.hideEntry,
      restoreAllHidden: s.restoreAllHidden,
      resetAllOverrides: s.resetAllOverrides,
      openEntry: s.openEntry,
      revealEntry: s.revealEntry,
    })),
  );

  const [creatingBox, setCreatingBox] = useState(false);
  const [editingBoxId, setEditingBoxId] = useState<string | null>(null);
  const lastFeedbackIdRef = useRef(0);
  const { notify } = host;

  useEffect(() => {
    if (!hydrated) {
      void init();
    }
  }, [hydrated, init]);

  useEffect(() => {
    if (!lastFeedback || lastFeedback.id === lastFeedbackIdRef.current) {
      return;
    }
    lastFeedbackIdRef.current = lastFeedback.id;
    notify(lastFeedback.message, lastFeedback.tone);
  }, [lastFeedback, notify]);

  const { grouped, hiddenCount } = useMemo(
    () => groupDesktopEntriesByBox(entries, config),
    [entries, config],
  );

  const openBoxCount = useMemo(() => countOpenDesktopBoxes(widgetStates), [widgetStates]);
  const openBoxIdSet = useMemo(() => {
    const set = new Set<string>();
    for (const st of widgetStates) {
      if (st.open) {
        set.add(st.widgetId);
      }
    }
    return set;
  }, [widgetStates]);

  const enabledBoxes = useMemo(() => config.boxes.filter((b) => b.enabled), [config.boxes]);
  const overrideCount = Object.keys(config.itemOverrides).length;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2.5 p-2.5">
      {/* 顶部无损控制卡 */}
      <div className="fluent-card shrink-0 space-y-2.5 rounded-2xl p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="text-[13px] font-semibold">桌面虚拟整理</h2>
              <span
                className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[9.5px] font-medium"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                <ShieldCheck className="h-2.5 w-2.5" />
                无损不移原文件
              </span>
            </div>
            <p className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
              {loading
                ? '正在扫描 Windows 桌面…'
                : `共识别 ${entries.length} 项桌面内容 · ${openBoxCount} 个盒子在桌面显示`}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void refreshScan(false)}
            disabled={loading}
            title="重新扫描桌面文件"
            aria-label="重新扫描桌面文件"
            className="fluent-icon-btn shrink-0 cursor-pointer rounded-lg p-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* 两大主控按钮 */}
        <div className="grid grid-cols-2 gap-1.5">
          {openBoxCount === 0 ? (
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void openAllBoxesGrid(false)}
              className="fluent-pill inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-[11.5px] font-semibold text-white disabled:opacity-50"
              style={{ background: 'var(--accent)' }}
            >
              <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
              一键铺开桌面盒子
            </button>
          ) : (
            <div className="flex gap-1">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void closeAllBoxes()}
                className="fluent-pill inline-flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-1 rounded-xl px-2 py-2 text-[11px] font-semibold disabled:opacity-50"
                style={{ background: 'var(--surface-subtle)', color: 'var(--text-primary)' }}
              >
                <X className="h-3.5 w-3.5 shrink-0" />
                收回盒子 ({openBoxCount})
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void openAllBoxesGrid(true)}
                title="按整齐网格重新排列全部桌面盒子"
                aria-label="网格重排桌面盒子"
                className="fluent-pill inline-flex shrink-0 cursor-pointer items-center justify-center rounded-xl px-2 py-2 disabled:opacity-50"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                <Grid2x2Check className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={busyAction}
            onClick={() => void toggleIconsVisible()}
            className="fluent-pill inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-[11.5px] font-semibold disabled:opacity-50"
            style={
              iconsVisible
                ? {
                    background: 'var(--surface-subtle)',
                    borderColor: 'var(--border-card)',
                    color: 'var(--text-primary)',
                  }
                : {
                    background: 'var(--accent-soft)',
                    borderColor: 'var(--accent-ring)',
                    color: 'var(--accent)',
                  }
            }
          >
            {iconsVisible ? (
              <>
                <EyeOff className="h-3.5 w-3.5 shrink-0" />
                隐藏原生桌面图标
              </>
            ) : (
              <>
                <Eye className="h-3.5 w-3.5 shrink-0" />
                恢复原生桌面图标
              </>
            )}
          </button>
        </div>

        {/* 安心选项 */}
        <div className="space-y-1.5 border-t pt-2" style={{ borderColor: 'var(--border-divider)' }}>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="block text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
                退出或异常关闭时自动恢复原生桌面图标
              </span>
              <span className="block text-[9.5px]" style={{ color: 'var(--text-muted)' }}>
                含防强杀守护进程；也可桌面右键 → 查看 → 显示桌面图标手动恢复
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={config.restoreIconsOnExit}
              aria-label="退出时自动恢复原生桌面图标"
              onClick={() => void setRestoreIconsOnExit(!config.restoreIconsOnExit)}
              className="fluent-switch relative inline-flex h-4.5 w-8 shrink-0 cursor-pointer items-center rounded-full p-0.5"
              style={{
                background: config.restoreIconsOnExit
                  ? 'var(--accent)'
                  : 'var(--surface-subtle-hover)',
              }}
            >
              <span className="fluent-switch-thumb" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
              包含系统公共桌面快捷方式（如软件安装图标）
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={config.includePublicDesktop}
              aria-label="包含公共桌面快捷方式"
              onClick={() => void setIncludePublicDesktop(!config.includePublicDesktop)}
              className="fluent-switch relative inline-flex h-4.5 w-8 shrink-0 cursor-pointer items-center rounded-full p-0.5"
              style={{
                background: config.includePublicDesktop
                  ? 'var(--accent)'
                  : 'var(--surface-subtle-hover)',
              }}
            >
              <span className="fluent-switch-thumb" />
            </button>
          </div>
        </div>
      </div>

      {/* 虚拟盒子管理栏 */}
      <div className="flex shrink-0 items-center justify-between px-0.5">
        <span className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
          虚拟盒子分类（{enabledBoxes.length}/{config.boxes.length}）
        </span>
        <button
          type="button"
          onClick={() => {
            setEditingBoxId(null);
            setCreatingBox((v) => !v);
          }}
          className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-medium"
          style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
        >
          <Plus className="h-3 w-3" />
          新建虚拟盒子
        </button>
      </div>

      {/* 滚动列表 */}
      <div className="desk-scroll min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
        {creatingBox ? (
          <BoxRuleEditor
            mode="create"
            onCancel={() => setCreatingBox(false)}
            onSave={(payload) => {
              setCreatingBox(false);
              void addCustomBox(payload);
            }}
          />
        ) : null}

        {config.boxes.map((box) => {
          if (editingBoxId === box.id) {
            return (
              <BoxRuleEditor
                key={box.id}
                mode="edit"
                initial={box}
                onCancel={() => setEditingBoxId(null)}
                onSave={(payload) => {
                  setEditingBoxId(null);
                  void updateBox(box.id, payload);
                }}
              />
            );
          }

          return (
            <VirtualBoxCard
              key={box.id}
              box={box}
              entries={grouped[box.id] ?? []}
              allEnabledBoxes={enabledBoxes}
              iconMap={iconMap}
              isPinnedOnDesktop={openBoxIdSet.has(toDesktopBoxWidgetId(box.id))}
              onTogglePinDesktop={() => void toggleBoxOnDesktop(box.id)}
              onToggleEnabled={() => void toggleBoxEnabled(box.id)}
              onEdit={() => {
                setCreatingBox(false);
                setEditingBoxId(box.id);
              }}
              onDelete={box.isBuiltin ? undefined : () => void deleteCustomBox(box.id)}
              onOpenEntry={(entry) => void openEntry(entry)}
              onRevealEntry={(entry) => void revealEntry(entry)}
              onReassignEntry={(path, targetBoxId) => void reassignEntry(path, targetBoxId)}
              onHideEntry={(path) => void hideEntry(path)}
            />
          );
        })}

        {hiddenCount > 0 || overrideCount > 0 ? (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-[10.5px]"
            style={{ background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }}
          >
            <span>
              {hiddenCount > 0 ? `视图隐藏 ${hiddenCount} 项` : null}
              {hiddenCount > 0 && overrideCount > 0 ? ' · ' : null}
              {overrideCount > 0 ? `手动改归属 ${overrideCount} 项` : null}
            </span>
            <div className="flex items-center gap-2">
              {hiddenCount > 0 ? (
                <button
                  type="button"
                  onClick={() => void restoreAllHidden()}
                  className="inline-flex cursor-pointer items-center gap-0.5 font-medium hover:underline"
                  style={{ color: 'var(--accent)' }}
                >
                  <RotateCcw className="h-3 w-3" />
                  恢复隐藏项
                </button>
              ) : null}
              {overrideCount > 0 ? (
                <button
                  type="button"
                  onClick={() => void resetAllOverrides()}
                  className="inline-flex cursor-pointer items-center gap-0.5 font-medium hover:underline"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  恢复默认归类
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
});
