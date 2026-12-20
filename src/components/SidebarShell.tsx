import { GripHorizontal, Moon, Pin, PinOff, Settings, Sun } from 'lucide-react';
import { type MouseEvent, type ReactNode } from 'react';

import { DockBackgroundLayer } from '@/components/DockBackgroundLayer';
import { ModuleRail } from '@/components/ModuleRail';
import { ResizeHandles } from '@/components/ResizeHandles';
import { ToastOverlay } from '@/components/ToastOverlay';
import type { DockEdge, DockTheme, ResizeDirection, ShellOverlay } from '@/types/dock';
import type { DockModuleDefinition } from '@/types/module';

const DOCK_RESIZE_DIRECTIONS: Record<DockEdge, readonly ResizeDirection[]> = {
  right: ['w', 'n', 's', 'nw', 'sw'],
  left: ['e', 'n', 's', 'ne', 'se'],
  top: ['s', 'w', 'e', 'sw', 'se'],
};

interface SidebarShellProps {
  expanded: boolean;
  pinned: boolean;
  edge: DockEdge;
  theme: DockTheme;
  nativeBackdrop: boolean;
  tabs: DockModuleDefinition[];
  activeModuleId: string;
  shellOverlay: ShellOverlay;
  onExpand: () => void;
  onTogglePin: () => void;
  onToggleTheme: () => void;
  onBeginDrag: () => void;
  onBeginResize: (direction: ResizeDirection) => void;
  onUpdateResize: () => void;
  onEndResize: () => void;
  onAcquireDragLock: () => () => void;
  onSelectModule: (id: string) => void;
  onReorderModules: (fromId: string, toId: string) => void;
  onToggleModuleManager: () => void;
  onToggleSettings: () => void;
  children: ReactNode;
}

export function SidebarShell({
  expanded,
  pinned,
  edge,
  theme,
  nativeBackdrop,
  tabs,
  activeModuleId,
  shellOverlay,
  onExpand,
  onTogglePin,
  onToggleTheme,
  onBeginDrag,
  onBeginResize,
  onUpdateResize,
  onEndResize,
  onAcquireDragLock,
  onSelectModule,
  onReorderModules,
  onToggleModuleManager,
  onToggleSettings,
  children,
}: SidebarShellProps) {
  const isTop = edge === 'top';
  const isLight = theme === 'light';
  const settingsOpen = shellOverlay === 'settings';

  const handleDragMouseDown = (e: MouseEvent) => {
    if (e.button !== 0) {
      return;
    }
    onBeginDrag();
  };

  return (
    <div className="h-full w-full">
      {!expanded ? (
        <div
          onMouseDown={handleDragMouseDown}
          onDoubleClick={onExpand}
          title="悬停展开 · 按住拖动到左/右/上任意边缘即可吸附"
          className="group flex h-full w-full cursor-grab items-center justify-center active:cursor-grabbing"
          style={{
            background: nativeBackdrop
              ? 'var(--surface-panel-native)'
              : 'var(--surface-panel-solid)',
            border: '1px solid var(--border-panel)',
          }}
        >
          <span
            className={`rounded-full transition-[width,height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              isTop ? 'h-[3px] w-7 group-hover:w-10' : 'h-7 w-[3px] group-hover:h-10'
            }`}
            style={{ background: 'var(--peek-pill)' }}
          />
        </div>
      ) : null}

      {/* 保活挂载主工作台容器：窗口折叠时通过 hidden + inert 保留模块监听、表单与滚动状态 */}
      <main
        inert={!expanded ? true : undefined}
        className={`dock-shell relative h-full w-full flex-col overflow-hidden ${expanded ? 'flex' : 'hidden'}`}
        style={{
          backgroundColor: nativeBackdrop
            ? 'var(--surface-panel-native)'
            : 'var(--surface-panel-solid)',
          border: '1px solid var(--border-panel)',
          color: 'var(--text-primary)',
        }}
      >
        <DockBackgroundLayer />

        <header
          className="dock-header relative z-10 flex h-10 shrink-0 items-center justify-between px-3"
          style={{
            borderBottom: '1px solid var(--border-divider)',
          }}
        >
          <div
            onMouseDown={handleDragMouseDown}
            title="按住拖动到任意位置，松手即吸附到最近的左 / 右 / 上边缘"
            className="flex min-w-0 flex-1 cursor-grab items-center gap-2 py-1 active:cursor-grabbing"
          >
            <span
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold text-white shadow-xs"
              style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
            >
              D
            </span>
            <span className="text-[13px] font-semibold tracking-[-0.01em]">DeskDock</span>
            <GripHorizontal
              className="h-3.5 w-3.5 shrink-0 opacity-45"
              style={{ color: 'var(--text-muted)' }}
            />
            {pinned ? (
              <span
                className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                已固定
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              aria-label={isLight ? '切换到深色毛玻璃' : '切换到浅色毛玻璃'}
              onClick={onToggleTheme}
              title={isLight ? '切换到深色毛玻璃' : '切换到浅色毛玻璃'}
              className="fluent-icon-btn cursor-pointer rounded-lg p-1.5"
            >
              {isLight ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              aria-label={pinned ? '取消固定窗口' : '固定窗口'}
              aria-pressed={pinned}
              onClick={onTogglePin}
              title={pinned ? '取消固定（移开自动隐藏）' : '固定窗口'}
              className="fluent-icon-btn cursor-pointer rounded-lg p-1.5"
              style={
                pinned ? { background: 'var(--accent-soft)', color: 'var(--accent)' } : undefined
              }
            >
              {pinned ? <Pin className="h-3.5 w-3.5" /> : <PinOff className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              aria-label="系统设置"
              aria-pressed={settingsOpen}
              onClick={onToggleSettings}
              title="系统设置"
              className="fluent-icon-btn cursor-pointer rounded-lg p-1.5"
              style={
                settingsOpen
                  ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                  : undefined
              }
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        <div className="relative z-10 flex min-h-0 flex-1">
          <ModuleRail
            tabs={tabs}
            activeModuleId={activeModuleId}
            shellOverlay={shellOverlay}
            onAcquireDragLock={onAcquireDragLock}
            onSelectModule={onSelectModule}
            onReorderModules={onReorderModules}
            onToggleModuleManager={onToggleModuleManager}
          />

          <div
            className={`relative flex min-h-0 min-w-0 flex-1 flex-col ${isTop ? 'p-2.5' : 'p-3'}`}
          >
            {children}
            <ToastOverlay />
          </div>
        </div>

        {expanded ? (
          <ResizeHandles
            directions={DOCK_RESIZE_DIRECTIONS[edge]}
            onBeginResize={onBeginResize}
            onUpdateResize={onUpdateResize}
            onEndResize={onEndResize}
            cornerHint={edge === 'right' ? 'sw' : 'se'}
          />
        ) : null}
      </main>
    </div>
  );
}
