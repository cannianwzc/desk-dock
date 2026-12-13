import type { ClipboardStoreData } from './types';

export const CLIPBOARD_MODULE_ID = 'clipboard-history';
export const MAX_UNPINNED_ENTRIES = 80;

export const DEFAULT_CLIPBOARD_DATA: ClipboardStoreData = {
  version: 1,
  entries: [],
};
