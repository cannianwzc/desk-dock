import type {
  DesktopEntry,
  DesktopOrganizerConfig,
  VirtualBoxConfig,
  VirtualBoxIconKey,
} from '@/types/desktopOrganizer';

export const DESKTOP_ORGANIZER_MODULE_ID = 'desktop-organizer';

export const DEFAULT_VIRTUAL_BOXES: readonly VirtualBoxConfig[] = [
  {
    id: 'apps',
    name: '常用软件',
    iconKey: 'apps',
    accentGradient: 'var(--icon-rose)',
    builtinCategory: 'apps',
    keywords: [],
    extensions: [],
    viewMode: 'grid',
    enabled: true,
    isBuiltin: true,
  },
  {
    id: 'docs',
    name: '办公文档',
    iconKey: 'docs',
    accentGradient: 'var(--icon-dusk)',
    builtinCategory: 'docs',
    keywords: [],
    extensions: [],
    viewMode: 'list',
    enabled: true,
    isBuiltin: true,
  },
  {
    id: 'folders',
    name: '文件夹',
    iconKey: 'folders',
    accentGradient: 'linear-gradient(135deg, var(--warning), var(--tone-glow))',
    builtinCategory: 'folders',
    keywords: [],
    extensions: [],
    viewMode: 'grid',
    enabled: true,
    isBuiltin: true,
  },
  {
    id: 'media',
    name: '图片与媒体',
    iconKey: 'media',
    accentGradient: 'var(--icon-sage)',
    builtinCategory: 'media',
    keywords: [],
    extensions: [],
    viewMode: 'grid',
    enabled: true,
    isBuiltin: true,
  },
  {
    id: 'archives',
    name: '压缩与安装包',
    iconKey: 'archives',
    accentGradient: 'linear-gradient(135deg, #6366f1, #8b5cf6)',
    builtinCategory: 'archives',
    keywords: [],
    extensions: [],
    viewMode: 'list',
    enabled: true,
    isBuiltin: true,
  },
  {
    id: 'other',
    name: '其他文件',
    iconKey: 'other',
    accentGradient: 'linear-gradient(135deg, #64748b, #475569)',
    builtinCategory: 'other',
    keywords: [],
    extensions: [],
    viewMode: 'list',
    enabled: true,
    isBuiltin: true,
  },
];

export const CUSTOM_BOX_ACCENTS: readonly string[] = [
  'var(--icon-rose)',
  'var(--icon-dusk)',
  'var(--icon-sage)',
  'linear-gradient(135deg, var(--warning), var(--tone-glow))',
  'linear-gradient(135deg, #6366f1, #8b5cf6)',
  'linear-gradient(135deg, #0ea5e9, #2563eb)',
];

const VALID_ICON_KEYS = new Set<VirtualBoxIconKey>([
  'apps',
  'docs',
  'media',
  'archives',
  'folders',
  'other',
  'star',
  'briefcase',
  'tag',
]);

const VALID_BOX_SLUG = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export function normalizeDesktopPathKey(path: string): string {
  return path.trim().replace(/\//g, '\\').toLowerCase();
}

export function createDefaultOrganizerConfig(): DesktopOrganizerConfig {
  return {
    version: 1,
    includePublicDesktop: true,
    restoreIconsOnExit: true,
    boxes: DEFAULT_VIRTUAL_BOXES.map((box) => ({
      ...box,
      keywords: [...box.keywords],
      extensions: [...box.extensions],
    })),
    itemOverrides: {},
    hiddenPaths: [],
  };
}

function cleanTokenList(raw: unknown, stripDot = false): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    let token = item.trim().toLowerCase();
    if (stripDot) {
      token = token.replace(/^\.+/, '');
    }
    if (!token || token.length > 40 || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
    if (out.length >= 24) break;
  }
  return out;
}

export function sanitizeOrganizerConfig(raw: unknown): DesktopOrganizerConfig {
  const fallback = createDefaultOrganizerConfig();
  if (!raw || typeof raw !== 'object') {
    return fallback;
  }
  const obj = raw as Partial<DesktopOrganizerConfig>;

  const boxes: VirtualBoxConfig[] = [];
  const seenIds = new Set<string>();

  if (Array.isArray(obj.boxes)) {
    for (const item of obj.boxes) {
      if (!item || typeof item !== 'object') continue;
      const candidate = item as Partial<VirtualBoxConfig>;
      const id = typeof candidate.id === 'string' ? candidate.id.trim().toLowerCase() : '';
      if (!VALID_BOX_SLUG.test(id) || seenIds.has(id)) continue;
      const builtinDef = DEFAULT_VIRTUAL_BOXES.find((b) => b.id === id);
      const name =
        typeof candidate.name === 'string' && candidate.name.trim()
          ? candidate.name.trim().slice(0, 20)
          : (builtinDef?.name ?? id);
      const iconKey: VirtualBoxIconKey =
        typeof candidate.iconKey === 'string' &&
        VALID_ICON_KEYS.has(candidate.iconKey as VirtualBoxIconKey)
          ? (candidate.iconKey as VirtualBoxIconKey)
          : (builtinDef?.iconKey ?? 'tag');
      const accentGradient =
        typeof candidate.accentGradient === 'string' && candidate.accentGradient.trim()
          ? candidate.accentGradient.trim()
          : (builtinDef?.accentGradient ?? 'var(--icon-dusk)');
      const viewMode = candidate.viewMode === 'list' ? 'list' : 'grid';
      const enabled = typeof candidate.enabled === 'boolean' ? candidate.enabled : true;

      seenIds.add(id);
      boxes.push({
        id,
        name,
        iconKey,
        accentGradient,
        builtinCategory: builtinDef?.builtinCategory,
        keywords: cleanTokenList(candidate.keywords),
        extensions: cleanTokenList(candidate.extensions, true),
        viewMode,
        enabled,
        isBuiltin: Boolean(builtinDef),
      });
    }
  }

  for (const builtin of DEFAULT_VIRTUAL_BOXES) {
    if (!seenIds.has(builtin.id)) {
      boxes.push({
        ...builtin,
        keywords: [...builtin.keywords],
        extensions: [...builtin.extensions],
      });
      seenIds.add(builtin.id);
    }
  }

  const itemOverrides: Record<string, string> = {};
  if (obj.itemOverrides && typeof obj.itemOverrides === 'object') {
    for (const [key, val] of Object.entries(obj.itemOverrides)) {
      if (typeof val === 'string' && seenIds.has(val)) {
        const normalizedKey = normalizeDesktopPathKey(key);
        if (normalizedKey) {
          itemOverrides[normalizedKey] = val;
        }
      }
    }
  }

  const hiddenSet = new Set<string>();
  const hiddenPaths: string[] = [];
  if (Array.isArray(obj.hiddenPaths)) {
    for (const p of obj.hiddenPaths) {
      if (typeof p !== 'string') continue;
      const normalized = normalizeDesktopPathKey(p);
      if (normalized && !hiddenSet.has(normalized)) {
        hiddenSet.add(normalized);
        hiddenPaths.push(normalized);
      }
    }
  }

  return {
    version: 1,
    includePublicDesktop:
      typeof obj.includePublicDesktop === 'boolean' ? obj.includePublicDesktop : true,
    restoreIconsOnExit: typeof obj.restoreIconsOnExit === 'boolean' ? obj.restoreIconsOnExit : true,
    boxes,
    itemOverrides,
    hiddenPaths,
  };
}

