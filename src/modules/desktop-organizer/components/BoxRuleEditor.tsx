import { Check, X } from 'lucide-react';
import { useState } from 'react';

import type { VirtualBoxConfig, VirtualBoxIconKey } from '@/types/desktopOrganizer';
import { CUSTOM_BOX_ACCENTS, parseRuleTokens } from '@/utils/desktopOrganizer';
import { resolveDesktopBoxIcon } from '@/widgets/desktopBoxIcons';

const ICON_CHOICES: readonly { key: VirtualBoxIconKey; label: string }[] = [
  { key: 'star', label: '星标' },
  { key: 'briefcase', label: '办公' },
  { key: 'tag', label: '标签' },
  { key: 'apps', label: '软件' },
  { key: 'docs', label: '文档' },
  { key: 'folders', label: '目录' },
  { key: 'media', label: '媒体' },
  { key: 'archives', label: '压缩' },
];

interface BoxRuleEditorProps {
  mode: 'create' | 'edit';
  initial?: VirtualBoxConfig;
  onSave: (payload: {
    name: string;
    iconKey: VirtualBoxIconKey;
    accentGradient: string;
    keywords: string[];
    extensions: string[];
  }) => void;
  onCancel: () => void;
}

export function BoxRuleEditor({ mode, initial, onSave, onCancel }: BoxRuleEditorProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [iconKey, setIconKey] = useState<VirtualBoxIconKey>(initial?.iconKey ?? 'briefcase');
  const [accentGradient, setAccentGradient] = useState(
    initial?.accentGradient ?? CUSTOM_BOX_ACCENTS[0] ?? 'var(--icon-dusk)',
  );
  const [keywordsText, setKeywordsText] = useState(initial?.keywords.join(', ') ?? '');
  const [extensionsText, setExtensionsText] = useState(initial?.extensions.join(', ') ?? '');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    onSave({
      name: trimmed,
      iconKey,
      accentGradient,
      keywords: parseRuleTokens(keywordsText, false),
      extensions: parseRuleTokens(extensionsText, true),
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="fluent-card fluent-enter space-y-2.5 rounded-xl border p-3"
      style={{ borderColor: 'var(--accent-ring)' }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] font-semibold">
          {mode === 'create' ? '新建无损虚拟盒子' : `编辑「${initial?.name ?? ''}」规则`}
        </span>
        <button
          type="button"
          onClick={onCancel}
          aria-label="取消编辑"
          className="fluent-icon-btn cursor-pointer rounded-md p-1"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="space-y-1">
        <label
          className="block text-[10.5px] font-medium"
          style={{ color: 'var(--text-secondary)' }}
        >
          盒子名称
        </label>
        <input
          type="text"
          value={name}
          maxLength={20}
          onChange={(e) => setName(e.target.value)}
          placeholder="例如：项目交付、报销发票、常用工具"
          className="w-full rounded-lg border px-2.5 py-1.5 text-[11.5px] outline-none"
          style={{
            background: 'var(--surface-input)',
            borderColor: 'var(--border-card)',
            color: 'var(--text-primary)',
          }}
        />
      </div>

      <div className="space-y-1">
        <label
          className="block text-[10.5px] font-medium"
          style={{ color: 'var(--text-secondary)' }}
        >
          文件名关键词（逗号分隔，命中即自动归入此盒）
        </label>
        <input
          type="text"
          value={keywordsText}
          onChange={(e) => setKeywordsText(e.target.value)}
          placeholder="例如：发票, 合同, 周报, 截图"
          className="w-full rounded-lg border px-2.5 py-1.5 text-[11px] outline-none"
          style={{
            background: 'var(--surface-input)',
            borderColor: 'var(--border-card)',
            color: 'var(--text-primary)',
          }}
        />
      </div>

      <div className="space-y-1">
        <label
          className="block text-[10.5px] font-medium"
          style={{ color: 'var(--text-secondary)' }}
        >
          匹配后缀（可选，逗号分隔）
        </label>
        <input
          type="text"
          value={extensionsText}
          onChange={(e) => setExtensionsText(e.target.value)}
          placeholder="例如：pdf, xlsx, psd"
          className="w-full rounded-lg border px-2.5 py-1.5 text-[11px] outline-none"
          style={{
            background: 'var(--surface-input)',
            borderColor: 'var(--border-card)',
            color: 'var(--text-primary)',
          }}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex items-center gap-1">
          {ICON_CHOICES.map((choice) => {
            const Icon = resolveDesktopBoxIcon(choice.key);
            const active = iconKey === choice.key;
            return (
              <button
                key={choice.key}
                type="button"
                title={choice.label}
                onClick={() => setIconKey(choice.key)}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border transition-transform"
                style={{
                  background: active ? accentGradient : 'var(--surface-subtle)',
                  borderColor: active ? 'transparent' : 'var(--border-card)',
                  color: active ? '#fff' : 'var(--text-secondary)',
                }}
              >
                <Icon className="h-3 w-3" />
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1">
          {CUSTOM_BOX_ACCENTS.map((grad) => (
            <button
              key={grad}
              type="button"
              onClick={() => setAccentGradient(grad)}
              aria-label="选择主题色"
              className="h-4.5 w-4.5 cursor-pointer rounded-full border-2 transition-transform"
              style={{
                background: grad,
                borderColor: accentGradient === grad ? 'var(--text-primary)' : 'transparent',
                transform: accentGradient === grad ? 'scale(1.1)' : undefined,
              }}
            />
          ))}
        </div>
      </div>

      <div className="flex justify-end gap-1.5 pt-1">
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
          disabled={!name.trim()}
          className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1 text-[11px] font-medium text-white disabled:cursor-not-allowed disabled:opacity-45"
          style={{ background: 'var(--accent)' }}
        >
          <Check className="h-3 w-3" />
          {mode === 'create' ? '创建盒子' : '保存规则'}
        </button>
      </div>
    </form>
  );
}
