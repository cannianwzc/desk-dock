import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  Columns2,
  LayoutDashboard,
  Pin,
  PinOff,
  RotateCcw,
  SlidersHorizontal,
  Square,
} from 'lucide-react';
import { memo, useEffect, useMemo, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';

import type { DockModuleProps } from '@/types/module';
import { getWidgetById } from '@/widgets/registry';
import { useHomeStore } from './store/useHomeStore';

export const HomeModule = memo(function HomeModule({ host }: DockModuleProps) {
  const { slots, desktopStates, editMode, readOnlyError, lastFeedback, hydrated } = useHomeStore(
    useShallow((s) => ({
      slots: s.slots,
      desktopStates: s.desktopStates,
      editMode: s.editMode,
      readOnlyError: s.readOnlyError,
      lastFeedback: s.lastFeedback,
      hydrated: s.hydrated,
    })),
  );

  const {
    init,
    subscribeDesktopWidgets,
    setEditMode,
    toggleWidgetEnabled,
    toggleWidgetSize,
    moveWidget,
    resetLayout,
    togglePinToDesktop,
  } = useHomeStore(
    useShallow((s) => ({
      init: s.init,
      subscribeDesktopWidgets: s.subscribeDesktopWidgets,
      setEditMode: s.setEditMode,
      toggleWidgetEnabled: s.toggleWidgetEnabled,
      toggleWidgetSize: s.toggleWidgetSize,
      moveWidget: s.moveWidget,
      resetLayout: s.resetLayout,
      togglePinToDesktop: s.togglePinToDesktop,
    })),
  );

  const lastFeedbackIdRef = useRef<number>(0);
  const { isHorizontal, isVisible, notify, openModule } = host;

  useEffect(() => {
    if (!hydrated) {
      void init();
    }
  }, [hydrated, init]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void subscribeDesktopWidgets().then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [subscribeDesktopWidgets]);

  useEffect(() => {
    if (!lastFeedback || lastFeedback.id === lastFeedbackIdRef.current) {
      return;
    }
    lastFeedbackIdRef.current = lastFeedback.id;
    notify(lastFeedback.message, lastFeedback.tone);
  }, [lastFeedback, notify]);

  const pinnedWidgetIds = useMemo(() => {
    const set = new Set<string>();
    for (const st of desktopStates) {
      if (st.open) {
        set.add(st.widgetId);
      }
    }
    return set;
  }, [desktopStates]);

  const enabledSlots = useMemo(() => slots.filter((slot) => slot.enabled), [slots]);

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2.5">
      {readOnlyError ? (
        <div
          className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs"
          style={{
            background: 'var(--danger-soft)',
            borderColor: 'var(--danger)',
            color: 'var(--danger)',
          }}
        >
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{readOnlyError}（只读保护）</span>
          </span>
          <button
            type="button"
            onClick={() => void init(true)}
            className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium"
            style={{ background: 'var(--surface-card)', color: 'var(--text-primary)' }}
          >
            <RotateCcw className="h-3 w-3" />
            重试
          </button>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <LayoutDashboard className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
          <span className="truncate text-[12.5px] font-semibold">我的工作台</span>
          {pinnedWidgetIds.size > 0 ? (
            <span
              className="shrink-0 rounded-full px-1.5 py-px text-[10px] font-medium"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              桌面 {pinnedWidgetIds.size}
            </span>
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => setEditMode(!editMode)}
          className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
          style={
            editMode
              ? { background: 'var(--accent)', color: '#ffffff' }
              : { background: 'var(--surface-subtle)', color: 'var(--text-primary)' }
          }
        >
          {editMode ? (
            <>
              <Check className="h-3 w-3" />
              完成
            </>
          ) : (
            <>
              <SlidersHorizontal className="h-3 w-3" />
              自定义
            </>
          )}
        </button>
      </div>

      {editMode ? (
        <div className="desk-scroll min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
          <p className="px-0.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            开关首页展示的微组件、切换半宽/整行卡片尺寸，或一键钉到桌面常驻显示。
          </p>
          {slots.map((slot, index) => {
            const def = getWidgetById(slot.id);
            if (!def) return null;
            const Icon = def.icon;
            const pinnedDesktop = pinnedWidgetIds.has(slot.id);

            return (
              <div
                key={slot.id}
                className="fluent-card flex items-center justify-between gap-2 rounded-xl px-2.5 py-2"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white"
                    style={{
                      background: def.accentGradient,
                      opacity: slot.enabled ? 1 : 0.45,
                    }}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold">{def.name}</p>
                    <p className="truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      {def.description}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label={slot.size === 'full' ? '切换为半宽卡片' : '切换为整行卡片'}
                    title={
                      slot.size === 'full' ? '当前整行，点此切为半宽' : '当前半宽，点此切为整行'
                    }
                    onClick={() => void toggleWidgetSize(slot.id)}
                    className="fluent-icon-btn inline-flex cursor-pointer items-center gap-0.5 rounded-md px-1.5 py-1 text-[10px]"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    {slot.size === 'full' ? (
                      <Square className="h-3 w-3" />
                    ) : (
                      <Columns2 className="h-3 w-3" />
                    )}
                    <span>{slot.size === 'full' ? '整行' : '半宽'}</span>
                  </button>

                  <button
                    type="button"
                    aria-label={pinnedDesktop ? '从桌面收回' : '固定到桌面'}
                    title={pinnedDesktop ? '已固定到桌面（点击收回）' : '固定为桌面独立小组件'}
                    onClick={() => void togglePinToDesktop(slot.id)}
                    className="fluent-icon-btn cursor-pointer rounded-md p-1"
                    style={
                      pinnedDesktop
                        ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                        : { background: 'var(--surface-subtle)' }
                    }
                  >
                    {pinnedDesktop ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
                  </button>

                  <button
                    type="button"
                    aria-label="上移"
                    disabled={index === 0}
                    onClick={() => void moveWidget(slot.id, -1)}
                    className="fluent-icon-btn cursor-pointer rounded-md p-1 disabled:cursor-default disabled:opacity-30"
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>

                  <button
                    type="button"
                    aria-label="下移"
                    disabled={index === slots.length - 1}
                    onClick={() => void moveWidget(slot.id, 1)}
                    className="fluent-icon-btn cursor-pointer rounded-md p-1 disabled:cursor-default disabled:opacity-30"
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={slot.enabled}
                    aria-label={slot.enabled ? `隐藏 ${def.name}` : `显示 ${def.name}`}
                    onClick={() => void toggleWidgetEnabled(slot.id)}
                    className="fluent-switch relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5"
                    style={{
                      background: slot.enabled ? 'var(--accent)' : 'var(--surface-subtle-hover)',
                    }}
                  >
                    <span className="fluent-switch-thumb" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="desk-scroll min-h-0 flex-1 overflow-y-auto pr-0.5">
          {enabledSlots.length === 0 ? (
            <div
              className="flex h-48 flex-col items-center justify-center rounded-2xl border border-dashed px-6 text-center"
              style={{
                borderColor: 'var(--border-card)',
                background: 'var(--surface-subtle)',
              }}
            >
              <p className="text-[13px] font-semibold">首页组件已全部隐藏</p>
              <button
                type="button"
                onClick={() => setEditMode(true)}
                className="fluent-pill mt-2 cursor-pointer rounded-lg px-3 py-1 text-xs font-medium text-white"
                style={{ background: 'var(--accent)' }}
              >
                去挑选首页组件
              </button>
            </div>
          ) : (
            <div className={`grid gap-2 pb-1 ${isHorizontal ? 'grid-cols-4' : 'grid-cols-2'}`}>
              {enabledSlots.map((slot) => {
                const def = getWidgetById(slot.id);
                if (!def) return null;
                const Icon = def.icon;
                const WidgetComp = def.component;
                const pinnedDesktop = pinnedWidgetIds.has(slot.id);
                const spanClass = slot.size === 'full' ? 'col-span-2' : 'col-span-1';

                return (
                  <article
                    key={slot.id}
                    className={`fluent-card group flex min-w-0 flex-col gap-2 rounded-xl p-2.5 ${spanClass}`}
                  >
                    <header className="flex items-center justify-between gap-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-white"
                          style={{ background: def.accentGradient }}
                        >
                          <Icon className="h-3 w-3" />
                        </span>
                        <span className="truncate text-[11.5px] font-semibold">{def.name}</span>
                      </div>

                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          aria-label={
                            pinnedDesktop ? `从桌面收回 ${def.name}` : `固定 ${def.name} 到桌面`
                          }
                          title={pinnedDesktop ? '已固定到桌面（点击收回）' : '固定到桌面'}
                          onClick={() => void togglePinToDesktop(slot.id)}
                          className={`fluent-icon-btn cursor-pointer rounded-md p-1 ${
                            pinnedDesktop ? '' : 'fluent-fade-actions'
                          }`}
                          style={
                            pinnedDesktop
                              ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                              : undefined
                          }
                        >
                          {pinnedDesktop ? (
                            <PinOff className="h-3 w-3" />
                          ) : (
                            <Pin className="h-3 w-3" />
                          )}
                        </button>

                        {def.targetModuleId ? (
                          <button
                            type="button"
                            aria-label={`进入 ${def.name} 完整积木`}
                            title="进入完整积木"
                            onClick={() => openModule(def.targetModuleId as string)}
                            className="fluent-fade-actions fluent-icon-btn cursor-pointer rounded-md p-1"
                          >
                            <ArrowUpRight className="h-3 w-3" />
                          </button>
                        ) : null}
                      </div>
                    </header>

                    <div className="flex min-h-0 flex-1 flex-col">
                      <WidgetComp
                        mode="dashboard"
                        isVisible={isVisible}
                        size={slot.size}
                        onOpenModule={openModule}
                        notify={notify}
                      />
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      <footer
        className="flex items-center justify-between pt-2 text-[11px]"
        style={{
          borderTop: '1px solid var(--border-divider)',
          color: 'var(--text-muted)',
        }}
      >
        <span>卡片右上角 📌 可一键固定到桌面</span>
        {editMode ? (
          <button
            type="button"
            onClick={() => void resetLayout()}
            className="fluent-icon-btn inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px]"
          >
            <RotateCcw className="h-3 w-3" />
            恢复默认
          </button>
        ) : null}
      </footer>
    </section>
  );
});
