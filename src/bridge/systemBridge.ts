import { invokeBridge, isTauriRuntime } from './runtime';

export type SystemQuickActionId =
  | 'lock-screen'
  | 'snip-screen'
  | 'open-calc'
  | 'open-notepad'
  | 'open-explorer'
  | 'open-settings'
  | 'open-taskmgr'
  | 'open-terminal';

/**
 * 宿主共享系统能力桥接层（剪贴板纯文本写入、安全外链打开、白名单系统快捷指令），
 * 避免各功能积木互相依赖对方的专属 Bridge。
 */
export const systemBridge = {
  async writeClipboardText(text: string): Promise<void> {
    if (!isTauriRuntime()) {
      await navigator.clipboard.writeText(text);
      return;
    }
    await invokeBridge<void>('clipboard_write_text', { text });
  },

  async openExternalUrl(url: string): Promise<void> {
    if (!isTauriRuntime()) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    await invokeBridge<void>('shelf_open_external_url', { url });
  },

  async runQuickAction(action: SystemQuickActionId): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('system_run_quick_action', { action });
  },
};
