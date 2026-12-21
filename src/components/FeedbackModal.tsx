import { Loader2, MessageSquarePlus, Send, ShieldCheck, X } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import type {
  FeedbackCategory,
  FeedbackSubmitRequest,
  FeedbackSubmitResponse,
} from '@/types/plugin';

interface FeedbackModalProps {
  open: boolean;
  storeUrl: string;
  onAcquireDragLock: () => () => void;
  onSubmit: (payload: FeedbackSubmitRequest) => Promise<FeedbackSubmitResponse>;
  onSuccess: (response: FeedbackSubmitResponse) => void;
  onClose: () => void;
}

const CATEGORIES: readonly { id: FeedbackCategory; label: string; hint: string }[] = [
  { id: 'feature', label: '功能建议', hint: '希望增加什么能力或优化交互？' },
  { id: 'bug', label: 'Bug 反馈', hint: '描述触发步骤与异常表现，方便我们快速复现修复' },
  { id: 'plugin', label: '插件许愿', hint: '希望商店上架什么类型的小组件或扩展插件？' },
  { id: 'other', label: '其他 / 合作', hint: '商务推广、定制合作或其它想对作者说的话' },
];

function extractErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  if (typeof err === 'string' && err.trim()) {
    return err.trim();
  }
  return '提交反馈失败，请稍后重试';
}

export function FeedbackModal({
  open,
  storeUrl: _storeUrl,
  onAcquireDragLock,
  onSubmit,
  onSuccess,
  onClose,
}: FeedbackModalProps) {
  const [category, setCategory] = useState<FeedbackCategory>('feature');
  const [content, setContent] = useState('');
  const [contact, setContact] = useState('');
  const [includeEnv, setIncludeEnv] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const releaseLock = onAcquireDragLock();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      releaseLock();
    };
  }, [onAcquireDragLock, onClose, open, submitting]);

  if (!open) {
    return null;
  }

  const trimmedLen = content.trim().length;
  const activeHint =
    CATEGORIES.find((c) => c.id === category)?.hint ?? '请描述你的建议或遇到的问题';
  const canSubmit = !submitting && trimmedLen >= 4 && trimmedLen <= 1200;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) {
      setError('反馈内容需在 4～1200 字之间');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const response = await onSubmit({
        category,
        content: content.trim(),
        contact: contact.trim(),
        includeEnv,
      });
      setContent('');
      setContact('');
      setError(null);
      onSuccess(response);
      onClose();
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="意见反馈"
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/45 p-3 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div
        className="fluent-card flex max-h-full w-full max-w-[360px] flex-col gap-3 rounded-2xl border p-3.5 shadow-2xl"
        style={{
          background: 'var(--surface-panel-solid, var(--surface-overlay))',
          borderColor: 'var(--border-card-hover, var(--border-card))',
          color: 'var(--text-primary)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <MessageSquarePlus className="h-4 w-4" style={{ color: 'var(--accent)' }} />
            <h2 className="text-[13px] font-semibold">意见反馈与插件许愿</h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="关闭意见反馈"
            className="fluent-icon-btn cursor-pointer rounded-lg p-1 disabled:opacity-40"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-2.5">
          <div className="grid grid-cols-2 gap-1.5">
            {CATEGORIES.map((item) => {
              const selected = item.id === category;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setCategory(item.id)}
                  className="fluent-pill cursor-pointer rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition-colors"
                  style={
                    selected
                      ? {
                          background: 'var(--accent-soft)',
                          borderColor: 'var(--accent)',
                          color: 'var(--accent)',
                        }
                      : {
                          background: 'var(--surface-subtle)',
                          borderColor: 'transparent',
                          color: 'var(--text-secondary)',
                        }
                  }
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="space-y-1">
            <textarea
              value={content}
              onChange={(e) => {
                setContent(e.target.value);
                if (error) setError(null);
              }}
              rows={4}
              maxLength={1200}
              placeholder={activeHint}
              className="w-full resize-none rounded-xl border px-2.5 py-2 text-[11.5px] leading-relaxed focus:outline-none"
              style={{
                background: 'var(--surface-subtle)',
                borderColor: 'var(--border-divider)',
                color: 'var(--text-primary)',
              }}
            />
            <div
              className="flex items-center justify-between px-0.5 text-[10px]"
              style={{ color: 'var(--text-muted)' }}
            >
              <span>最少输入 4 个字</span>
              <span className="tabular-nums">{trimmedLen} / 1200</span>
            </div>
          </div>

          <input
            type="text"
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            maxLength={120}
            placeholder="联系方式（QQ / 微信 / 邮箱，选填）"
            className="w-full rounded-xl border px-2.5 py-1.5 text-[11.5px] focus:outline-none"
            style={{
              background: 'var(--surface-subtle)',
              borderColor: 'var(--border-divider)',
              color: 'var(--text-primary)',
            }}
          />

          <label
            className="flex cursor-pointer items-start gap-2 rounded-xl px-2.5 py-2 text-[10.5px]"
            style={{ background: 'var(--surface-subtle)', color: 'var(--text-secondary)' }}
          >
            <input
              type="checkbox"
              checked={includeEnv}
              onChange={(e) => setIncludeEnv(e.target.checked)}
              className="mt-0.5 cursor-pointer accent-[var(--accent)]"
            />
            <span className="leading-snug">
              附带版本号与系统类型（仅用于排查问题，不含任何本地文件或个人数据）
            </span>
          </label>

          {error ? (
            <p
              className="rounded-xl px-2.5 py-1.5 text-[11px]"
              style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
            >
              {error}
            </p>
          ) : null}

          <div className="flex items-center justify-between gap-2 pt-1">
            <span
              className="inline-flex min-w-0 items-center gap-1 truncate text-[10px]"
              style={{ color: 'var(--text-muted)' }}
            >
              <ShieldCheck className="h-3 w-3 shrink-0" />
              <span className="truncate">仅主动提交时联网</span>
            </span>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="fluent-pill cursor-pointer rounded-lg px-2.5 py-1.5 text-[11px] font-medium disabled:opacity-45"
                style={{ color: 'var(--text-secondary)' }}
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!canSubmit}
                className="fluent-pill inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-[12px] font-bold shadow-md transition-all disabled:cursor-not-allowed disabled:opacity-65"
                style={{
                  background: 'var(--accent)',
                  color: 'var(--on-accent)',
                  boxShadow: '0 6px 18px -4px color-mix(in srgb, var(--accent) 55%, transparent)',
                }}
              >
                {submitting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>{submitting ? '提交中…' : '提交反馈'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
