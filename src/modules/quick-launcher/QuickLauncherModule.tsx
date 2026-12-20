import { AlertTriangle, Plus, RotateCcw, Search, X, Zap } from 'lucide-react';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';

import type { DockModuleProps } from '@/types/module';
import { usePointerGridSort } from '@/utils/usePointerGridSort';
import { ActionEditor } from './components/ActionEditor';
import { ActionTile } from './components/ActionTile';
import { useLauncherStore } from './store/useLauncherStore';
import type { LauncherFilter, QuickActionDraft, QuickActionItem } from './types';

const FILTER_OPTIONS: readonly { id: LauncherFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'system', label: '系统' },
  { id: 'url', label: '网页' },
  { id: 'app', label: '应用' },
];

export const QuickLauncherModule = memo(function QuickLauncherModule({ host }: DockModuleProps) {
  const { items, filter, searchQuery, lastExecutedId, readOnlyError, lastFeedback, hydrated } =
    useLauncherStore(
      useShallow((s) => ({
        items: s.items,
        filter: s.filter,
        searchQuery: s.searchQuery,
        lastExecutedId: s.lastExecutedId,
        readOnlyError: s.readOnlyError,
        lastFeedback: s.lastFeedback,
        hydrated: s.hydrated,
      })),
    );

  const {
    init,
    addAction,
    updateAction,
    removeAction,
    reorderActions,
    togglePin,
    restorePresets,
    executeAction,
    setFilter,
    setSearchQuery,
  } = useLauncherStore(
    useShallow((s) => ({
      init: s.init,
      addAction: s.addAction,
      updateAction: s.updateAction,
      removeAction: s.removeAction,
      reorderActions: s.reorderActions,
      togglePin: s.togglePin,
      restorePresets: s.restorePresets,
      executeAction: s.executeAction,
      setFilter: s.setFilter,
      setSearchQuery: s.setSearchQuery,
    })),
  );

  const [editorMode, setEditorMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editingItem, setEditingItem] = useState<QuickActionItem | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastFeedbackIdRef = useRef<number>(0);
  const { isHorizontal, notify, acquireDragLock } = host;
  const deferredSearchQuery = useDeferredValue(searchQuery);

  const sortEnabled = !searchQuery.trim() && filter === 'all';
  const { draggingId, hoverTargetId, hoverPlacement, ghostPos, startSortPointer } =
    usePointerGridSort<string>({
      containerRef: scrollRef,
      acquireDragLock,
      disabled: !sortEnabled,
      onDrop: (fromId, toId, placement) => {
        void reorderActions(fromId, toId, placement);
      },
      onClickItem: (id) => {
        const target = items.find((it) => it.id === id);
        if (target) {
          void executeAction(target);
        }
      },
    });

  const draggingItem = draggingId ? items.find((it) => it.id === draggingId) : null;

  useEffect(() => {
    if (!hydrated) {
      void init();
    }
  }, [hydrated, init]);

  useEffect(() => {
    if (!lastFeedback || lastFeedback.id === lastFeedbackIdRef.current) {
      return;
    }
    lastFeedbackIdRef.current = lastFeedback.id;
    notify(lastFeedback.message, lastFeedback.tone);
  }, [lastFeedback, notify]);

  const visibleItems = useMemo(() => {
    const keyword = deferredSearchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (filter !== 'all' && item.kind !== filter) {
        return false;
      }
      if (!keyword) {
        return true;
      }
      return (
        item.name.toLowerCase().includes(keyword) ||
        item.subtitle.toLowerCase().includes(keyword) ||
        item.target.toLowerCase().includes(keyword)
      );
    });
  }, [items, filter, deferredSearchQuery]);

  const handleOpenCreate = useCallback(() => {
    setEditingItem(null);
    setEditorMode((prev) => (prev === 'create' ? 'closed' : 'create'));
  }, []);

  const handleOpenEdit = useCallback((item: QuickActionItem) => {
    setEditingItem(item);
    setEditorMode('edit');
  }, []);

  const handleCloseEditor = useCallback(() => {
    setEditorMode('closed');
    setEditingItem(null);
  }, []);

  const handleSaveEditor = useCallback(
    async (draft: QuickActionDraft) => {
      const ok =
        editorMode === 'edit' && editingItem
          ? await updateAction(editingItem.id, draft)
          : await addAction(draft);
      if (ok) {
        setEditorMode('closed');
        setEditingItem(null);
      }
      return ok;
    },
    [addAction, editingItem, editorMode, updateAction],
  );

  const handleRun = useCallback(
    (item: QuickActionItem) => {
      void executeAction(item);
    },
    [executeAction],
  );

  const handleTogglePin = useCallback(
    (id: string) => {
      void togglePin(id);
    },
    [togglePin],
  );

  const handleRemove = useCallback(
    (id: string) => {
      void removeAction(id);
    },
    [removeAction],
  );

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2.5">
      {readOnlyError ? (
        <div
          className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs"
          style={{
            background: 'var(--danger-soft)',
            borderColor: 'var(--danger)',
            color: 'var(--danger)',
          }}
        >
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{readOnlyError}（只读保护）</span>
          </span>
          <button
            type="button"
            onClick={() => void init(true)}
            className="fluent-pill inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium"
            style={{ background: 'var(--surface-card)', color: 'var(--text-primary)' }}
          >
            <RotateCcw className="h-3 w-3" />
            重试
          </button>
        </div>
      ) : null}

      <div className="flex items-center gap-1.5">
        <div
          className="no-scrollbar flex shrink-0 items-center gap-0.5 overflow-x-auto rounded-xl p-0.5"
          style={{ background: 'var(--surface-subtle)' }}
        >
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className="fluent-pill shrink-0 cursor-pointer rounded-lg px-2 py-1 text-[11px] font-medium"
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
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="relative flex min-w-0 flex-1 items-center">
          <Search
            className="pointer-events-none absolute left-2.5 h-3.5 w-3.5"
            style={{ color: 'var(--text-muted)' }}
          />
          <input
            type="text"
            aria-label="搜索快捷指令"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索…"
            className="w-full rounded-xl py-1.5 pr-6 pl-7.5 text-xs focus:outline-none"
            style={{
              background: 'var(--surface-input)',
              border: '1px solid var(--border-card)',
              color: 'var(--text-primary)',
            }}
          />
          {searchQuery ? (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setSearchQuery('')}
              title="清空搜索"
              className="fluent-icon-btn absolute right-1 cursor-pointer rounded-md p-0.5"
            >
              <X className="h-3 w-3" />
            </button>
          ) : null}
        </div>

        <button
          type="button"
          aria-label="新建快捷指令"
          title="新建快捷指令"
          onClick={handleOpenCreate}
          className="fluent-pill inline-flex h-7.5 w-7.5 shrink-0 cursor-pointer items-center justify-center rounded-xl text-white"
          style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {editorMode !== 'closed' ? (
        <ActionEditor
          key={editingItem?.id ?? 'create'}
          initialItem={editorMode === 'edit' ? editingItem : null}
          onSave={handleSaveEditor}
          onCancel={handleCloseEditor}
        />
      ) : null}

      <div ref={scrollRef} className="desk-scroll min-h-0 flex-1 overflow-y-auto pr-0.5">
        {visibleItems.length === 0 ? (
          <div
            className={`flex h-full flex-col items-center justify-center rounded-2xl border border-dashed px-6 text-center ${
              isHorizontal ? 'min-h-32' : 'min-h-48'
            }`}
            style={{
              borderColor: 'var(--border-card)',
              background: 'var(--surface-subtle)',
            }}
          >
            <div
              className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Zap className="h-5 w-5" />
            </div>
            <p className="text-[13px] font-semibold">
              {searchQuery || filter !== 'all' ? '没有匹配的快捷指令' : '还没有快捷指令'}
            </p>
            <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {searchQuery || filter !== 'all'
                ? '试试清空搜索词或切换分类'
                : '点右上角 + 号添加常用网页、程序路径或系统指令'}
            </p>
          </div>
        ) : (
          <div className={`grid gap-2 pb-1 ${isHorizontal ? 'grid-cols-3' : 'grid-cols-2'}`}>
            {visibleItems.map((item) => (
              <ActionTile
                key={item.id}
                item={item}
                justExecuted={lastExecutedId === item.id}
                sortEnabled={sortEnabled}
                dragging={draggingId === item.id}
                dropHighlight={
                  hoverTargetId === item.id && draggingId !== item.id ? hoverPlacement : null
                }
                onDragPointerDown={startSortPointer(item.id)}
                onRun={handleRun}
                onEdit={handleOpenEdit}
                onTogglePin={handleTogglePin}
                onRemove={handleRemove}
              />
            ))}
          </div>
        )}
      </div>

      <footer
        className="flex items-center justify-between pt-2 text-[11px]"
        style={{
          borderTop: '1px solid var(--border-divider)',
          color: 'var(--text-muted)',
        }}
      >
        <span>点击即启动 · 拖动卡片可排序 · 共 {items.length} 项</span>
        <button
          type="button"
          onClick={() => void restorePresets()}
          title="补全被移除的内置系统快捷指令（不影响自定义项）"
          className="fluent-icon-btn inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px]"
        >
          <RotateCcw className="h-3 w-3" />
          恢复预设
        </button>
      </footer>
      {draggingItem && ghostPos
        ? createPortal(
            <div
              className="pointer-events-none fixed z-50 flex max-w-[180px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 shadow-lg backdrop-blur-md"
              style={{
                left: Math.max(12, Math.min(window.innerWidth - 186, ghostPos.x - 48)),
                top: Math.max(12, Math.min(window.innerHeight - 44, ghostPos.y - 16)),
                background: 'var(--surface-panel-solid)',
                borderColor: 'var(--accent-ring)',
                color: 'var(--text-primary)',
              }}
            >
              <Zap className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
              <span className="truncate text-[11.5px] font-semibold">{draggingItem.name}</span>
            </div>,
            document.body,
          )
        : null}
    </section>
  );
});
