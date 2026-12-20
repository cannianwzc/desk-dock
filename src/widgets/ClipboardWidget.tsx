import { Copy, Image as ImageIcon, Link2 } from 'lucide-react';
import { memo, useCallback, useEffect, useState } from 'react';

import { clipboardBridge } from '@/bridge/clipboardBridge';
import { toBridgeError } from '@/bridge/runtime';
import { storageBridge } from '@/bridge/storageBridge';
import type { WidgetComponentProps } from '@/types/widget';
import { startCrossAppDrag } from '@/utils/dragTransferBus';
import { useWidgetSettings } from './useWidgetSettings';

interface StoredClipEntry {
  id: string;
  kind?: 'text' | 'image';
  text: string;
  imagePath?: string;
  imageWidth?: number;
  imageHeight?: number;
  pinned?: boolean;
  isUrl?: boolean;
}

interface StoredClipboardData {
  version: 1;
  entries: StoredClipEntry[];
}

const CLIPBOARD_MODULE_ID = 'clipboard-history';
const EMPTY_CLIP: StoredClipboardData = { version: 1, entries: [] };

export const ClipboardWidget = memo(function ClipboardWidget({
  mode,
  size,
  instanceConfig,
  acquireDragLock,
  notify,
}: WidgetComponentProps) {
  const { values } = useWidgetSettings('clipboard', instanceConfig);
  const kindFilter =
    values.kindFilter === 'text' || values.kindFilter === 'image' || values.kindFilter === 'pinned'
      ? values.kindFilter
      : 'all';
  const clickAction = values.clickAction === 'copy' ? 'copy' : 'paste';
  const showImages = values.showImages !== false;
  const configuredMax = typeof values.maxItems === 'number' ? values.maxItems : 5;

  const [entries, setEntries] = useState<StoredClipEntry[]>([]);

  const reload = useCallback(async () => {
    const loaded = await storageBridge.loadModule<StoredClipboardData>(
      CLIPBOARD_MODULE_ID,
      EMPTY_CLIP,
    );
    if (loaded.status === 'loaded' || loaded.status === 'empty') {
      const list = Array.isArray(loaded.data?.entries) ? loaded.data.entries : [];
      setEntries(list);
    }
  }, []);

  useEffect(() => {
    void reload();
    let disposed = false;
    let unlistenStorage: (() => void) | undefined;
    void storageBridge
      .onModuleUpdated(CLIPBOARD_MODULE_ID, () => {
        if (!disposed) {
          void reload();
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlistenStorage = fn;
      });
    return () => {
      disposed = true;
      unlistenStorage?.();
    };
  }, [reload]);

  const handlePaste = async (entry: StoredClipEntry) => {
    try {
      const isImage = entry.kind === 'image';
      const pasted =
        isImage && entry.imagePath
          ? await clipboardBridge.pasteImage(entry.imagePath)
          : await clipboardBridge.pasteText(entry.text);
      notify(pasted ? '已直接粘贴到当前窗口' : '已复制到剪贴板，可按 Ctrl+V 粘贴', 'success');
    } catch (err) {
      notify(toBridgeError(err, '粘贴失败').message, 'error');
    }
  };

  const handleCopy = async (entry: StoredClipEntry) => {
    try {
      if (entry.kind === 'image' && entry.imagePath) {
        await clipboardBridge.writeImage(entry.imagePath);
      } else {
        await clipboardBridge.writeText(entry.text);
      }
      notify('已复制到系统剪贴板', 'success');
    } catch (err) {
      notify(toBridgeError(err, '复制失败').message, 'error');
    }
  };

  const limit = size === 'half' && mode !== 'desktop' ? Math.min(configuredMax, 3) : configuredMax;
  const visibleEntries = entries.filter((entry) => {
    if (!showImages && entry.kind === 'image') return false;
    if (kindFilter === 'text' && entry.kind === 'image') return false;
    if (kindFilter === 'image' && entry.kind !== 'image') return false;
    if (kindFilter === 'pinned' && !entry.pinned) return false;
    return true;
  });
  const shown = visibleEntries.slice(0, limit);

  if (shown.length === 0) {
    return (
      <div
        className="flex flex-1 items-center justify-center rounded-lg py-3 text-[11px]"
        style={{ color: 'var(--text-muted)' }}
      >
        复制文字或截图后将自动出现在这里
      </div>
    );
  }

  return (
    <div className="space-y-1">
      {shown.map((entry) => {
        const isImage = entry.kind === 'image';
        const preview = isImage
          ? `截图 ${entry.imageWidth && entry.imageHeight ? `${entry.imageWidth}×${entry.imageHeight}` : ''}`
          : entry.text.slice(0, 120).replace(/\s+/g, ' ');
        const runClick = () => {
          void (clickAction === 'copy' ? handleCopy(entry) : handlePaste(entry));
        };
        const isUrlEntry = Boolean(entry.isUrl || /^https?:\/\/\S+$/i.test(entry.text.trim()));
        const canDragOut = mode === 'dashboard' && !isImage && entry.text.trim().length > 0;
        return (
          <div
            key={entry.id}
            role="button"
            tabIndex={0}
            onPointerDown={
              canDragOut
                ? (e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                    e.preventDefault();
                    startCrossAppDrag({
                      payload: {
                        kind: isUrlEntry ? 'url' : 'text',
                        sourceApp: 'clipboard-history',
                        title: preview.slice(0, 32),
                        value: entry.text,
                      },
                      pointerId: e.pointerId,
                      startX: e.clientX,
                      startY: e.clientY,
                      acquireDragLock,
                      onClickFallback: runClick,
                    });
                  }
                : undefined
            }
            onClick={canDragOut ? undefined : runClick}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                runClick();
              }
            }}
            title={
              canDragOut
                ? `${clickAction === 'copy' ? '点击复制' : '点击直接粘贴'} · 拖动可投递到待办/快捷指令`
                : clickAction === 'copy'
                  ? '点击复制到剪贴板'
                  : '点击直接粘贴到当前窗口'
            }
            className="group flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 transition-colors select-none hover:bg-[var(--accent-soft)]"
            style={{ background: 'var(--surface-subtle)' }}
          >
            {isImage ? (
              <ImageIcon className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
            ) : entry.isUrl ? (
              <Link2 className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
            ) : null}
            <span className="min-w-0 flex-1 truncate text-[11.5px]">{preview}</span>
            <button
              type="button"
              aria-label="仅复制"
              title="仅复制"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                void handleCopy(entry);
              }}
              className="fluent-fade-actions fluent-icon-btn shrink-0 cursor-pointer rounded-md p-1"
            >
              <Copy className="h-3 w-3" />
            </button>
          </div>
        );
      })}
    </div>
  );
});
