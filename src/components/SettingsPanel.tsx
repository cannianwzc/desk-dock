import {
  ArrowLeft,
  Check,
  ImagePlus,
  MessageSquarePlus,
  Moon,
  Settings,
  Sun,
  Trash2,
} from 'lucide-react';
import { type ChangeEvent, type RefObject, useCallback, useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { useDockStore } from '@/store/useDockStore';
import type { Palette } from '@/theme/palettes';
import type { DockEdge, DockTheme } from '@/types/dock';
import type { ToastTone } from '@/types/module';
import { DesktopWidgetsSection } from '@/widgets/DesktopWidgetsSection';

interface SettingsPanelProps {
  palettes: Palette[];
  activePalette: Palette;
  onSelectPalette: (id: string) => void;
  theme: DockTheme;
  pinned: boolean;
  edge: DockEdge;
  onToggleTheme: () => void;
  onTogglePin: () => void;
  onUploadBackground: (theme: DockTheme, file: File) => Promise<void>;
  onClearBackground: (theme: DockTheme) => Promise<void>;
  onChangeBgOpacity: (opacity: number) => void;
  onAcquireDragLock: () => () => void;
  onOpenFeedback: () => void;
  onNotify: (message: string, tone?: ToastTone, durationMs?: number) => void;
  onClose: () => void;
}

function formatEdgeLabel(edge: DockEdge): string {
  switch (edge) {
    case 'left':
      return '屏幕左侧';
    case 'right':
      return '屏幕右侧';
    case 'top':
      return '屏幕顶部';
  }
}

function extractErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === 'string' && error.trim()) {
    return error.trim();
  }
  return fallback;
}

