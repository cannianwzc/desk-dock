import { create } from 'zustand';

import type { ToastTone } from '@/types/module';

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastStoreState {
  current: ToastItem | null;
  notify: (message: string, tone?: ToastTone, durationMs?: number) => void;
  dismiss: (id?: number) => void;
}

let toastSeq = 0;
let dismissTimer: number | undefined;

export const useToastStore = create<ToastStoreState>((set) => ({
  current: null,

  notify: (message, tone = 'info', durationMs = 2400) => {
    const id = ++toastSeq;
    if (dismissTimer !== undefined) {
      window.clearTimeout(dismissTimer);
      dismissTimer = undefined;
    }
    set({ current: { id, message, tone } });
    if (durationMs > 0) {
      dismissTimer = window.setTimeout(() => {
        dismissTimer = undefined;
        set((state) => (state.current?.id === id ? { current: null } : state));
      }, durationMs);
    }
  },

  dismiss: (id) => {
    if (dismissTimer !== undefined) {
      window.clearTimeout(dismissTimer);
      dismissTimer = undefined;
    }
    set((state) => {
      if (id !== undefined && state.current?.id !== id) {
        return state;
      }
      return { current: null };
    });
  },
}));
