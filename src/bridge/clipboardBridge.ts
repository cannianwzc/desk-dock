import { listen, type UnlistenFn } from '@tauri-apps/api/event';

import { invokeBridge, isTauriRuntime } from './runtime';

const CLIPBOARD_CHANGED_EVENT = 'clipboard://changed';

export type ClipboardCapturedEvent =
  | {
      kind: 'text';
      text: string;
      capturedAt: number;
    }
  | {
      kind: 'image';
      imagePath: string;
      width: number;
      height: number;
      imageHash: string;
      previewDataUrl: string;
      capturedAt: number;
    };

export const clipboardBridge = {
  async readText(): Promise<string | null> {
    if (!isTauriRuntime()) {
      try {
        return await navigator.clipboard.readText();
      } catch {
        return null;
      }
    }
    return invokeBridge<string | null>('clipboard_read_text');
  },

  async writeText(text: string): Promise<void> {
    if (!isTauriRuntime()) {
      await navigator.clipboard.writeText(text);
      return;
    }
    await invokeBridge<void>('clipboard_write_text', { text });
  },

  async pasteText(text: string): Promise<boolean> {
    if (!isTauriRuntime()) {
      await navigator.clipboard.writeText(text);
      return false;
    }
    return invokeBridge<boolean>('clipboard_paste_text', { text });
  },

  async writeImage(imagePath: string): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('clipboard_write_image', { imagePath });
  },

  async pasteImage(imagePath: string): Promise<boolean> {
    if (!isTauriRuntime()) {
      return false;
    }
    return invokeBridge<boolean>('clipboard_paste_image', { imagePath });
  },

  async getImagePreviews(paths: string[]): Promise<Record<string, string>> {
    if (!isTauriRuntime() || paths.length === 0) {
      return {};
    }
    return invokeBridge<Record<string, string>>('clipboard_get_image_previews', { paths });
  },

  async deleteImage(imagePath: string): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invokeBridge<void>('clipboard_delete_image', { imagePath });
  },

  async onCaptured(handler: (event: ClipboardCapturedEvent) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<ClipboardCapturedEvent>(CLIPBOARD_CHANGED_EVENT, (event) => {
      handler(event.payload);
    });
  },
};
