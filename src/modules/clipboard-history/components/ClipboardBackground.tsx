import { useEffect } from 'react';

import { useClipboardStore } from '../store/useClipboardStore';

/**
 * 后台监听组件：只要「剪贴板历史」积木处于启用状态，即使用户正在使用其他积木
 * 或窗口已收起成迷你吸附条，也会静默记录新复制的文本；禁用该积木时自动卸载。
 */
export function ClipboardBackground() {
  const subscribeBackground = useClipboardStore((s) => s.subscribeBackground);

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;

    void subscribeBackground().then((fn) => {
      if (disposed) {
        fn();
      } else {
        cleanup = fn;
      }
    });

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [subscribeBackground]);

  return null;
}
