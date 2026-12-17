import { useEffect, useState } from 'react';

import {
  canAcceptTransfer,
  type DragTransferPayload,
  type DragTransferRuntimeState,
  type DropAppId,
  isDropAppId,
} from '@/types/drag';

type DropExecutor = (targetApp: DropAppId, payload: DragTransferPayload) => Promise<void>;

interface ActiveTransferSession {
  payload: DragTransferPayload;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  hoveredApp: DropAppId | null;
  releaseLock: (() => void) | null;
  acquireDragLock?: () => () => void;
  onClickFallback?: () => void;
}

const THRESHOLD_PX = 6;

let currentState: DragTransferRuntimeState = {
  active: false,
  payload: null,
  x: 0,
  y: 0,
  hoveredApp: null,
};

let activeSession: ActiveTransferSession | null = null;
let rafId: number | null = null;
let dropExecutor: DropExecutor | null = null;
let listenersBound = false;

const subscribers = new Set<(state: DragTransferRuntimeState) => void>();

function emitState(next: DragTransferRuntimeState) {
  currentState = next;
  for (const fn of subscribers) {
    fn(next);
  }
}

function hitTestDropApp(
  clientX: number,
  clientY: number,
  payload: DragTransferPayload,
): DropAppId | null {
  // 优先使用 elementsFromPoint 精确命中当前最顶层可见目标，避免穿透隐藏层或被遮挡层误触发
  if (typeof document.elementsFromPoint === 'function') {
    const stack = document.elementsFromPoint(clientX, clientY);
    for (const el of stack) {
      const target = el.closest<HTMLElement>('[data-drop-app]');
      if (!target) continue;
      const raw = target.dataset.dropApp;
      if (isDropAppId(raw) && canAcceptTransfer(raw, payload)) {
        return raw;
      }
    }
  }

  const nodes = document.querySelectorAll<HTMLElement>('[data-drop-app]');
  let matched: DropAppId | null = null;
  nodes.forEach((node) => {
    if (matched) return;
    const raw = node.dataset.dropApp;
    if (!isDropAppId(raw) || !canAcceptTransfer(raw, payload)) {
      return;
    }
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return;
    }
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }
    if (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      matched = raw;
    }
  });
  return matched;
}

function finishSession(commit: boolean) {
  const session = activeSession;
  activeSession = null;
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (session?.releaseLock) {
    session.releaseLock();
  }
  if (currentState.active) {
    emitState({
      active: false,
      payload: null,
      x: 0,
      y: 0,
      hoveredApp: null,
    });
  }

  if (!session) return;

  if (!session.active) {
    if (commit) {
      session.onClickFallback?.();
    }
    return;
  }

  if (commit && session.hoveredApp && dropExecutor) {
    void dropExecutor(session.hoveredApp, session.payload);
  }
}

function ensureGlobalListeners() {
  if (listenersBound || typeof window === 'undefined') return;
  listenersBound = true;

  window.addEventListener(
    'pointermove',
    (e: PointerEvent) => {
      const session = activeSession;
      if (!session || e.pointerId !== session.pointerId) return;
      if (e.buttons === 0) {
        finishSession(true);
        return;
      }

      session.x = e.clientX;
      session.y = e.clientY;

      if (!session.active) {
        if (Math.hypot(e.clientX - session.startX, e.clientY - session.startY) < THRESHOLD_PX) {
          return;
        }
        session.active = true;
        session.releaseLock = session.acquireDragLock?.() ?? null;
      }

      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          const live = activeSession;
          if (!live || !live.active) return;
          const hovered = hitTestDropApp(live.x, live.y, live.payload);
          live.hoveredApp = hovered;
          emitState({
            active: true,
            payload: live.payload,
            x: live.x,
            y: live.y,
            hoveredApp: hovered,
          });
        });
      }
    },
    { passive: true },
  );

  window.addEventListener('pointerup', (e: PointerEvent) => {
    if (activeSession && e.pointerId === activeSession.pointerId) {
      finishSession(true);
    }
  });

  window.addEventListener('pointercancel', (e: PointerEvent) => {
    if (activeSession && e.pointerId === activeSession.pointerId) {
      finishSession(false);
    }
  });
}

/** 宿主注册统一跨应用投递执行器（App 启动时注册一次）。 */
export function registerCrossAppDropExecutor(executor: DropExecutor): () => void {
  dropExecutor = executor;
  return () => {
    if (dropExecutor === executor) {
      dropExecutor = null;
    }
  };
}

/** 启动一次跨应用内容拖拽；若未拖动直接松手则自动回退触发 `onClickFallback`。 */
export function startCrossAppDrag(options: {
  payload: DragTransferPayload;
  pointerId: number;
  startX: number;
  startY: number;
  acquireDragLock?: () => () => void;
  onClickFallback?: () => void;
}) {
  ensureGlobalListeners();
  if (activeSession) {
    finishSession(false);
  }
  activeSession = {
    payload: options.payload,
    pointerId: options.pointerId,
    startX: options.startX,
    startY: options.startY,
    x: options.startX,
    y: options.startY,
    active: false,
    hoveredApp: null,
    releaseLock: null,
    acquireDragLock: options.acquireDragLock,
    onClickFallback: options.onClickFallback,
  };
}

let externalSession: {
  payload: DragTransferPayload;
  hoveredApp: DropAppId | null;
} | null = null;

/**
 * 供列表内部排序引擎在指针拖出本列表、悬停到其他应用投递区时复用跨应用投递提示；
 * 返回命中的外部目标应用 ID（未命中则返回 null 并自动隐藏跨应用提示浮层）。
 */
export function updateExternalCrossAppDrag(
  payload: DragTransferPayload,
  x: number,
  y: number,
): DropAppId | null {
  const hovered = hitTestDropApp(x, y, payload);
  if (!hovered) {
    if (externalSession) {
      externalSession = null;
      emitState({
        active: false,
        payload: null,
        x: 0,
        y: 0,
        hoveredApp: null,
      });
    }
    return null;
  }
  externalSession = { payload, hoveredApp: hovered };
  emitState({
    active: true,
    payload,
    x,
    y,
    hoveredApp: hovered,
  });
  return hovered;
}

/** 结束外部复用跨应用投递；若成功触发了跨应用落位则返回 true。 */
export function finishExternalCrossAppDrag(commit: boolean): boolean {
  const session = externalSession;
  externalSession = null;
  if (session) {
    emitState({
      active: false,
      payload: null,
      x: 0,
      y: 0,
      hoveredApp: null,
    });
  }
  if (commit && session?.hoveredApp && dropExecutor) {
    void dropExecutor(session.hoveredApp, session.payload);
    return true;
  }
  return false;
}

export function useDragTransferState(): DragTransferRuntimeState {
  const [state, setState] = useState<DragTransferRuntimeState>(currentState);
  useEffect(() => {
    subscribers.add(setState);
    setState(currentState);
    return () => {
      subscribers.delete(setState);
    };
  }, []);
  return state;
}
