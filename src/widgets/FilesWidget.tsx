import { FileText, Folder } from 'lucide-react';
import { memo, useCallback, useEffect, useState } from 'react';

import { fsBridge } from '@/bridge/fsBridge';
import { toBridgeError } from '@/bridge/runtime';
import { storageBridge } from '@/bridge/storageBridge';
import type { WidgetComponentProps } from '@/types/widget';
import { startCrossAppDrag } from '@/utils/dragTransferBus';
import { useWidgetSettings } from './useWidgetSettings';

interface StoredShelfItem {
  id: string;
  groupId: string;
  name: string;
  path: string;
  isDir: boolean;
}

interface StoredShelfGroup {
  id: string;
  name: string;
}

interface StoredShelfData {
  version: 1;
  activeGroupId: string;
  groups?: StoredShelfGroup[];
  items: StoredShelfItem[];
}

const SHELF_MODULE_ID = 'file-shelf';
const EMPTY_SHELF: StoredShelfData = { version: 1, activeGroupId: 'inbox', groups: [], items: [] };

export const FilesWidget = memo(function FilesWidget({
  mode,
  size,
  instanceConfig,
  acquireDragLock,
  notify,
}: WidgetComponentProps) {
  const { values } = useWidgetSettings('files', instanceConfig);
  const rawGroupId =
    typeof values.groupId === 'string' && values.groupId
      ? values.groupId
      : values.scope === 'all'
        ? '__all__'
        : '__active__';
  const configuredMax = typeof values.maxItems === 'number' ? values.maxItems : 6;
  const configuredCols = values.columns === '2' ? 2 : 3;

  const [items, setItems] = useState<StoredShelfItem[]>([]);
  const [groupLabel, setGroupLabel] = useState<string | null>(null);
  const [icons, setIcons] = useState<Record<string, string>>({});

  const reload = useCallback(async () => {
    const loaded = await storageBridge.loadModule<StoredShelfData>(SHELF_MODULE_ID, EMPTY_SHELF);
    if (loaded.status === 'loaded' || loaded.status === 'empty') {
      const all = Array.isArray(loaded.data?.items) ? loaded.data.items : [];
      const groups = Array.isArray(loaded.data?.groups) ? loaded.data.groups : [];
      const activeGroup = loaded.data?.activeGroupId;

      let pickedSource: StoredShelfItem[];
      if (rawGroupId === '__all__') {
        pickedSource = all;
        setGroupLabel(null);
      } else if (rawGroupId === '__active__') {
        const inActive = activeGroup ? all.filter((i) => i.groupId === activeGroup) : all;
        pickedSource = inActive.length > 0 ? inActive : all;
        setGroupLabel(null);
      } else {
        pickedSource = all.filter((i) => i.groupId === rawGroupId);
        const matchedGroup = groups.find((g) => g.id === rawGroupId);
        setGroupLabel(matchedGroup?.name ?? null);
      }

      const picked = pickedSource.slice(0, Math.max(configuredMax, 12));
      setItems(picked);

      if (picked.length > 0) {
        const fetched = await fsBridge.getIcons(picked.map((i) => i.path)).catch(() => ({}));
        if (Object.keys(fetched).length > 0) {
          setIcons((prev) => ({ ...prev, ...fetched }));
        }
      }
    }
  }, [configuredMax, rawGroupId]);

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

  const limit = size === 'half' && mode !== 'desktop' ? Math.min(configuredMax, 4) : configuredMax;
  const cols =
    (size === 'half' && mode !== 'desktop') || configuredCols === 2 ? 'grid-cols-2' : 'grid-cols-3';
  const shown = items.slice(0, limit);

  if (shown.length === 0) {
    return (
      <div
        className="flex flex-1 items-center justify-center rounded-lg py-3 text-[11px]"
        style={{ color: 'var(--text-muted)' }}
      >
        {groupLabel ? `分组「${groupLabel}」暂无文件` : '拖入文件到收纳盒后将在此快捷展示'}
      </div>
    );
  }

  return (
    <div className={`grid gap-1.5 ${cols}`}>
      {shown.map((item) => {
        const iconUrl = Object.hasOwn(icons, item.path) ? icons[item.path] : undefined;
        const canDragOut = mode === 'dashboard';
        return (
          <button
            key={item.id}
            type="button"
            onPointerDown={
              canDragOut
                ? (e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                    e.preventDefault();
                    startCrossAppDrag({
                      payload: {
                        kind: 'file',
                        sourceApp: 'file-shelf',
                        title: item.name,
                        value: item.path,
                        meta: { isDir: item.isDir },
                      },
                      pointerId: e.pointerId,
                      startX: e.clientX,
                      startY: e.clientY,
                      acquireDragLock,
                      onClickFallback: () => void handleOpen(item),
                    });
                  }
                : undefined
            }
            onClick={canDragOut ? undefined : () => void handleOpen(item)}
            title={`打开 ${item.name}${canDragOut ? ' · 拖动可生成快捷指令或待办' : ''}\n${item.path}`}
            className="fluent-pill flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-left select-none"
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
