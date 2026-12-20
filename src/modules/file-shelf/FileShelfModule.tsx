import {
  AlertTriangle,
  FileText,
  Folder,
  FolderPlus,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  memo,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';

import type { DockModuleProps } from '@/types/module';
import { DropOverlay } from './components/DropOverlay';
import { GroupTabs } from './components/GroupTabs';
import { SearchBar } from './components/SearchBar';
import { ShelfItemCard } from './components/ShelfItemCard';
import { useShelfStore } from './store/useShelfStore';
import type { ShelfItem } from './types';

interface ActiveCardDrag {
  item: ShelfItem;
  initialX: number;
  initialY: number;
  targetItemId: string | null;
  insertSide: 'before' | 'after' | null;
  targetGroupId: string | null;
}

interface CachedCardRect {
  id: string;
  idx: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  cx: number;
  cy: number;
}

interface CachedGroupTabRect {
  id: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export const FileShelfModule = memo(function FileShelfModule({ host }: DockModuleProps) {
  const {
    groups,
    items,
    activeGroupId,
    searchQuery,
    viewMode,
    iconMap,
    missingItemIds,
    readOnlyError,
    lastFeedback,
    hydrated,
  } = useShelfStore(
    useShallow((s) => ({
      groups: s.groups,
      items: s.items,
      activeGroupId: s.activeGroupId,
      searchQuery: s.searchQuery,
      viewMode: s.viewMode,
      iconMap: s.iconMap,
      missingItemIds: s.missingItemIds,
      readOnlyError: s.readOnlyError,
      lastFeedback: s.lastFeedback,
      hydrated: s.hydrated,
    })),
  );

  const {
    init,
    setActiveGroup,
    setSearchQuery,
    setViewMode,
    addGroup,
    removeGroup,
    reorderItem,
    moveItemToGroup,
    removeItem,
    clearActiveGroup,
    openItem,
    revealItem,
    copyPath,
    subscribeNativeDrop,
  } = useShelfStore(
    useShallow((s) => ({
      init: s.init,
      setActiveGroup: s.setActiveGroup,
      setSearchQuery: s.setSearchQuery,
      setViewMode: s.setViewMode,
      addGroup: s.addGroup,
      removeGroup: s.removeGroup,
      reorderItem: s.reorderItem,
      moveItemToGroup: s.moveItemToGroup,
      removeItem: s.removeItem,
      clearActiveGroup: s.clearActiveGroup,
      openItem: s.openItem,
      revealItem: s.revealItem,
      copyPath: s.copyPath,
      subscribeNativeDrop: s.subscribeNativeDrop,
    })),
  );

  const [draggingOver, setDraggingOver] = useState(false);
  const [cardDrag, setCardDrag] = useState<ActiveCardDrag | null>(null);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const groupScrollRef = useRef<HTMLDivElement | null>(null);
  const ghostElRef = useRef<HTMLDivElement | null>(null);
  const activeCardDragCleanupRef = useRef<(() => void) | null>(null);
  const lastFeedbackIdRef = useRef<number>(0);
  const { isHorizontal, isVisible, acquireDragLock, notify } = host;
  const isVisibleRef = useRef(isVisible);
  isVisibleRef.current = isVisible;

  const deferredSearchQuery = useDeferredValue(searchQuery);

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

  useEffect(() => {
    return () => {
      activeCardDragCleanupRef.current?.();
      activeCardDragCleanupRef.current = null;
    };
  }, []);

  useEffect(() => {
    let active = true;
    let releaseNativeDropLock: (() => void) | null = null;
    let unlisten: (() => void) | undefined;

    const updateDropState = (dragging: boolean) => {
      setDraggingOver(dragging);
      if (dragging && !releaseNativeDropLock) {
        releaseNativeDropLock = acquireDragLock();
      } else if (!dragging && releaseNativeDropLock) {
        releaseNativeDropLock();
        releaseNativeDropLock = null;
      }
    };

    void subscribeNativeDrop(updateDropState, () => active && isVisibleRef.current).then((fn) => {
      if (!active) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    return () => {
      active = false;
      unlisten?.();
      releaseNativeDropLock?.();
      releaseNativeDropLock = null;
    };
  }, [subscribeNativeDrop, acquireDragLock]);

  const itemCounts = useMemo(() => {
    const counts = Object.create(null) as Record<string, number>;
    for (const item of items) {
      counts[item.groupId] = (counts[item.groupId] ?? 0) + 1;
    }
    return counts;
  }, [items]);

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === activeGroupId) ?? groups[0],
    [groups, activeGroupId],
  );

  const targetGroupName = useMemo(() => {
    if (!cardDrag?.targetGroupId) return null;
    return groups.find((g) => g.id === cardDrag.targetGroupId)?.name ?? null;
  }, [cardDrag?.targetGroupId, groups]);

  const visibleItems = useMemo(() => {
    const keyword = deferredSearchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (item.groupId !== activeGroupId) {
        return false;
      }
      if (!keyword) {
        return true;
      }
      return item.name.toLowerCase().includes(keyword) || item.path.toLowerCase().includes(keyword);
    });
  }, [items, activeGroupId, deferredSearchQuery]);

  const handleSelectGroup = useCallback(
    (id: string) => {
      void setActiveGroup(id);
    },
    [setActiveGroup],
  );

  const handleViewModeChange = useCallback(
    (mode: 'grid' | 'list') => {
      void setViewMode(mode);
    },
    [setViewMode],
  );

  const handleOpenItem = useCallback(
    (target: ShelfItem) => {
      void openItem(target);
    },
    [openItem],
  );

  const handleRevealItem = useCallback(
    (target: ShelfItem) => {
      void revealItem(target);
    },
    [revealItem],
  );

  const handleRemoveItem = useCallback(
    (id: string) => {
      void removeItem(id);
    },
    [removeItem],
  );

  const handleStartCardDrag = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, item: ShelfItem) => {
      if (e.button !== 0) {
        return;
      }
      if ((e.target as HTMLElement).closest('[data-card-action="true"]')) {
        return;
      }

      activeCardDragCleanupRef.current?.();

      const startX = e.clientX;
      const startY = e.clientY;
      const currentViewMode = viewMode;
      let moved = false;
      let finished = false;
      let latestX = startX;
      let latestY = startY;
      let pointerDirty = false;
      let latestTargetItemId: string | null = null;
      let latestInsertSide: 'before' | 'after' | null = null;
      let latestTargetGroupId: string | null = null;
      let frameRaf: number | null = null;
      let releaseLock: (() => void) | null = null;

      // 拖拽启动时一次性快照所有几何坐标，帧循环中零 querySelectorAll / 零 getBoundingClientRect
      let winW = window.innerWidth;
      let winH = window.innerHeight;
      let listRect: DOMRect | null = null;
      let groupRect: DOMRect | null = null;
      let fromIndex = -1;
      let cachedCards: CachedCardRect[] = [];
      let cachedGroupTabs: CachedGroupTabRect[] = [];

      const snapshotGeometry = () => {
        winW = window.innerWidth;
        winH = window.innerHeight;
        const listEl = listScrollRef.current;
        const groupEl = groupScrollRef.current;
        listRect = listEl ? listEl.getBoundingClientRect() : null;
        groupRect = groupEl ? groupEl.getBoundingClientRect() : null;

        cachedCards = [];
        fromIndex = -1;
        if (listEl) {
          const cardEls = listEl.querySelectorAll<HTMLElement>('[data-shelf-item-id]');
          cardEls.forEach((el, idx) => {
            const id = el.dataset.shelfItemId;
            if (!id) return;
            if (id === item.id) {
              fromIndex = idx;
              return;
            }
            const r = el.getBoundingClientRect();
            cachedCards.push({
              id,
              idx,
              left: r.left,
              right: r.right,
              top: r.top,
              bottom: r.bottom,
              cx: r.left + r.width / 2,
              cy: r.top + r.height / 2,
            });
          });
        }

        cachedGroupTabs = [];
        if (groupEl) {
          const tabEls = groupEl.querySelectorAll<HTMLElement>('[data-group-tab-id]');
          tabEls.forEach((el) => {
            const id = el.dataset.groupTabId;
            if (!id || id === item.groupId) return;
            const r = el.getBoundingClientRect();
            cachedGroupTabs.push({
              id,
              left: r.left,
              right: r.right,
              top: r.top,
              bottom: r.bottom,
            });
          });
        }
      };

      const evaluateHitTarget = (x: number, y: number) => {
        let nextTargetGroupId: string | null = null;
        if (
          groupRect &&
          x >= groupRect.left &&
          x <= groupRect.right &&
          y >= groupRect.top - 4 &&
          y <= groupRect.bottom + 4
        ) {
          for (const tab of cachedGroupTabs) {
            if (x >= tab.left && x <= tab.right && y >= tab.top - 4 && y <= tab.bottom + 4) {
              nextTargetGroupId = tab.id;
              break;
            }
          }
        }

        let nextTargetItemId: string | null = null;
        let nextInsertSide: 'before' | 'after' | null = null;

        if (!nextTargetGroupId && listRect && cachedCards.length > 0) {
          const groupBottom = groupRect?.bottom ?? 0;
          const insideListBand =
            x >= listRect.left - 24 &&
            x <= listRect.right + 24 &&
            y >= Math.max(groupBottom + 4, listRect.top - 52) &&
            y <= winH + 80;

          if (insideListBand) {
            const lastCard = cachedCards[cachedCards.length - 1];
            if (y > listRect.bottom && lastCard) {
              nextTargetItemId = lastCard.id;
              nextInsertSide = 'after';
            } else {
              let best: CachedCardRect | null = null;
              let bestDistSq = Number.POSITIVE_INFINITY;

              for (const entry of cachedCards) {
                const dx = x - entry.cx;
                const dy = y - entry.cy;
                const distSq = dx * dx + dy * dy;
                if (distSq < bestDistSq) {
                  bestDistSq = distSq;
                  best = entry;
                }
              }

              if (best) {
                nextTargetItemId = best.id;
                if (fromIndex !== -1 && best.idx === fromIndex - 1) {
                  nextInsertSide = 'before';
                } else if (fromIndex !== -1 && best.idx === fromIndex + 1) {
                  nextInsertSide = 'after';
                } else if (currentViewMode === 'grid') {
                  nextInsertSide = y > best.bottom + 18 || x >= best.cx ? 'after' : 'before';
                } else {
                  nextInsertSide = y >= best.cy ? 'after' : 'before';
                }
              }
            }
          }
        }

        if (
          nextTargetItemId !== latestTargetItemId ||
          nextInsertSide !== latestInsertSide ||
          nextTargetGroupId !== latestTargetGroupId
        ) {
          latestTargetItemId = nextTargetItemId;
          latestInsertSide = nextInsertSide;
          latestTargetGroupId = nextTargetGroupId;
          setCardDrag((prev) =>
            prev
              ? {
                  ...prev,
                  targetItemId: latestTargetItemId,
                  insertSide: latestInsertSide,
                  targetGroupId: latestTargetGroupId,
                }
              : {
                  item,
                  initialX: x,
                  initialY: y,
                  targetItemId: latestTargetItemId,
                  insertSide: latestInsertSide,
                  targetGroupId: latestTargetGroupId,
                },
          );
        }
      };

      const tickDragFrame = () => {
        if (!moved || finished) {
          frameRaf = null;
          return;
        }

        const x = latestX;
        const y = latestY;
        const ghost = ghostElRef.current;
        if (ghost) {
          const clampedX = Math.max(48, Math.min(winW - 52, x));
          const clampedY = Math.max(20, Math.min(winH - 20, y));
          ghost.style.transform = `translate3d(${clampedX}px, ${clampedY}px, 0) translate(-50%, -50%)`;
        }

        let scrolled = false;

        const listEl = listScrollRef.current;
        if (listEl && listRect && listEl.scrollHeight > listEl.clientHeight) {
          const zone = 72;
          const upCeiling = groupRect ? groupRect.bottom + 4 : listRect.top - 56;
          const beforeTop = listEl.scrollTop;

          if (y >= upCeiling && y <= listRect.top + zone) {
            const ratio = Math.min(1, Math.max(0, 1 - (y - listRect.top) / zone));
            listEl.scrollTop -= 5 + ratio * ratio * 19;
          } else if (y >= listRect.bottom - zone) {
            const ratio = Math.min(1, Math.max(0, 1 - (listRect.bottom - y) / zone));
            listEl.scrollTop += 5 + ratio * ratio * 19;
          }

          const deltaY = listEl.scrollTop - beforeTop;
          if (deltaY !== 0) {
            scrolled = true;
            for (const c of cachedCards) {
              c.top -= deltaY;
              c.bottom -= deltaY;
              c.cy -= deltaY;
            }
          }
        }

        const groupEl = groupScrollRef.current;
        if (groupEl && groupRect && groupEl.scrollWidth > groupEl.clientWidth) {
          const inY = y >= groupRect.top - 28 && y <= groupRect.bottom + 20;
          const zone = 68;
          const beforeLeft = groupEl.scrollLeft;

          if (inY && x <= groupRect.left + zone) {
            const ratio = Math.min(1, Math.max(0, 1 - (x - groupRect.left) / zone));
            groupEl.scrollLeft -= 5 + ratio * ratio * 13;
          } else if (inY && x >= groupRect.right - zone) {
            const ratio = Math.min(1, Math.max(0, 1 - (groupRect.right - x) / zone));
            groupEl.scrollLeft += 5 + ratio * ratio * 13;
          }

          const deltaX = groupEl.scrollLeft - beforeLeft;
          if (deltaX !== 0) {
            scrolled = true;
            for (const tab of cachedGroupTabs) {
              tab.left -= deltaX;
              tab.right -= deltaX;
            }
          }
        }

        if (pointerDirty || scrolled) {
          pointerDirty = false;
          evaluateHitTarget(x, y);
        }

        frameRaf = window.requestAnimationFrame(tickDragFrame);
      };

      const cleanupListeners = () => {
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
        window.removeEventListener('pointercancel', handleCancel);
        window.removeEventListener('blur', handleCancel);
        window.removeEventListener('keydown', handleKeyDown);
        if (frameRaf !== null) {
          window.cancelAnimationFrame(frameRaf);
          frameRaf = null;
        }
        activeCardDragCleanupRef.current = null;
      };

      const handleCancel = () => {
        if (finished) return;
        finished = true;
        cleanupListeners();
        setCardDrag(null);
        releaseLock?.();
        releaseLock = null;
      };

      const handleKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === 'Escape') {
          handleCancel();
        }
      };

      const handleMove = (moveEvent: PointerEvent) => {
        if (finished) return;
        if (moveEvent.buttons === 0) {
          handleUp();
          return;
        }

        latestX = moveEvent.clientX;
        latestY = moveEvent.clientY;
        const dx = latestX - startX;
        const dy = latestY - startY;
        if (!moved && dx * dx + dy * dy < 36) {
          return;
        }
        if (!moved) {
          moved = true;
          releaseLock = acquireDragLock();
          snapshotGeometry();
          setCardDrag({
            item,
            initialX: latestX,
            initialY: latestY,
            targetItemId: null,
            insertSide: null,
            targetGroupId: null,
          });
          pointerDirty = true;
          frameRaf = window.requestAnimationFrame(tickDragFrame);
          return;
        }

        pointerDirty = true;
      };

      const handleUp = () => {
        if (finished) return;
        finished = true;
        cleanupListeners();
        setCardDrag(null);
        releaseLock?.();
        releaseLock = null;

        if (!moved) {
          void openItem(item);
          return;
        }

        if (latestTargetGroupId) {
          void moveItemToGroup(item.id, latestTargetGroupId);
        } else if (latestTargetItemId) {
          void reorderItem(item.id, latestTargetItemId, latestInsertSide ?? 'before');
        }
      };

      activeCardDragCleanupRef.current = handleCancel;
      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      window.addEventListener('pointercancel', handleCancel);
      window.addEventListener('blur', handleCancel);
      window.addEventListener('keydown', handleKeyDown);
    },
    [acquireDragLock, moveItemToGroup, openItem, reorderItem, viewMode],
  );

  const anyDragging = cardDrag !== null;

  return (
    <section className="relative flex min-h-0 flex-1 flex-col gap-3">
      <DropOverlay visible={draggingOver} groupName={activeGroup?.name ?? '当前分组'} />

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

      <GroupTabs
        groups={groups}
        activeGroupId={activeGroupId}
        itemCounts={itemCounts}
        dropHighlightGroupId={cardDrag?.targetGroupId ?? null}
        scrollContainerRef={groupScrollRef}
        onAcquireDragLock={acquireDragLock}
        onSelect={handleSelectGroup}
        onAdd={addGroup}
        onRemove={removeGroup}
      />

      <SearchBar
        value={searchQuery}
        viewMode={viewMode}
        onChange={setSearchQuery}
        onViewModeChange={handleViewModeChange}
      />

      <div
        ref={listScrollRef}
        data-dragging={anyDragging ? 'true' : undefined}
        className="desk-scroll min-h-0 flex-1 overflow-y-auto pr-0.5"
      >
        {visibleItems.length === 0 ? (
          <div
            className={`flex h-full flex-col items-center justify-center rounded-2xl border border-dashed px-6 text-center transition-colors ${
              isHorizontal ? 'min-h-36' : 'min-h-60'
            }`}
            style={{
              borderColor: 'var(--border-card)',
              background: 'var(--surface-subtle)',
            }}
          >
            <div
              className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <FolderPlus className="h-5 w-5" />
            </div>
            <p className="text-[13px] font-semibold">
              {searchQuery ? '没有匹配的文件' : '将常用文件或文件夹拖到这里'}
            </p>
            <p
              className="mt-1.5 text-xs leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              {searchQuery
                ? '试试更换关键词，或切换到其他分组'
                : '拖到吸附边缘即可自动展开，松手即收纳'}
            </p>
          </div>
        ) : viewMode === 'grid' ? (
          <div className={`grid gap-2 pb-1 ${isHorizontal ? 'grid-cols-5' : 'grid-cols-3'}`}>
            {visibleItems.map((item) => (
              <ShelfItemCard
                key={item.id}
                item={item}
                viewMode="grid"
                iconDataUrl={Object.hasOwn(iconMap, item.path) ? iconMap[item.path] : undefined}
                missing={Boolean(Object.hasOwn(missingItemIds, item.id) && missingItemIds[item.id])}
                isDragging={cardDrag?.item.id === item.id}
                dropInsertSide={cardDrag?.targetItemId === item.id ? cardDrag.insertSide : null}
                onStartPointerDrag={handleStartCardDrag}
                onOpen={handleOpenItem}
                onReveal={handleRevealItem}
                onCopyPath={copyPath}
                onRemove={handleRemoveItem}
              />
            ))}
          </div>
        ) : (
          <div className="space-y-1.5 pb-1">
            {visibleItems.map((item) => (
              <ShelfItemCard
                key={item.id}
                item={item}
                viewMode="list"
                iconDataUrl={Object.hasOwn(iconMap, item.path) ? iconMap[item.path] : undefined}
                missing={Boolean(Object.hasOwn(missingItemIds, item.id) && missingItemIds[item.id])}
                isDragging={cardDrag?.item.id === item.id}
                dropInsertSide={cardDrag?.targetItemId === item.id ? cardDrag.insertSide : null}
                onStartPointerDrag={handleStartCardDrag}
                onOpen={handleOpenItem}
                onReveal={handleRevealItem}
                onCopyPath={copyPath}
                onRemove={handleRemoveItem}
              />
            ))}
          </div>
        )}
      </div>

      {cardDrag
        ? createPortal(
            <div
              ref={ghostElRef}
              className="fluent-ghost-in pointer-events-none fixed top-0 left-0 z-50 flex max-w-44 items-center gap-2 rounded-xl px-2.5 py-1.5 shadow-xl"
              style={{
                transform: `translate3d(${Math.max(48, Math.min(window.innerWidth - 52, cardDrag.initialX))}px, ${Math.max(20, Math.min(window.innerHeight - 20, cardDrag.initialY))}px, 0) translate(-50%, -50%)`,
                background: 'var(--surface-panel-solid)',
                border: '1px solid var(--accent-ring)',
                color: 'var(--text-primary)',
                willChange: 'transform',
              }}
            >
              {Object.hasOwn(iconMap, cardDrag.item.path) && iconMap[cardDrag.item.path] ? (
                <img
                  src={iconMap[cardDrag.item.path]}
                  alt=""
                  className="h-4 w-4 shrink-0 object-contain"
                />
              ) : cardDrag.item.isDir ? (
                <Folder className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
              ) : (
                <FileText className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
              )}
              <span className="max-w-32 truncate text-xs font-medium">{cardDrag.item.name}</span>
              {targetGroupName ? (
                <span
                  className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold text-white"
                  style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
                >
                  移至「{targetGroupName}」
                </span>
              ) : null}
            </div>,
            document.body,
          )
        : null}

      <footer
        className="flex items-center justify-between pt-2 text-[11px]"
        style={{
          borderTop: '1px solid var(--border-divider)',
          color: 'var(--text-muted)',
        }}
      >
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5" style={{ color: 'var(--success)' }} />
          仅存路径索引 · 拖拽可排序或分组
        </span>
        {(itemCounts[activeGroupId] ?? 0) > 0 ? (
          <button
            type="button"
            onClick={() => void clearActiveGroup()}
            className="fluent-icon-btn inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px]"
          >
            <Trash2 className="h-3 w-3" />
            清空本组
          </button>
        ) : null}
      </footer>
    </section>
  );
});
