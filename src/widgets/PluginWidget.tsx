import { memo, useCallback } from 'react';

import { dockBridge } from '@/bridge/dockBridge';
import { PluginSandboxFrame } from '@/plugins/PluginSandboxFrame';
import type { InstalledPluginRecord } from '@/types/plugin';
import type { WidgetComponentProps } from '@/types/widget';

interface PluginWidgetBodyProps extends WidgetComponentProps {
  plugin: InstalledPluginRecord;
}

/**
 * 通用商店模块微组件适配器：
 * 将任意已下载并启用的商店模块封装为标准 `WidgetComponentProps` 组件，
 * 直接挂载到首页工作台 Bento 卡片或独立桌面透明框窗口。
 */
export const PluginWidgetBody = memo(function PluginWidgetBody({
  plugin,
  mode,
  size,
  theme,
  styleRevision,
  onRequestFocus,
  notify,
}: PluginWidgetBodyProps) {
  const handleFocus = useCallback(() => {
    if (onRequestFocus) {
      onRequestFocus();
      return;
    }
    if (mode === 'dashboard') {
      void dockBridge.setFocusable(true);
    }
  }, [mode, onRequestFocus]);

  const heightClass =
    mode === 'desktop'
      ? 'h-full min-h-[160px] flex-1 overflow-hidden rounded-lg'
      : size === 'full'
        ? 'h-[260px] w-full overflow-hidden rounded-lg'
        : 'h-[220px] w-full overflow-hidden rounded-lg';

  return (
    <PluginSandboxFrame
      plugin={plugin}
      theme={theme}
      styleRevision={styleRevision}
      onNotify={notify}
      onRequestFocus={handleFocus}
      className={heightClass}
    />
  );
});
