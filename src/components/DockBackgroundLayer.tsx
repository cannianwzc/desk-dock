import { memo } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { useDockStore } from '@/store/useDockStore';

/**
 * 独立背景图层：直接订阅壁纸与透明度状态，避免拖动透明度滑块时触发 App/SidebarShell/模块整树重渲染；
 * 并在窗口收起时卸载 <img> 释放 WebView2 GPU 纹理显存。
 */
export const DockBackgroundLayer = memo(function DockBackgroundLayer() {
  const { expanded, edge, theme, lightBgUrl, darkBgUrl, bgOpacity } = useDockStore(
    useShallow((s) => ({
      expanded: s.expanded,
      edge: s.edge,
      theme: s.theme,
      lightBgUrl: s.lightBgUrl,
      darkBgUrl: s.darkBgUrl,
      bgOpacity: s.bgOpacity,
    })),
  );

  if (!expanded) {
    return null;
  }

  const backgroundUrl = theme === 'dark' ? darkBgUrl : lightBgUrl;
  if (!backgroundUrl) {
    return null;
  }

  return (
    <img
      src={backgroundUrl}
      alt=""
      aria-hidden="true"
      draggable={false}
      decoding="async"
      className="pointer-events-none absolute inset-0 z-0 h-full w-full object-cover transition-opacity duration-200 select-none"
      style={{
        objectPosition: edge === 'top' ? 'center 62%' : 'center',
        opacity: bgOpacity,
      }}
    />
  );
});
