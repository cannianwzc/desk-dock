export type FileKindCategory =
  | 'folder'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'pdf'
  | 'image'
  | 'archive'
  | 'code'
  | 'app'
  | 'other';

export interface FileVisualMeta {
  category: FileKindCategory;
  label: string;
  accentClass: string;
}

const EXTENSION_MAP: Record<string, FileVisualMeta> = {
  doc: {
    category: 'document',
    label: 'DOC',
    accentClass: 'bg-sky-500/15 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300',
  },
  docx: {
    category: 'document',
    label: 'DOCX',
    accentClass: 'bg-sky-500/15 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300',
  },
  txt: {
    category: 'document',
    label: 'TXT',
    accentClass: 'bg-slate-500/15 text-slate-700 dark:bg-slate-500/25 dark:text-slate-300',
  },
  md: {
    category: 'document',
    label: 'MD',
    accentClass: 'bg-slate-500/15 text-slate-700 dark:bg-slate-500/25 dark:text-slate-200',
  },
  xls: {
    category: 'spreadsheet',
    label: 'XLS',
    accentClass: 'bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
  },
  xlsx: {
    category: 'spreadsheet',
    label: 'XLSX',
    accentClass: 'bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
  },
  csv: {
    category: 'spreadsheet',
    label: 'CSV',
    accentClass: 'bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
  },
  ppt: {
    category: 'presentation',
    label: 'PPT',
    accentClass: 'bg-orange-500/15 text-orange-700 dark:bg-orange-500/20 dark:text-orange-300',
  },
  pptx: {
    category: 'presentation',
    label: 'PPTX',
    accentClass: 'bg-orange-500/15 text-orange-700 dark:bg-orange-500/20 dark:text-orange-300',
  },
  pdf: {
    category: 'pdf',
    label: 'PDF',
    accentClass: 'bg-rose-500/15 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300',
  },
  png: {
    category: 'image',
    label: 'PNG',
    accentClass: 'bg-violet-500/15 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300',
  },
  jpg: {
    category: 'image',
    label: 'JPG',
    accentClass: 'bg-violet-500/15 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300',
  },
  jpeg: {
    category: 'image',
    label: 'JPG',
    accentClass: 'bg-violet-500/15 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300',
  },
  webp: {
    category: 'image',
    label: 'WEBP',
    accentClass: 'bg-violet-500/15 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300',
  },
  svg: {
    category: 'image',
    label: 'SVG',
    accentClass: 'bg-violet-500/15 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300',
  },
  zip: {
    category: 'archive',
    label: 'ZIP',
    accentClass: 'bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
  },
  rar: {
    category: 'archive',
    label: 'RAR',
    accentClass: 'bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
  },
  '7z': {
    category: 'archive',
    label: '7Z',
    accentClass: 'bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
  },
  exe: {
    category: 'app',
    label: 'APP',
    accentClass: 'bg-indigo-500/15 text-indigo-700 dark:bg-indigo-500/25 dark:text-indigo-300',
  },
  lnk: {
    category: 'app',
    label: '快捷',
    accentClass: 'bg-indigo-500/15 text-indigo-700 dark:bg-indigo-500/25 dark:text-indigo-300',
  },
  json: {
    category: 'code',
    label: 'JSON',
    accentClass: 'bg-cyan-500/15 text-cyan-700 dark:bg-cyan-500/20 dark:text-cyan-300',
  },
  ts: {
    category: 'code',
    label: 'TS',
    accentClass: 'bg-cyan-500/15 text-cyan-700 dark:bg-cyan-500/20 dark:text-cyan-300',
  },
  js: {
    category: 'code',
    label: 'JS',
    accentClass: 'bg-cyan-500/15 text-cyan-700 dark:bg-cyan-500/20 dark:text-cyan-300',
  },
  py: {
    category: 'code',
    label: 'PY',
    accentClass: 'bg-cyan-500/15 text-cyan-700 dark:bg-cyan-500/20 dark:text-cyan-300',
  },
};

export function resolveFileVisual(isDir: boolean, extension: string): FileVisualMeta {
  if (isDir) {
    return {
      category: 'folder',
      label: '目录',
      accentClass: 'bg-amber-500/15 text-amber-700 dark:bg-amber-400/20 dark:text-amber-300',
    };
  }
  const normalized = extension.toLowerCase();
  if (Object.hasOwn(EXTENSION_MAP, normalized)) {
    const matched = EXTENSION_MAP[normalized];
    if (matched) {
      return matched;
    }
  }
  return {
    category: 'other',
    label: normalized ? normalized.toUpperCase().slice(0, 4) : 'FILE',
    accentClass: 'bg-slate-500/15 text-slate-700 dark:bg-slate-500/25 dark:text-slate-300',
  };
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) {
    return '';
  }
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const precision = idx === 0 ? 0 : value >= 100 ? 0 : 1;
  return `${value.toFixed(precision)} ${units[idx]}`;
}

export function shortenParentPath(fullPath: string): string {
  const normalized = fullPath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  if (idx <= 0) {
    return fullPath;
  }
  const parent = normalized.slice(0, idx);
  const segments = parent.split('/').filter(Boolean);
  if (segments.length <= 2) {
    return parent;
  }
  return `${segments[0]}/…/${segments[segments.length - 1]}`;
}
