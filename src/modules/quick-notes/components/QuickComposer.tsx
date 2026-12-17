import { CheckSquare, Flag, Plus, StickyNote } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, memo, useRef, useState } from 'react';

import type { NoteKind, NotePriority } from '../types';

interface QuickComposerProps {
  onSubmit: (kind: NoteKind, content: string, priority: NotePriority) => Promise<boolean>;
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

export const QuickComposer = memo(function QuickComposer({ onSubmit }: QuickComposerProps) {
  const [kind, setKind] = useState<NoteKind>('todo');
  const [priority, setPriority] = useState<NotePriority>('normal');
  const [draft, setDraft] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const isNote = kind === 'note';

  const commit = async () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      return;
    }
    const ok = await onSubmit(kind, trimmed, priority);
    if (ok) {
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
      // 便签模式：Enter 正常换行，Ctrl/Cmd + Enter 保存
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void commit();
      }
      return;
    }
    // 待办模式：Enter 快速添加，Shift + Enter 换行
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void commit();
    }
  };

  const handleInputResize = (el: HTMLTextAreaElement) => {
    el.style.height = 'auto';
    const maxHeight = isNote ? 180 : 88;
    el.style.height = `${Math.min(maxHeight, el.scrollHeight)}px`;
  };

  const priorityMeta = PRIORITY_META[priority];
  const hasContent = draft.trim().length > 0;

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-1.5 rounded-xl p-2.5 transition-colors duration-150"
      style={{
        background: isNote ? 'rgba(245, 158, 11, 0.08)' : 'var(--surface-input)',
        border: isNote ? '1px solid rgba(245, 158, 11, 0.34)' : '1px solid var(--border-card)',
      }}
    >
      <textarea
        ref={textareaRef}
        rows={isNote ? 4 : 1}
        aria-label={isNote ? '输入新便签内容' : '输入新待办事项'}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          handleInputResize(e.target);
        }}
        onKeyDown={handleKeyDown}
        placeholder={
          isNote
            ? '写一张便签…（回车直接换行，Ctrl+Enter 保存）'
            : '记一条待办…（回车添加，Shift+回车换行）'
        }
        className={`desk-scroll w-full resize-none bg-transparent text-xs leading-relaxed focus:outline-none ${
          isNote ? 'max-h-44 min-h-[88px]' : 'max-h-22'
        }`}
        style={{ color: 'var(--text-primary)' }}
      />

      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          <div
            className="flex items-center gap-0.5 rounded-lg p-0.5"
            style={{ background: 'var(--surface-subtle)' }}
          >
            <button
              type="button"
              onClick={() => setKind('todo')}
              className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium"
              style={
                !isNote
                  ? {
                      background: 'var(--surface-card-hover)',
                      color: 'var(--accent)',
                      boxShadow: 'var(--shadow-card)',
                    }
                  : { color: 'var(--text-muted)' }
              }
            >
              <CheckSquare className="h-3 w-3" />
              待办
            </button>
            <button
              type="button"
              onClick={() => setKind('note')}
              className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium"
              style={
                isNote
                  ? {
                      background: 'var(--warning-soft)',
                      color: 'var(--warning)',
                      boxShadow: 'var(--shadow-card)',
                    }
                  : { color: 'var(--text-muted)' }
              }
            >
              <StickyNote className="h-3 w-3" />
              便签
            </button>
          </div>

          <button
            type="button"
            onClick={() => setPriority((p) => NEXT_PRIORITY[p])}
            title={`当前优先级：${priorityMeta.label}（点击切换 普通/重要/紧急）`}
            className="fluent-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-1.5 py-0.5 text-[10.5px] font-medium"
            style={{
              background: priorityMeta.bg,
              color: priorityMeta.color,
            }}
          >
            <Flag className="h-3 w-3" />
            <span>{priorityMeta.label}</span>
          </button>
        </div>

        <button
          type="submit"
          disabled={!hasContent}
          title={isNote ? 'Ctrl+Enter 或点击保存便签' : '回车快速添加'}
          className={`fluent-pill inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium ${
            hasContent ? 'cursor-pointer text-white' : 'cursor-default opacity-45'
          }`}
          style={{
            background: hasContent
              ? isNote
                ? '#d97706'
                : 'var(--accent)'
              : 'var(--surface-subtle)',
            color: hasContent ? '#ffffff' : 'var(--text-muted)',
          }}
        >
          <Plus className="h-3 w-3" />
          {isNote ? '保存便签' : '添加'}
        </button>
      </div>
    </form>
  );
});
