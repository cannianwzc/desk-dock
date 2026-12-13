export type ClipboardFilter = 'all' | 'pinned' | 'images' | 'links';
export type ClipboardEntryKind = 'text' | 'image';
export type ClipboardPreviewsStatus = 'loading' | 'loaded' | 'error';

export interface FeedbackBadge {
  entryId: string;
  kind: 'pasted' | 'copied';
}

export interface ClipboardEntry {
  id: string;
  /** 兼容早期仅文本记录：缺省按 'text' 处理 */
  kind?: ClipboardEntryKind;
  text: string;
  imagePath?: string;
  imageWidth?: number;
  imageHeight?: number;
  imageHash?: string;
  pinned: boolean;
  isUrl: boolean;
  capturedAt: number;
}

export interface ClipboardStoreData {
  version: number;
  entries: ClipboardEntry[];
}
