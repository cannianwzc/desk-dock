import { CheckSquare, Flag, Plus, StickyNote } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, memo, useEffect, useRef, useState } from 'react';

import type { NoteKind, NotePriority } from '../types';

interface QuickComposerProps {
  defaultKind?: NoteKind;
  onSubmit: (kind: NoteKind, content: string, priority: NotePriority) => Promise<string | null>;
}

const NEXT_PRIORITY: Record<NotePriority, NotePriority> = {
  normal: 'high',
  high: 'urgent',
  urgent: 'normal',
};

const PRIORITY_META: Record<NotePriority, { label: string; color: string; bg: string }> = {
  normal: { label: '普通', color: 'var(--text-muted)', bg: 'transparent' },
  high: { label: '重要', color: 'var(--warning)', bg: 'var(--warning-soft)' },
  urgent: { label: '紧急', color: 'var(--danger)', bg: 'var(--danger-soft)' },
};

export const QuickComposer = memo(function QuickComposer({
  defaultKind = 'todo',
  onSubmit,
}: QuickComposerProps) {
  const [kind, setKind] = useState<NoteKind>(defaultKind);
  const [priority, setPriority] = useState<NotePriority>('normal');
  const [draft, setDraft] = useState('');
  const [focused, setFocused] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setKind(defaultKind);
  }, [defaultKind]);

  const isNote = kind === 'note';

  const commit = async () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      return;
    }
    const createdId = await onSubmit(kind, trimmed, priority);
    if (createdId) {
      setDraft('');
      setPriority('normal');
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void commit();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) {
      return;
    }
    if (isNote) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void commit();
      }
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void commit();
    }
  };

  const handleInputResize = (el: HTMLTextAreaElement) => {
    el.style.height = 'auto';
    const maxHeight = isNote ? 140 : 72;
    el.style.height = `${Math.min(maxHeight, el.scrollHeight)}px`;
  };

  const priorityMeta = PRIORITY_META[priority];
  const hasContent = draft.trim().length > 0;

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-1.5 rounded-xl px-2.5 py-2 transition-colors duration-150"
      style={{
        background: isNote ? 'var(--warning-soft)' : 'var(--surface-input)',
        border: focused
          ? '1px solid var(--accent-ring)'
          : isNote
            ? '1px solid var(--warning-ring)'
            : '1px solid var(--border-card)',
      }}
    >
      <div className="flex items-start gap-2">
        <Plus
          className="mt-0.5 h-3.5 w-3.5 shrink-0 transition-colors"
          style={{
            color: focused || hasContent ? 'var(--accent)' : 'var(--text-muted)',
          }}
        />
        <textarea
          ref={textareaRef}
          rows={isNote ? 3 : 1}
          aria-label={isNote ? '输入新便签内容' : '添加任务'}
          value={draft}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => {
            setDraft(e.target.value);
            handleInputResize(e.target);
          }}
          onKeyDown={handleKeyDown}
          placeholder={isNote ? '写一张便签…（Ctrl+Enter 保存）' : '添加任务…（回车即存）'}
          className={`desk-scroll min-w-0 flex-1 resize-none bg-transparent text-xs leading-relaxed focus:outline-none ${
            isNote ? 'max-h-36 min-h-[60px]' : 'max-h-18'
          }`}
          style={{ color: 'var(--text-primary)' }}
        />

        {!isNote ? (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setKind('note')}
              title="切换为便签模式"
              className="fluent-icon-btn inline-flex cursor-pointer items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10.5px]"
            >
              <StickyNote className="h-3 w-3" />
              <span className="hidden sm:inline">便签</span>
            </button>
            <button
              type="button"
              onClick={() => setPriority((p) => NEXT_PRIORITY[p])}
              title={`优先级：${priorityMeta.label}（点击切换）`}
              className="fluent-pill inline-flex cursor-pointer items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium"
              style={{
                background: priorityMeta.bg,
                color: priorityMeta.color,
              }}
            >
              <Flag className="h-3 w-3" />
              {priority !== 'normal' ? <span>{priorityMeta.label}</span> : null}
            </button>
            {hasContent ? (
              <button
                type="submit"
                className="fluent-pill cursor-pointer rounded-md px-2 py-0.5 text-[10.5px] font-semibold"
                style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
              >
                添加
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {isNote ? (
        <div className="flex items-center justify-between gap-1.5 pt-0.5">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setKind('todo')}
              className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium"
              style={{ color: 'var(--text-secondary)', background: 'var(--surface-subtle)' }}
            >
              <CheckSquare className="h-3 w-3" />
              切回待办
            </button>
            <button
              type="button"
              onClick={() => setPriority((p) => NEXT_PRIORITY[p])}
              className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium"
              style={{ background: priorityMeta.bg, color: priorityMeta.color }}
            >
              <Flag className="h-3 w-3" />
              <span>{priorityMeta.label}</span>
            </button>
          </div>
          <button
            type="submit"
            disabled={!hasContent}
            className={`fluent-pill inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-semibold ${
              hasContent ? 'cursor-pointer' : 'cursor-default opacity-45'
            }`}
            style={{
              background: hasContent ? 'var(--accent)' : 'var(--surface-subtle)',
              color: hasContent ? 'var(--on-accent)' : 'var(--text-muted)',
            }}
          >
            <Plus className="h-3 w-3" />
            保存便签
          </button>
        </div>
      ) : null}
    </form>
  );
});
