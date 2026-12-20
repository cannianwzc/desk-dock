import {
  Activity,
  Calculator,
  FileText,
  FolderOpen,
  Globe,
  Lock,
  Scissors,
  Settings,
  Terminal,
  Zap,
} from 'lucide-react';
import { memo, useCallback, useEffect, useState } from 'react';

import { fsBridge } from '@/bridge/fsBridge';
import { toBridgeError } from '@/bridge/runtime';
import { storageBridge } from '@/bridge/storageBridge';
import { systemBridge, type SystemQuickActionId } from '@/bridge/systemBridge';
import type { WidgetComponentProps } from '@/types/widget';
import { useWidgetSettings } from './useWidgetSettings';

interface StoredActionItem {
  id: string;
  name: string;
  kind: 'url' | 'app' | 'system';
  target: string;
  accent?: string;
  pinned?: boolean;
  runCount?: number;
}

interface StoredLauncherData {
  version: 1;
  items: StoredActionItem[];
}

const LAUNCHER_MODULE_ID = 'quick-launcher';

const FALLBACK_ACTIONS: StoredActionItem[] = [
  {
    id: 'preset_snip-screen',
    name: '区域截图',
    kind: 'system',
    target: 'snip-screen',
    accent: 'cyan',
  },
  {
    id: 'preset_lock-screen',
    name: '一键锁屏',
    kind: 'system',
    target: 'lock-screen',
    accent: 'rose',
  },
  { id: 'preset_open-calc', name: '计算器', kind: 'system', target: 'open-calc', accent: 'blue' },
  {
    id: 'preset_open-explorer',
    name: '资源管理器',
    kind: 'system',
    target: 'open-explorer',
    accent: 'amber',
  },
  {
    id: 'preset_open-settings',
    name: '系统设置',
    kind: 'system',
    target: 'open-settings',
    accent: 'violet',
  },
  {
    id: 'preset_open-taskmgr',
    name: '任务管理器',
    kind: 'system',
    target: 'open-taskmgr',
    accent: 'emerald',
  },
];

const ACCENT_BG: Record<string, string> = {
  blue: 'linear-gradient(135deg, #2563eb 0%, #3b82f6 100%)',
  emerald: 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
  violet: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
  amber: 'linear-gradient(135deg, #d97706 0%, #f59e0b 100%)',
  rose: 'linear-gradient(135deg, #e11d48 0%, #f43f5e 100%)',
  cyan: 'linear-gradient(135deg, #0891b2 0%, #06b6d4 100%)',
};

function renderIcon(item: StoredActionItem) {
  const cls = 'h-3.5 w-3.5';
  if (item.kind === 'url') return <Globe className={cls} />;
  if (item.kind === 'app') return <FolderOpen className={cls} />;
  switch (item.target) {
    case 'lock-screen':
      return <Lock className={cls} />;
    case 'snip-screen':
      return <Scissors className={cls} />;
    case 'open-calc':
      return <Calculator className={cls} />;
    case 'open-notepad':
      return <FileText className={cls} />;
    case 'open-explorer':
      return <FolderOpen className={cls} />;
    case 'open-settings':
      return <Settings className={cls} />;
    case 'open-taskmgr':
      return <Activity className={cls} />;
    case 'open-terminal':
      return <Terminal className={cls} />;
    default:
      return <Zap className={cls} />;
  }
}

export const LauncherWidget = memo(function LauncherWidget({
  mode,
  size,
  instanceConfig,
  notify,
}: WidgetComponentProps) {
  const [items, setItems] = useState<StoredActionItem[]>(FALLBACK_ACTIONS);

  const reload = useCallback(async () => {
    const loaded = await storageBridge.loadModule<StoredLauncherData>(LAUNCHER_MODULE_ID, {
      version: 1,
      items: FALLBACK_ACTIONS,
    });
    if (loaded.status === 'loaded' && Array.isArray(loaded.data?.items)) {
      setItems(loaded.data.items);
    } else if (loaded.status === 'empty') {
      setItems(FALLBACK_ACTIONS);
    }
  }, []);

  useEffect(() => {
    void reload();
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void storageBridge
      .onModuleUpdated(LAUNCHER_MODULE_ID, () => {
        if (!disposed) {
          void reload();
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [reload]);

  const handleRun = async (item: StoredActionItem) => {
    try {
      if (item.kind === 'url') {
        await systemBridge.openExternalUrl(item.target);
      } else if (item.kind === 'app') {
        await fsBridge.openPath(item.target);
      } else {
        await systemBridge.runQuickAction(item.target as SystemQuickActionId);
      }
      notify(`已启动「${item.name}」`, 'success');
    } catch (err) {
      notify(toBridgeError(err, `无法启动「${item.name}」`).message, 'error');
    }
  };

  const { values } = useWidgetSettings('launcher', instanceConfig);
  const kindFilter =
    values.kindFilter === 'app' || values.kindFilter === 'url' || values.kindFilter === 'system'
      ? values.kindFilter
      : 'all';
  const configuredMax = typeof values.maxItems === 'number' ? values.maxItems : 6;
  const configuredCols = values.columns === '2' ? 2 : values.columns === '4' ? 4 : 3;

  const limit = size === 'half' && mode !== 'desktop' ? Math.min(configuredMax, 4) : configuredMax;
  const effectiveCols =
    size === 'half' && mode !== 'desktop' ? Math.min(configuredCols, 2) : configuredCols;
  const cols =
    effectiveCols === 4 ? 'grid-cols-4' : effectiveCols === 2 ? 'grid-cols-2' : 'grid-cols-3';
  const filtered = kindFilter === 'all' ? items : items.filter((it) => it.kind === kindFilter);
  const shown = filtered.slice(0, limit);

  if (shown.length === 0) {
    return (
      <div
        className="flex flex-1 items-center justify-center rounded-lg py-3 text-[11px]"
        style={{ color: 'var(--text-muted)' }}
      >
        暂无快捷指令
      </div>
    );
  }

  return (
    <div className={`grid gap-1.5 ${cols}`}>
      {shown.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => void handleRun(item)}
          title={`点击启动「${item.name}」`}
          className="fluent-pill flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-left"
          style={{
            background: 'var(--surface-subtle)',
            color: 'var(--text-primary)',
          }}
        >
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-white"
            style={{ background: ACCENT_BG[item.accent ?? 'violet'] ?? ACCENT_BG.violet }}
          >
            {renderIcon(item)}
          </span>
          <span className="min-w-0 flex-1 truncate text-[11px] font-medium">{item.name}</span>
        </button>
      ))}
    </div>
  );
});
