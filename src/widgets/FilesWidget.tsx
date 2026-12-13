import { FileText, Folder } from 'lucide-react';
import { memo, useCallback, useEffect, useState } from 'react';

import { fsBridge } from '@/bridge/fsBridge';
import { toBridgeError } from '@/bridge/runtime';
import { storageBridge } from '@/bridge/storageBridge';
import type { WidgetComponentProps } from '@/types/widget';

interface StoredShelfItem {
  id: string;
  groupId: string;
  name: string;
  path: string;
  isDir: boolean;
}

interface StoredShelfData {
  version: 1;
  activeGroupId: string;
  items: StoredShelfItem[];
}

const SHELF_MODULE_ID = 'file-shelf';
const EMPTY_SHELF: StoredShelfData = { version: 1, activeGroupId: 'inbox', items: [] };

export const FilesWidget = memo(function FilesWidget({ mode, size, notify }: WidgetComponentProps) {
  const [items, setItems] = useState<StoredShelfItem[]>([]);
  const [icons, setIcons] = useState<Record<string, string>>({});

  const reload = useCallback(async () => {
    const loaded = await storageBridge.loadModule<StoredShelfData>(SHELF_MODULE_ID, EMPTY_SHELF);
    if (loaded.status === 'loaded' || loaded.status === 'empty') {
      const all = Array.isArray(loaded.data?.items) ? loaded.data.items : [];
      const activeGroup = loaded.data?.activeGroupId;
      const inActive = activeGroup ? all.filter((i) => i.groupId === activeGroup) : all;
      const picked = (inActive.length > 0 ? inActive : all).slice(0, 6);
      setItems(picked);

      if (picked.length > 0) {
        const fetched = await fsBridge.getIcons(picked.map((i) => i.path)).catch(() => ({}));
        if (Object.keys(fetched).length > 0) {
          setIcons((prev) => ({ ...prev, ...fetched }));
        }
      }
    }
  }, []);

  useEffect(() => {
    void reload();
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void storageBridge
      .onModuleUpdated(SHELF_MODULE_ID, () => {
        if (!disposed) {
          void reload();
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [reload]);

  const handleOpen = async (item: StoredShelfItem) => {
    try {
      await fsBridge.openPath(item.path);
    } catch (err) {
      notify(toBridgeError(err, `无法打开「${item.name}」`).message, 'error');
    }
  };

  const limit = mode === 'desktop' ? 6 : size === 'full' ? 6 : 4;
  const cols = mode === 'desktop' || size === 'full' ? 'grid-cols-3' : 'grid-cols-2';
  const shown = items.slice(0, limit);

  if (shown.length === 0) {
    return (
      <div
        className="flex flex-1 items-center justify-center rounded-lg py-3 text-[11px]"
        style={{ color: 'var(--text-muted)' }}
      >
        拖入文件到收纳盒后将在此快捷展示
      </div>
    );
  }

  return (
    <div className={`grid gap-1.5 ${cols}`}>
      {shown.map((item) => {
        const iconUrl = Object.hasOwn(icons, item.path) ? icons[item.path] : undefined;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => void handleOpen(item)}
            title={`打开 ${item.name}\n${item.path}`}
            className="fluent-pill flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-left"
            style={{
              background: 'var(--surface-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {iconUrl ? (
              <img src={iconUrl} alt="" className="h-4 w-4 shrink-0 object-contain" />
            ) : item.isDir ? (
              <Folder className="h-4 w-4 shrink-0" style={{ color: 'var(--warning)' }} />
            ) : (
              <FileText className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
            )}
            <span className="min-w-0 flex-1 truncate text-[11px] font-medium">{item.name}</span>
          </button>
        );
      })}
    </div>
  );
});
