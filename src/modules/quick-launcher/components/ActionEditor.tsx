import { FolderOpen, Globe, Terminal, X } from 'lucide-react';
import { type FormEvent, memo, useState } from 'react';

import { ACCENT_OPTIONS, SYSTEM_ACTION_CATALOG } from '../constants';
import type {
  LauncherAccent,
  LauncherActionKind,
  QuickActionDraft,
  QuickActionItem,
} from '../types';

interface ActionEditorProps {
  initialItem?: QuickActionItem | null;
  onSave: (draft: QuickActionDraft) => Promise<boolean>;
  onCancel: () => void;
}

const KIND_TABS: readonly { id: LauncherActionKind; label: string; Icon: typeof Globe }[] = [
  { id: 'url', label: '常用网页', Icon: Globe },
  { id: 'app', label: '本地应用', Icon: FolderOpen },
  { id: 'system', label: '系统指令', Icon: Terminal },
];

export const ActionEditor = memo(function ActionEditor({
  initialItem,
  onSave,
  onCancel,
}: ActionEditorProps) {
  const [kind, setKind] = useState<LauncherActionKind>(initialItem?.kind ?? 'url');
  const [name, setName] = useState(initialItem?.name ?? '');
  const [target, setTarget] = useState(
    initialItem?.target ?? (initialItem?.kind === 'system' ? 'snip-screen' : ''),
  );
  const [subtitle, setSubtitle] = useState(initialItem?.subtitle ?? '');
  const [accent, setAccent] = useState<LauncherAccent>(initialItem?.accent ?? 'blue');

  const handleKindSwitch = (nextKind: LauncherActionKind) => {
    setKind(nextKind);
    if (nextKind === 'system') {
      const preset = SYSTEM_ACTION_CATALOG[0];
      if (preset) {
        setTarget(preset.id);
        if (!name.trim()) {
          setName(preset.name);
        }
        if (!subtitle.trim()) {
          setSubtitle(preset.subtitle);
        }
        setAccent(preset.accent);
      }
    } else if (kind === 'system') {
      setTarget('');
    }
  };

  const handlePickPreset = (presetId: string) => {
    const preset = SYSTEM_ACTION_CATALOG.find((item) => item.id === presetId);
    if (!preset) return;
    setTarget(preset.id);
    setName(preset.name);
    setSubtitle(preset.subtitle);
    setAccent(preset.accent);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void onSave({
      name,
      kind,
      target,
      subtitle,
      accent,
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="fluent-enter space-y-2 rounded-xl p-2.5"
      style={{
        background: 'var(--surface-card)',
        border: '1px solid var(--accent-ring)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] font-semibold">
          {initialItem ? '编辑快捷指令' : '新建快捷指令'}
        </span>
        <button
          type="button"
          aria-label="关闭编辑"
          onClick={onCancel}
          className="fluent-icon-btn cursor-pointer rounded-md p-0.5"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div
        className="grid grid-cols-3 gap-1 rounded-lg p-0.5"
        style={{ background: 'var(--surface-subtle)' }}
      >
        {KIND_TABS.map(({ id, label, Icon }) => {
          const active = kind === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => handleKindSwitch(id)}
              className="fluent-pill inline-flex cursor-pointer items-center justify-center gap-1 rounded-md py-1 text-[11px] font-medium"
              style={
                active
                  ? {
                      background: 'var(--surface-card-hover)',
                      color: 'var(--accent)',
                      boxShadow: 'var(--shadow-card)',
                    }
                  : { color: 'var(--text-secondary)' }
              }
            >
              <Icon className="h-3 w-3" />
              {label}
            </button>
          );
        })}
      </div>

      {kind === 'system' ? (
        <div className="grid grid-cols-2 gap-1">
          {SYSTEM_ACTION_CATALOG.map((preset) => {
            const selected = target === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handlePickPreset(preset.id)}
                className="fluent-pill cursor-pointer rounded-lg px-2 py-1 text-left text-[11px] font-medium"
                style={
                  selected
                    ? {
                        background: 'var(--accent-soft)',
                        color: 'var(--accent)',
                        border: '1px solid var(--accent-ring)',
                      }
                    : {
                        background: 'var(--surface-subtle)',
                        color: 'var(--text-secondary)',
                        border: '1px solid transparent',
                      }
                }
              >
                {preset.name}
              </button>
            );
          })}
        </div>
      ) : (
        <input
          type="text"
          aria-label={kind === 'url' ? '目标网址' : '本地路径'}
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          placeholder={
            kind === 'url'
              ? '网址（如 github.com 或 https://...）'
              : '程序/文件夹路径（如 D:\\工作台）'
          }
          className="w-full rounded-lg px-2.5 py-1.5 text-xs focus:outline-none"
          style={{
            background: 'var(--surface-input)',
            border: '1px solid var(--border-card)',
            color: 'var(--text-primary)',
          }}
        />
      )}

      <div className="grid grid-cols-2 gap-1.5">
        <input
          type="text"
          aria-label="指令名称"
          maxLength={24}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="名称（如：日报后台）"
          className="w-full rounded-lg px-2.5 py-1.5 text-xs focus:outline-none"
          style={{
            background: 'var(--surface-input)',
            border: '1px solid var(--border-card)',
            color: 'var(--text-primary)',
          }}
        />
        <input
          type="text"
          aria-label="简短备注"
          maxLength={32}
          value={subtitle}
          onChange={(e) => setSubtitle(e.target.value)}
          placeholder="备注（选填）"
          className="w-full rounded-lg px-2.5 py-1.5 text-xs focus:outline-none"
          style={{
            background: 'var(--surface-input)',
            border: '1px solid var(--border-card)',
            color: 'var(--text-primary)',
          }}
        />
      </div>

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            徽章色
          </span>
          {ACCENT_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-label={`选择${opt.label}`}
              title={opt.label}
              onClick={() => setAccent(opt.id)}
              className="h-4 w-4 cursor-pointer rounded-full transition-transform hover:scale-115"
              style={{
                background: opt.gradient,
                boxShadow:
                  accent === opt.id
                    ? '0 0 0 2px var(--surface-panel-solid), 0 0 0 3.5px var(--accent)'
                    : undefined,
              }}
            />
          ))}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onCancel}
            className="fluent-pill cursor-pointer rounded-lg px-2.5 py-1 text-[11px]"
            style={{ background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }}
          >
            取消
          </button>
          <button
            type="submit"
            className="fluent-pill cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-medium text-white"
            style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
          >
            {initialItem ? '保存' : '添加'}
          </button>
        </div>
      </div>
    </form>
  );
});
