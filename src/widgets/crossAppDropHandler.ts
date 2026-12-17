import { clipboardBridge } from '@/bridge/clipboardBridge';
import { fsBridge } from '@/bridge/fsBridge';
import { toBridgeError } from '@/bridge/runtime';
import { storageBridge } from '@/bridge/storageBridge';
import type { DragTransferPayload, DropAppId } from '@/types/drag';
import type { ToastTone } from '@/types/module';

type NotifyFn = (message: string, tone?: ToastTone, durationMs?: number) => void;

interface StoredNoteItem {
  id: string;
  kind: 'todo' | 'note';
  content: string;
  done: boolean;
  pinned: boolean;
  priority: 'normal' | 'high' | 'urgent';
  createdAt: number;
  updatedAt: number;
}

interface StoredNotesData {
  version: 1;
  items: StoredNoteItem[];
}

interface StoredLauncherItem {
  id: string;
  name: string;
  kind: 'url' | 'app' | 'system';
  target: string;
  subtitle: string;
  accent: string;
  pinned: boolean;
  runCount: number;
  lastRunAt: number;
  createdAt: number;
}

interface StoredLauncherData {
  version: 1;
  items: StoredLauncherItem[];
}

interface StoredShelfItem {
  id: string;
  groupId: string;
  name: string;
  path: string;
  isDir: boolean;
  extension: string;
  sizeBytes: number;
  addedAt: number;
}

interface StoredShelfData {
  version: 1;
  activeGroupId: string;
  groups: { id: string; name: string; createdAt: number }[];
  items: StoredShelfItem[];
}

function makeSafeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || /\s/.test(trimmed)) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || parsed.hostname.includes('\\')) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function makeShortName(raw: string, fallback: string): string {
  const clean = raw.trim().replace(/\s+/g, ' ');
  if (!clean) return fallback;
  return clean.slice(0, 22);
}

/**
 * 统一跨应用投递执行器：
 * 通过 `storageBridge` / `clipboardBridge` 写入目标应用数据并自动触发跨窗口同步事件，
 * 全程零跨模块直接依赖。
 */
export async function executeCrossAppDrop(
  targetApp: DropAppId,
  payload: DragTransferPayload,
  notify: NotifyFn,
): Promise<void> {
  try {
    if (targetApp === 'quick-notes') {
      const loaded = await storageBridge.loadModule<StoredNotesData>('quick-notes', {
        version: 1,
        items: [],
      });
      const existing = Array.isArray(loaded.data?.items) ? loaded.data.items : [];
      const now = Date.now();
      const kind: 'todo' | 'note' = payload.kind === 'url' ? 'note' : 'todo';
      const content =
        payload.kind === 'file'
          ? `${payload.title}\n${payload.value}`
          : payload.value.trim().slice(0, 8000);
      if (!content) return;

      const created: StoredNoteItem = {
        id: `${kind}_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        kind,
        content,
        done: false,
        pinned: false,
        priority: 'normal',
        createdAt: now,
        updatedAt: now,
      };
      const firstUnpinned = existing.findIndex((it) => !it.pinned);
      const next = [...existing];
      if (firstUnpinned < 0) next.push(created);
      else next.splice(firstUnpinned, 0, created);

      await storageBridge.saveModule<StoredNotesData>('quick-notes', {
        version: 1,
        items: next.slice(0, 200),
      });
      notify(kind === 'note' ? '已投递为 1 条便签' : '已投递为 1 条待办', 'success');
      return;
    }

    if (targetApp === 'quick-launcher') {
      const loaded = await storageBridge.loadModule<StoredLauncherData>('quick-launcher', {
        version: 1,
        items: [],
      });
      const existing = Array.isArray(loaded.data?.items) ? loaded.data.items : [];
      const now = Date.now();

      let kind: 'url' | 'app';
      let target: string;
      let subtitle: string;
      let name: string;

      if (payload.kind === 'url') {
        const safeUrl = makeSafeHttpUrl(payload.value);
        if (!safeUrl) {
          notify('仅支持有效的 http / https 网址生成快捷指令', 'warning');
          return;
        }
        kind = 'url';
        target = safeUrl;
        const host = new URL(safeUrl).hostname.replace(/^www\./i, '');
        name = makeShortName(host, '快捷网页');
        subtitle = host.slice(0, 32);
      } else if (payload.kind === 'file') {
        kind = 'app';
        target = payload.value.trim();
        if (!target) return;
        name = makeShortName(payload.title, '快捷文件');
        subtitle = payload.meta?.isDir ? '快捷目录' : '快捷文件';
      } else {
        notify('该内容类型暂不支持生成快捷指令', 'warning');
        return;
      }

      if (
        existing.some((it) => it.kind === kind && it.target.toLowerCase() === target.toLowerCase())
      ) {
        notify(`「${name}」已在快捷指令列表中`, 'info');
        return;
      }

      const created: StoredLauncherItem = {
        id: `act_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        kind,
        target,
        subtitle,
        accent: kind === 'url' ? 'blue' : 'emerald',
        pinned: false,
        runCount: 0,
        lastRunAt: 0,
        createdAt: now,
      };
      await storageBridge.saveModule<StoredLauncherData>('quick-launcher', {
        version: 1,
        items: [...existing, created].slice(0, 80),
      });
      notify(`已生成快捷指令「${name}」`, 'success');
      return;
    }

    if (targetApp === 'file-shelf') {
      if (payload.kind !== 'file' || !payload.value.trim()) return;
      const loaded = await storageBridge.loadModule<StoredShelfData>('file-shelf', {
        version: 1,
        activeGroupId: 'inbox',
        groups: [{ id: 'inbox', name: '临时中转', createdAt: Date.now() }],
        items: [],
      });
      const data = loaded.data;
      const groupId = data.activeGroupId || data.groups[0]?.id || 'inbox';
      const normalized = payload.value.trim().toLowerCase();
      if (data.items.some((it) => it.groupId === groupId && it.path.toLowerCase() === normalized)) {
        notify('该文件已在当前收纳分组中', 'info');
        return;
      }
      const inspected = await fsBridge.inspectPaths([payload.value.trim()]).catch(() => []);
      const meta = inspected[0];
      const now = Date.now();
      const created: StoredShelfItem = {
        id: `file_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        groupId,
        name: meta?.name ?? payload.title,
        path: meta?.path ?? payload.value.trim(),
        isDir: meta?.isDir ?? Boolean(payload.meta?.isDir),
        extension: meta?.extension ?? '',
        sizeBytes: meta?.sizeBytes ?? 0,
        addedAt: now,
      };
      await storageBridge.saveModule<StoredShelfData>('file-shelf', {
        ...data,
        items: [created, ...data.items],
      });
      notify(`已收纳「${created.name}」到文件收纳盒`, 'success');
      return;
    }

    if (targetApp === 'clipboard-history') {
      await clipboardBridge.writeText(payload.value);
      notify('已投递并复制到系统剪贴板', 'success');
    }
  } catch (err) {
    notify(toBridgeError(err, '跨应用投递失败，请重试').message, 'error');
  }
}
