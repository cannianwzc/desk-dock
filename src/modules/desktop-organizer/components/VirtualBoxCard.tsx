import {
  ChevronDown,
  ChevronRight,
  EyeOff,
  FileText,
  Folder,
  FolderOpen,
  Monitor,
  Pencil,
  Trash2,
} from 'lucide-react';
import { memo, useState } from 'react';

import type { DesktopEntry, VirtualBoxConfig } from '@/types/desktopOrganizer';
import { resolveDesktopBoxIcon } from '@/widgets/desktopBoxIcons';

interface VirtualBoxCardProps {
  box: VirtualBoxConfig;
  entries: readonly DesktopEntry[];
  allEnabledBoxes: readonly VirtualBoxConfig[];
  iconMap: Record<string, string>;
  isPinnedOnDesktop: boolean;
  onTogglePinDesktop: () => void;
  onToggleEnabled: () => void;
  onEdit: () => void;
  onDelete?: () => void;
  onOpenEntry: (entry: DesktopEntry) => void;
  onRevealEntry: (entry: DesktopEntry) => void;
  onReassignEntry: (path: string, targetBoxId: string) => void;
  onHideEntry: (path: string) => void;
}

export const VirtualBoxCard = memo(function VirtualBoxCard({
  box,
  entries,
  allEnabledBoxes,
  iconMap,
  isPinnedOnDesktop,
  onTogglePinDesktop,
  onToggleEnabled,
  onEdit,
  onDelete,
  onOpenEntry,
  onRevealEntry,
  onReassignEntry,
  onHideEntry,
}: VirtualBoxCardProps) {
  const [expanded, setExpanded] = useState(false);
  const Icon = resolveDesktopBoxIcon(box.iconKey);
  const ruleSummary = [
    ...box.keywords.map((k) => `含「${k}」`),
    ...box.extensions.map((ext) => `.${ext}`),
  ];

  return (
    <div
      className="fluent-card rounded-xl border transition-opacity"
      style={{
        borderColor: isPinnedOnDesktop ? 'var(--accent-ring)' : 'var(--border-card)',
        opacity: box.enabled ? 1 : 0.58,
      }}
    >
      <div className="flex items-center justify-between gap-2 px-2.5 py-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
        >
          <span
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white shadow-xs"
            style={{ background: box.accentGradient }}
          >
            <Icon className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[12px] font-semibold">{box.name}</span>
              <span
                className="shrink-0 rounded-full px-1.5 py-px text-[10px] font-medium"
                style={{ background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }}
              >
                {entries.length}
              </span>
              {!box.isBuiltin ? (
                <span
                  className="shrink-0 rounded px-1 py-px text-[9px] font-medium"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  自定义
                </span>
              ) : null}
            </div>
            <p className="truncate text-[10px]" style={{ color: 'var(--text-muted)' }}>
              {ruleSummary.length > 0
                ? `规则：${ruleSummary.slice(0, 4).join(' · ')}`
                : isPinnedOnDesktop
                  ? '已在桌面显示 · 双击标题栏可卷起'
                  : box.enabled
                    ? '点击展开预览内含文件'
                    : '已停用，项目自动归入其他分类'}
            </p>
          </div>
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
          )}
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onEdit}
            title="编辑盒子名称与匹配规则"
            aria-label={`编辑 ${box.name}`}
            className="fluent-icon-btn cursor-pointer rounded-md p-1"
          >
            <Pencil className="h-3 w-3" />
          </button>

          {!box.isBuiltin && onDelete ? (
            <button
              type="button"
              onClick={onDelete}
              title="删除此自定义虚拟盒子（不影响原文件）"
              aria-label={`删除 ${box.name}`}
              className="fluent-icon-btn cursor-pointer rounded-md p-1"
              style={{ color: 'var(--danger)' }}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          ) : null}

          {box.enabled ? (
            <button
              type="button"
              onClick={onTogglePinDesktop}
              title={isPinnedOnDesktop ? '从桌面收回此盒子' : '将此虚拟盒子铺到桌面'}
              className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-medium"
              style={
                isPinnedOnDesktop
                  ? { background: 'var(--accent)', color: '#fff' }
                  : { background: 'var(--surface-subtle)', color: 'var(--text-primary)' }
              }
            >
              <Monitor className="h-3 w-3" />
              {isPinnedOnDesktop ? '已铺开' : '铺到桌面'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onToggleEnabled}
              className="fluent-pill cursor-pointer rounded-lg px-2 py-1 text-[10.5px] font-medium"
              style={{ background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }}
            >
              启用
            </button>
          )}
        </div>
      </div>

      {expanded ? (
        <div
          className="space-y-1.5 border-t px-2.5 py-2"
          style={{ borderColor: 'var(--border-divider)' }}
        >
          {entries.length === 0 ? (
            <p className="py-2 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
              当前没有归入该盒子的桌面项目
            </p>
          ) : (
            <div className="max-h-48 space-y-1 overflow-y-auto pr-0.5">
              {entries.map((entry) => {
                const iconUrl = Object.hasOwn(iconMap, entry.path)
                  ? iconMap[entry.path]
                  : undefined;
                return (
                  <div
                    key={entry.path}
                    className="group flex items-center gap-1.5 rounded-lg px-2 py-1"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    <button
                      type="button"
                      onClick={() => onOpenEntry(entry)}
                      title={`打开 ${entry.displayName}\n${entry.path}`}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                    >
                      {iconUrl ? (
                        <img
                          src={iconUrl}
                          alt=""
                          className="h-4 w-4 shrink-0 object-contain"
                          draggable={false}
                        />
                      ) : entry.isDir ? (
                        <Folder className="h-4 w-4 shrink-0" style={{ color: 'var(--warning)' }} />
                      ) : (
                        <FileText className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
                      )}
                      <span className="min-w-0 flex-1 truncate text-[11px] font-medium">
                        {entry.displayName}
                      </span>
                      {entry.source === 'public' ? (
                        <span
                          className="shrink-0 rounded px-1 text-[9px]"
                          style={{
                            background: 'var(--surface-card)',
                            color: 'var(--text-muted)',
                          }}
                        >
                          公共
                        </span>
                      ) : null}
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      {allEnabledBoxes.length > 1 ? (
                        <select
                          aria-label={`调整 ${entry.displayName} 所属虚拟盒子`}
                          value={box.id}
                          onChange={(e) => onReassignEntry(entry.path, e.target.value)}
                          title="无损改归属到其他虚拟盒子"
                          className="max-w-20 cursor-pointer rounded border px-1 py-0.5 text-[10px] outline-none"
                          style={{
                            background: 'var(--surface-card)',
                            borderColor: 'var(--border-card)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          {allEnabledBoxes.map((candidate) => (
                            <option key={candidate.id} value={candidate.id}>
                              {candidate.name}
                            </option>
                          ))}
                        </select>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => onRevealEntry(entry)}
                        title="在资源管理器中定位"
                        aria-label="在资源管理器中定位"
                        className="fluent-icon-btn cursor-pointer rounded p-1"
                      >
                        <FolderOpen className="h-3 w-3" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onHideEntry(entry.path)}
                        title="仅在盒子视图中隐藏（不删除原文件）"
                        aria-label="在盒子视图中隐藏"
                        className="fluent-icon-btn cursor-pointer rounded p-1"
                      >
                        <EyeOff className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {box.isBuiltin && box.id !== 'other' ? (
            <div className="flex justify-end pt-0.5">
              <button
                type="button"
                onClick={onToggleEnabled}
                className="cursor-pointer text-[10px] underline-offset-2 hover:underline"
                style={{ color: 'var(--text-muted)' }}
              >
                {box.enabled ? '停用此分类（文件自动归入其他盒子）' : '重新启用此分类'}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
