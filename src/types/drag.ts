export type DragTransferKind = 'text' | 'url' | 'file';

/** 支持接收跨应用拖拽投递的目标应用标识（与模块/微组件对应）。 */
export type DropAppId = 'quick-notes' | 'quick-launcher' | 'file-shelf' | 'clipboard-history';

export interface DragTransferPayload {
  kind: DragTransferKind;
  sourceApp: DropAppId;
  title: string;
  value: string;
  meta?: {
    isDir?: boolean;
  };
}

export interface DragTransferRuntimeState {
  active: boolean;
  payload: DragTransferPayload | null;
  x: number;
  y: number;
  hoveredApp: DropAppId | null;
}

const VALID_DROP_APPS = new Set<string>([
  'quick-notes',
  'quick-launcher',
  'file-shelf',
  'clipboard-history',
]);

export function isDropAppId(raw: string | null | undefined): raw is DropAppId {
  return typeof raw === 'string' && VALID_DROP_APPS.has(raw);
}

/** 判断目标应用是否能接收当前拖拽内容（并排除自己拖给自己）。 */
export function canAcceptTransfer(
  targetApp: DropAppId,
  payload: DragTransferPayload | null,
): boolean {
  if (!payload || payload.sourceApp === targetApp) {
    return false;
  }
  switch (targetApp) {
    case 'quick-notes':
      return payload.kind === 'text' || payload.kind === 'url' || payload.kind === 'file';
    case 'quick-launcher':
      return payload.kind === 'url' || payload.kind === 'file';
    case 'file-shelf':
      return payload.kind === 'file';
    case 'clipboard-history':
      return payload.kind === 'text' || payload.kind === 'url';
  }
}

export function describeDropAction(targetApp: DropAppId, payload: DragTransferPayload): string {
  switch (targetApp) {
    case 'quick-notes':
      return payload.kind === 'url' ? '存为便签链接' : '添加到待办便签';
    case 'quick-launcher':
      return payload.kind === 'url' ? '新建网页快捷指令' : '新建应用快捷启动';
    case 'file-shelf':
      return '收纳到常用文件盒';
    case 'clipboard-history':
      return '复制到剪贴板';
  }
}