export function SettingsPanel({
  palettes,
  activePalette,
  onSelectPalette,
  theme,
  pinned,
  edge,
  onToggleTheme,
  onTogglePin,
  onUploadBackground,
  onClearBackground,
  onChangeBgOpacity,
  onAcquireDragLock,
  onOpenFeedback,
  onNotify,
  onClose,
}: SettingsPanelProps) {
  const {
    lightBgUrl,
    darkBgUrl,
    bgOpacity,
    autostart,
    ensureAllBackgroundsLoaded,
    refreshAutostart,
    toggleAutostart,
  } = useDockStore(
    useShallow((s) => ({
      lightBgUrl: s.lightBgUrl,
      darkBgUrl: s.darkBgUrl,
      bgOpacity: s.bgOpacity,
      autostart: s.autostart,
      ensureAllBackgroundsLoaded: s.ensureAllBackgroundsLoaded,
      refreshAutostart: s.refreshAutostart,
      toggleAutostart: s.toggleAutostart,
    })),
  );
  const isDark = theme === 'dark';
  const lightInputRef = useRef<HTMLInputElement | null>(null);
  const darkInputRef = useRef<HTMLInputElement | null>(null);
  const releaseDialogLockRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    void Promise.all([ensureAllBackgroundsLoaded(), refreshAutostart()]);
  }, [ensureAllBackgroundsLoaded, refreshAutostart]);

  const releaseFileDialogLock = useCallback(() => {
    releaseDialogLockRef.current?.();
    releaseDialogLockRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      releaseFileDialogLock();
    };
  }, [releaseFileDialogLock]);

  const openFilePicker = (inputRef: RefObject<HTMLInputElement | null>) => {
    const input = inputRef.current;
    if (!input) {
      return;
    }
    releaseFileDialogLock();
    releaseDialogLockRef.current = onAcquireDragLock();
    input.addEventListener('cancel', releaseFileDialogLock, { once: true });
    input.click();
  };

  const handleFileChange = async (targetTheme: DockTheme, e: ChangeEvent<HTMLInputElement>) => {
    releaseFileDialogLock();
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) {
      return;
    }
    try {
      await onUploadBackground(targetTheme, file);
      onNotify(
        targetTheme === 'light' ? '已更新日间模式背景图' : '已更新夜间模式背景图',
        'success',
      );
    } catch (error) {
      onNotify(
        extractErrorMessage(error, '背景图上传失败（请选用 12MB 以内 PNG/JPG/WEBP）'),
        'error',
        3000,
      );
    }
  };

  const handleClear = async (targetTheme: DockTheme) => {
    try {
      await onClearBackground(targetTheme);
      onNotify(targetTheme === 'light' ? '已清除日间模式背景图' : '已清除夜间模式背景图', 'info');
    } catch (error) {
      onNotify(extractErrorMessage(error, '清除背景图失败，请重试'), 'error', 2600);
    }
  };

  const renderBgSlot = (
    targetTheme: DockTheme,
    label: string,
    previewUrl: string | null,
    inputRef: RefObject<HTMLInputElement | null>,
  ) => {
    const isLightSlot = targetTheme === 'light';
    return (
      <div className="fluent-card flex flex-col gap-2 rounded-xl p-2.5">
        <div className="flex items-center justify-between gap-1">
          <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold">
            {isLightSlot ? (
              <Sun className="h-3.5 w-3.5 text-[var(--warning)]" />
            ) : (
              <Moon className="h-3.5 w-3.5 text-[var(--accent)]" />
            )}
            {label}
          </span>
          {previewUrl ? (
            <button
              type="button"
              aria-label={`清除${label}`}
              title={`清除${label}`}
              onClick={() => void handleClear(targetTheme)}
              className="fluent-icon-btn cursor-pointer rounded-md p-1"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => openFilePicker(inputRef)}
          title={`点击上传或更换${label}`}
          className="group relative flex h-20 w-full cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-dashed transition-colors"
          style={{
            borderColor: 'var(--border-card)',
            background: 'var(--surface-subtle)',
          }}
        >
          {previewUrl ? (
            <>
              <img
                src={previewUrl}
                alt={label}
                className="h-full w-full object-cover transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-105"
              />
              <span className="absolute inset-0 flex items-center justify-center bg-black/35 text-[11px] font-medium text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                点击更换
              </span>
            </>
          ) : (
            <span
              className="flex flex-col items-center gap-1 text-[11px]"
              style={{ color: 'var(--text-muted)' }}
            >
              <ImagePlus className="h-4 w-4" />
              上传图片
            </span>
          )}
        </button>

        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => void handleFileChange(targetTheme, e)}
        />
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Settings className="h-4 w-4" style={{ color: 'var(--accent)' }} />
          <h2 className="text-[13px] font-semibold">系统设置</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="返回工作台"
          className="fluent-pill fluent-icon-btn inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
          style={{ background: 'var(--surface-subtle)' }}
        >
          <ArrowLeft className="h-3 w-3" />
          返回
        </button>
      </div>

      <div className="desk-scroll min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
        <section
          className="space-y-2 rounded-xl border border-[var(--border-card)] bg-[var(--surface-card)] p-2.5"
          aria-label="外观配色"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold">外观配色</h3>
            <button
              type="button"
              onClick={onToggleTheme}
              className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--surface-subtle)] px-2 py-1 text-[11px]"
            >
              {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              {isDark ? '切至浅色' : '切至深色'}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {palettes.map((p) => {
              const selected = p.id === activePalette.id;
              const colors = p[theme];
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={selected}
                  title={p.id.startsWith('plugin:') ? `${p.name} · ${p.id}` : p.name}
                  onClick={() => onSelectPalette(p.id)}
                  className="fluent-pill flex min-w-0 cursor-pointer flex-col gap-1 rounded-lg border p-1.5 text-left"
                  style={{
                    borderColor: selected ? 'var(--accent)' : 'var(--border-divider)',
                    background: selected ? 'var(--accent-soft)' : 'var(--surface-subtle)',
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="flex h-10 w-full items-center gap-2 overflow-hidden rounded-md pr-2"
                    style={{ background: colors.panel }}
                  >
                    <span
                      className="flex h-full w-6 flex-col items-center justify-center gap-1"
                      style={{
                        background: `linear-gradient(${colors.glow}, ${colors.rail} 60%, ${colors.dusk})`,
                      }}
                    >
                      <span className="h-2 w-2 rounded-sm" style={{ background: colors.accent }} />
                      <span
                        className="h-1.5 w-1.5 rounded-sm opacity-60"
                        style={{ background: colors.primary }}
                      />
                    </span>
                    <span className="flex flex-1 flex-col gap-1.5">
                      <span
                        className="h-[3px] w-2/3 rounded-full"
                        style={{ background: colors.primary }}
                      />
                      <span
                        className="h-2 rounded-sm"
                        style={{
                          background: `color-mix(in srgb, ${colors.accent} 24%, transparent)`,
                          borderLeft: `2px solid ${colors.accent}`,
                        }}
                      />
                    </span>
                  </span>
                  <span className="flex w-full items-center gap-1 px-0.5 text-[11px] font-medium">
                    <span className="truncate">{p.name}</span>
                    {p.id.startsWith('plugin:') && (
                      <span className="shrink-0 text-[9px] text-[var(--text-muted)]">插件</span>
                    )}
                    {selected && (
                      <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            {renderBgSlot('light', '日间背景图', lightBgUrl, lightInputRef)}
            {renderBgSlot('dark', '夜间背景图', darkBgUrl, darkInputRef)}
          </div>

          {lightBgUrl || darkBgUrl ? (
            <div className="fluent-card flex items-center justify-between gap-3 rounded-xl px-3 py-2">
              <span className="shrink-0 text-[11.5px] font-medium">背景图显现度</span>
              <input
                type="range"
                aria-label="背景图显现度"
                min={10}
                max={85}
                step={1}
                value={Math.round(bgOpacity * 100)}
                onChange={(e) => onChangeBgOpacity(Number(e.target.value) / 100)}
                className="h-1.5 flex-1 cursor-pointer accent-[var(--accent)]"
              />
              <span
                className="w-8 shrink-0 text-right text-[11px] tabular-nums"
                style={{ color: 'var(--text-secondary)' }}
              >
                {Math.round(bgOpacity * 100)}%
              </span>
            </div>
          ) : null}
        </div>

        <div className="fluent-card flex items-center justify-between gap-3 rounded-xl px-3 py-2.5">
          <div className="min-w-0">
            <p className="text-xs font-semibold">固定窗口显示</p>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              开启后移开鼠标不会自动收起
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={pinned}
            aria-label="固定窗口显示"
            onClick={onTogglePin}
            className="fluent-switch relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5"
            style={{
              background: pinned ? 'var(--accent)' : 'var(--surface-subtle-hover)',
            }}
          >
            <span className="fluent-switch-thumb" />
          </button>
        </div>

        <div className="fluent-card flex items-center justify-between gap-3 rounded-xl px-3 py-2.5">
          <div className="min-w-0">
            <p className="text-xs font-semibold">开机自动启动</p>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              登录 Windows 时自动运行 DeskDock
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autostart}
            aria-label="开机自动启动"
            onClick={() => void toggleAutostart()}
            className="fluent-switch relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5"
            style={{
              background: autostart ? 'var(--accent)' : 'var(--surface-subtle-hover)',
            }}
          >
            <span className="fluent-switch-thumb" />
          </button>
        </div>

        <div className="fluent-card flex items-center justify-between gap-3 rounded-xl px-3 py-2.5">
          <div className="min-w-0">
            <p className="text-xs font-semibold">当前吸附位置</p>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              按住标题栏或吸附条拖到左 / 右 / 上边缘
            </p>
          </div>
          <span
            className="shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium"
            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            {formatEdgeLabel(edge)}
          </span>
        </div>

        <DesktopWidgetsSection onNotify={onNotify} />

        <div className="fluent-card flex items-center justify-between gap-3 rounded-xl px-3 py-2.5">
          <div className="min-w-0">
            <p className="text-xs font-semibold">意见反馈与插件许愿</p>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              核心功能纯离线运行，仅反馈提交与商店目录访问服务端
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenFeedback}
            className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold"
            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            去反馈
          </button>
        </div>
      </div>
    </div>
  );
}