/**
 * 纯无损虚拟分类解析：
 * 1) 优先命中用户手动调整的 `itemOverrides`；
 * 2) 其次按自定义虚拟盒子的关键词 / 扩展名规则匹配；
 * 3) 再按内置盒子的自定义关键词 / 扩展名匹配；
 * 4) 最后回落到 Rust 扫描出的 `defaultBoxId`（若对应内置盒被停用，则兜底到 `other`）。
 */
export function resolveVirtualBoxForEntry(
  entry: DesktopEntry,
  config: DesktopOrganizerConfig,
): string | null {
  const pathKey = normalizeDesktopPathKey(entry.path);
  const enabledBoxes = config.boxes.filter((b) => b.enabled);
  const enabledIds = new Set(enabledBoxes.map((b) => b.id));

  const override = config.itemOverrides[pathKey];
  if (override && enabledIds.has(override)) {
    return override;
  }

  const lowerName = entry.name.toLowerCase();
  const lowerDisplay = entry.displayName.toLowerCase();
  const ext = entry.extension.toLowerCase();

  // Custom boxes match first so keyword/extension buckets take precedence over generic categories.
  const customBoxes = enabledBoxes.filter((b) => !b.isBuiltin);
  for (const box of customBoxes) {
    if (matchesBoxRules(box, lowerName, lowerDisplay, ext)) {
      return box.id;
    }
  }

  // Builtin boxes with user-added custom keywords/extensions match next.
  const builtinBoxes = enabledBoxes.filter((b) => b.isBuiltin);
  for (const box of builtinBoxes) {
    if (
      (box.keywords.length > 0 || box.extensions.length > 0) &&
      matchesBoxRules(box, lowerName, lowerDisplay, ext)
    ) {
      return box.id;
    }
  }

  if (enabledIds.has(entry.defaultBoxId)) {
    return entry.defaultBoxId;
  }
  if (enabledIds.has('other')) {
    return 'other';
  }
  return enabledBoxes[0]?.id ?? null;
}

function matchesBoxRules(
  box: VirtualBoxConfig,
  lowerName: string,
  lowerDisplay: string,
  ext: string,
): boolean {
  if (ext && box.extensions.some((ruleExt) => ruleExt === ext)) {
    return true;
  }
  if (
    box.keywords.some(
      (kw) => kw.length > 0 && (lowerName.includes(kw) || lowerDisplay.includes(kw)),
    )
  ) {
    return true;
  }
  return false;
}

export function groupDesktopEntriesByBox(
  entries: readonly DesktopEntry[],
  config: DesktopOrganizerConfig,
): { grouped: Record<string, DesktopEntry[]>; hiddenCount: number } {
  const hiddenSet = new Set(config.hiddenPaths.map(normalizeDesktopPathKey));
  const grouped: Record<string, DesktopEntry[]> = {};
  for (const box of config.boxes) {
    grouped[box.id] = [];
  }

  let hiddenCount = 0;
  for (const entry of entries) {
    const key = normalizeDesktopPathKey(entry.path);
    if (hiddenSet.has(key)) {
      hiddenCount += 1;
      continue;
    }
    const targetBoxId = resolveVirtualBoxForEntry(entry, config);
    if (targetBoxId) {
      const bucket = grouped[targetBoxId];
      if (bucket) {
        bucket.push(entry);
      } else {
        grouped[targetBoxId] = [entry];
      }
    }
  }

  return { grouped, hiddenCount };
}

export function createCustomBoxId(existingIds: readonly string[]): string {
  const taken = new Set(existingIds);
  for (let i = 1; i <= 99; i += 1) {
    const candidate = `custom-${i}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
  return `custom-${Date.now().toString(36).slice(-6)}`;
}

export function parseRuleTokens(raw: string, stripDot = false): string[] {
  const parts = raw
    .split(/[,，、;\s]+/)
    .map((s) => s.trim().toLowerCase())
    .map((s) => (stripDot ? s.replace(/^\.+/, '') : s))
    .filter(Boolean);
  return Array.from(new Set(parts)).slice(0, 24);
}
