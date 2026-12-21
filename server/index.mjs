import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createZip, parseZip } from './zip.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 8787);
const STORE_NAME = process.env.STORE_NAME || 'DeskDock 官方模块商店';
const PUBLIC_URL = (process.env.PUBLIC_URL || 'https://deskdock.sixuw.cn').replace(/\/+$/, '');
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'deskdock-admin-2026';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const ASSETS_DIR = path.join(__dirname, 'assets');
const PLUGINS_DIR = path.join(DATA_DIR, 'plugins');
const ANNOUNCEMENTS_FILE = path.join(DATA_DIR, 'announcements.json');
const FEEDBACK_FILE = path.join(DATA_DIR, 'feedback.json');
const FEEDBACK_WEBHOOK_URL = (process.env.FEEDBACK_WEBHOOK_URL || '').trim();

const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;
const MAX_ZIP_UPLOAD_BYTES = 10 * 1024 * 1024; // 10MB per plugin .zip package
const MAX_COVER_UPLOAD_BYTES = 2 * 1024 * 1024; // 2MB per cover image
const MAX_WALLPAPER_UPLOAD_BYTES = 8 * 1024 * 1024; // 8MB per custom admin wallpaper
const COVER_MIME_MAP = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};
const VALID_PLUGIN_ID = /^[a-z0-9][a-z0-9-]{0,27}$/;
const RESERVED_IDS = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
]);
const VALID_FEEDBACK_CATEGORIES = new Set(['feature', 'bug', 'plugin', 'other']);
const VALID_ACTION_TYPES = new Set(['none', 'copy', 'url', 'plugin']);
const VALID_ACCENTS = new Set(['rose', 'dusk', 'sage', 'amber']);

// 轻量内存限流：同 IP 每 10 分钟最多提交 6 条反馈
const FEEDBACK_WINDOW_MS = 10 * 60 * 1000;
const FEEDBACK_LIMIT_PER_WINDOW = 6;
const feedbackRateBuckets = new Map();
const SERVER_STARTED_AT = Date.now();

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeBufferAtomic(filePath, buf) {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, buf);
  fs.renameSync(tmpPath, filePath);
}

function writeJsonAtomic(filePath, data) {
  writeBufferAtomic(filePath, Buffer.from(JSON.stringify(data, null, 2), 'utf8'));
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function sha256Hex(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function validateAndNormalizeManifest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('manifest.json 必须是合法的 JSON 对象');
  }
  const id = String(raw.id || '').trim();
  if (!VALID_PLUGIN_ID.test(id) || RESERVED_IDS.has(id)) {
    throw new Error('manifest.id 必须是小写字母/数字/短横线（1-28 位，不能为系统保留名）');
  }
  const name = String(raw.name || '').trim().slice(0, 40);
  if (!name) {
    throw new Error('manifest.name 不能为空');
  }
  const version = String(raw.version || '').trim().slice(0, 24);
  if (!version) {
    throw new Error('manifest.version 不能为空');
  }
  const author = String(raw.author || 'DeskDock 社区').trim().slice(0, 40) || 'DeskDock 社区';
  const description = String(raw.description || '').trim().slice(0, 240);
  const category = String(raw.category || 'utility').trim().slice(0, 24) || 'utility';
  const iconName = String(raw.iconName || 'puzzle').trim().slice(0, 32) || 'puzzle';
  const accentColor = String(raw.accentColor || '#0A84FF').trim().slice(0, 32) || '#0A84FF';
  const permissions = Array.isArray(raw.permissions)
    ? raw.permissions
        .map((p) => String(p).trim())
        .filter((p) => ['storage', 'clipboard', 'notify', 'network'].includes(p))
    : [];

  const manifest = {
    id,
    name,
    version,
    author,
    description,
    category,
    iconName,
    accentColor,
    permissions,
    settingsSchema: Array.isArray(raw.settingsSchema) ? raw.settingsSchema : [],
  };
  if (typeof raw.accentGradient === 'string' && raw.accentGradient.trim()) {
    manifest.accentGradient = raw.accentGradient.trim().slice(0, 180);
  }
  if (typeof raw.cover === 'string' && raw.cover.trim()) {
    manifest.cover = raw.cover.trim().replace(/\\/g, '/').replace(/^\.\/+/, '').slice(0, 120);
  }
  if (raw.theme && typeof raw.theme === 'object') {
    manifest.theme = raw.theme;
  }
  return manifest;
}

function getCoverExtFromPath(filePath) {
  const lower = String(filePath || '').toLowerCase();
  for (const ext of Object.keys(COVER_MIME_MAP)) {
    if (lower.endsWith(ext)) return ext;
  }
  return null;
}

function detectCoverExtFromHeader(contentType) {
  const ct = String(contentType || '').toLowerCase().split(';')[0].trim();
  if (ct === 'image/png') return '.png';
  if (ct === 'image/jpeg' || ct === 'image/jpg') return '.jpg';
  if (ct === 'image/webp') return '.webp';
  if (ct === 'image/svg+xml') return '.svg';
  return null;
}

function findCoverInZip(fileMap, manifest) {
  const candidates = [];
  if (manifest.cover) candidates.push(manifest.cover);
  for (const ext of ['.webp', '.png', '.jpg', '.jpeg', '.svg']) {
    candidates.push(`cover${ext}`, `assets/cover${ext}`);
  }
  for (const candidate of candidates) {
    const buf = fileMap.get(candidate);
    const ext = getCoverExtFromPath(candidate);
    if (buf && ext && buf.length <= MAX_COVER_UPLOAD_BYTES) {
      return { ext, buf };
    }
  }
  return null;
}

function clearStoredCovers(pluginDir) {
  for (const ext of Object.keys(COVER_MIME_MAP)) {
    const p = path.join(pluginDir, `cover${ext}`);
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  }
}

function resolveStoredCover(pluginDir) {
  for (const [ext, mime] of Object.entries(COVER_MIME_MAP)) {
    const p = path.join(pluginDir, `cover${ext}`);
    if (fs.existsSync(p)) {
      return { path: p, ext, mime };
    }
  }
  return null;
}

function clearCustomWallpaper(theme) {
  for (const ext of Object.keys(COVER_MIME_MAP)) {
    const p = path.join(DATA_DIR, `wallpaper-${theme}${ext}`);
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  }
}

function resolveWallpaper(theme) {
  const safeTheme = theme === 'light' ? 'light' : 'dark';
  for (const [ext, mime] of Object.entries(COVER_MIME_MAP)) {
    const customPath = path.join(DATA_DIR, `wallpaper-${safeTheme}${ext}`);
    if (fs.existsSync(customPath)) {
      return { path: customPath, mime, custom: true };
    }
  }
  for (const [ext, mime] of Object.entries(COVER_MIME_MAP)) {
    const builtinPath = path.join(ASSETS_DIR, `wallpaper-${safeTheme}${ext}`);
    if (fs.existsSync(builtinPath)) {
      return { path: builtinPath, mime, custom: false };
    }
  }
  return null;
}

function ingestPluginZipBuffer(zipBuffer, options = {}) {
  const fileMap = parseZip(zipBuffer);

  const manifestBuf = fileMap.get('manifest.json');
  if (!manifestBuf) {
    throw new Error('ZIP 包根目录缺少 manifest.json');
  }
  if (!fileMap.has('index.html')) {
    throw new Error('ZIP 包根目录缺少入口文件 index.html');
  }

  let parsedManifest;
  try {
    parsedManifest = JSON.parse(manifestBuf.toString('utf8'));
  } catch {
    throw new Error('manifest.json 不是有效的 UTF-8 JSON 文件');
  }
  const manifest = validateAndNormalizeManifest(parsedManifest);

  // Re-pack into a normalized clean flat-root zip so both wrapper folders & macOS junk are stripped
  const sortedPaths = [...fileMap.keys()].sort();
  const normalizedEntries = sortedPaths.map((p) => ({
    path: p,
    data: p === 'manifest.json' ? Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') : fileMap.get(p),
  }));
  const fileEntries = normalizedEntries.map((e) => ({
    path: e.path,
    size: Buffer.byteLength(e.data),
  }));
  const cleanZipBuf = createZip(normalizedEntries);
  const sha256 = sha256Hex(cleanZipBuf);
  const sizeBytes = cleanZipBuf.length;

  const pluginDir = path.join(PLUGINS_DIR, manifest.id);
  ensureDir(pluginDir);

  // Clean legacy unpacked index.html if present from v1 format
  const legacyHtmlPath = path.join(pluginDir, 'index.html');
  if (fs.existsSync(legacyHtmlPath)) {
    fs.rmSync(legacyHtmlPath, { force: true });
  }

  // Extract cover image from zip if bundled (preserves manually uploaded cover if zip has none)
  const embeddedCover = findCoverInZip(fileMap, manifest);
  let coverUpdatedAt = Date.now();
  if (embeddedCover) {
    clearStoredCovers(pluginDir);
    writeBufferAtomic(path.join(pluginDir, `cover${embeddedCover.ext}`), embeddedCover.buf);
  }

  const prevMeta = readJsonSafe(path.join(pluginDir, 'meta.json'), {
    enabled: true,
    downloads: 0,
  });
  const hasCover = Boolean(resolveStoredCover(pluginDir));
  if (!embeddedCover && prevMeta.coverUpdatedAt) {
    coverUpdatedAt = prevMeta.coverUpdatedAt;
  }

  writeBufferAtomic(path.join(pluginDir, 'package.zip'), cleanZipBuf);
  writeJsonAtomic(path.join(pluginDir, 'manifest.json'), manifest);
  writeJsonAtomic(path.join(pluginDir, 'meta.json'), {
    enabled: typeof options.enabled === 'boolean' ? options.enabled : prevMeta.enabled !== false,
    downloads: Number(prevMeta.downloads || 0),
    updatedAt: new Date().toISOString(),
    fileCount: sortedPaths.length,
    files: sortedPaths,
    fileEntries,
    sha256,
    sizeBytes,
    hasCover,
    coverUpdatedAt: hasCover ? coverUpdatedAt : 0,
  });

  return { manifest, sha256, sizeBytes, fileCount: sortedPaths.length, files: sortedPaths, hasCover };
}

function buildSeedPomodoroZip() {
  const manifest = {
    id: 'pomodoro-lite',
    name: '番茄专注钟',
    version: '1.1.0',
    author: 'DeskDock 官方',
    description: '多文件标准 ZIP 示例插件：25 分钟番茄工作法倒计时，支持固定到桌面作为透明专注浮窗。',
    category: 'efficiency',
    iconName: 'timer',
    accentColor: '#2563eb',
    cover: 'cover.svg',
    permissions: ['notify'],
    settingsSchema: [],
  };
  const coverSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" fill="none">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="640" y2="360" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#18181b"/>
      <stop offset="100%" stop-color="#27272a"/>
    </linearGradient>
    <linearGradient id="ring" x1="230" y1="84" x2="410" y2="276" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#60a5fa"/>
      <stop offset="100%" stop-color="#2563eb"/>
    </linearGradient>
  </defs>
  <rect width="640" height="360" fill="url(#bg)"/>
  <g opacity="0.16" stroke="#a1a1aa" stroke-width="1">
    <path d="M0 90H640M0 180H640M0 270H640M160 0V360M320 0V360M480 0V360"/>
  </g>
  <rect x="148" y="64" width="344" height="232" rx="22" fill="#09090b" fill-opacity="0.72" stroke="#3f3f46"/>
  <circle cx="320" cy="176" r="68" stroke="#27272a" stroke-width="10"/>
  <circle cx="320" cy="176" r="68" stroke="url(#ring)" stroke-width="10" stroke-linecap="round" stroke-dasharray="320 440" transform="rotate(-90 320 176)"/>
  <text x="320" y="185" text-anchor="middle" fill="#fafafa" font-family="Segoe UI, system-ui, sans-serif" font-size="30" font-weight="700" letter-spacing="2">25:00</text>
  <text x="320" y="210" text-anchor="middle" fill="#a1a1aa" font-family="Segoe UI, system-ui, sans-serif" font-size="12">FOCUS SESSION</text>
  <rect x="252" y="256" width="136" height="10" rx="5" fill="#27272a"/>
  <rect x="252" y="256" width="92" height="10" rx="5" fill="#2563eb"/>
</svg>`;
  const indexHtml = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>番茄专注钟</title>
  <link rel="stylesheet" href="./style.css" />
</head>
<body>
  <div class="card">
    <div class="sub" id="mode">专注时段 · 25 分钟</div>
    <div class="time" id="clock">25:00</div>
    <div class="row">
      <button class="primary" id="toggle">开始专注</button>
      <button id="reset">重置</button>
    </div>
  </div>
  <script src="./app.js"></script>
</body>
</html>`;
  const styleCss = `* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: "Segoe UI", "Microsoft YaHei", sans-serif;
  color: var(--text-primary, #f8fafc);
  background: transparent;
  padding: 12px;
  height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  user-select: none;
}
.card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}
.time {
  font-size: 42px;
  font-weight: 800;
  letter-spacing: 2px;
  font-variant-numeric: tabular-nums;
}
.sub { font-size: 12px; opacity: 0.72; }
.row { display: flex; gap: 8px; }
button {
  border: 1px solid rgba(255,255,255,0.18);
  background: rgba(255,255,255,0.12);
  color: inherit;
  padding: 7px 15px;
  border-radius: 10px;
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
}
button.primary {
  background: var(--accent, #e11d48);
  border-color: transparent;
  color: #fff;
}`;
  const appJs = `let total = 25 * 60;
let timer = null;
const clock = document.getElementById('clock');
const toggle = document.getElementById('toggle');
const reset = document.getElementById('reset');

function render() {
  const m = String(Math.floor(total / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  clock.textContent = m + ':' + s;
}

toggle.addEventListener('click', () => {
  if (timer) {
    clearInterval(timer);
    timer = null;
    toggle.textContent = '继续专注';
    return;
  }
  toggle.textContent = '暂停';
  timer = setInterval(() => {
    if (total > 0) {
      total -= 1;
      render();
    } else {
      clearInterval(timer);
      timer = null;
      toggle.textContent = '再来一轮';
      window.DeskDockPlugin?.notify?.('本轮番茄专注已完成，休息一下吧！', 'success');
    }
  }, 1000);
});

reset.addEventListener('click', () => {
  if (timer) { clearInterval(timer); timer = null; }
  total = 25 * 60;
  toggle.textContent = '开始专注';
  render();
});

render();`;

  return createZip([
    { path: 'manifest.json', data: JSON.stringify(manifest, null, 2) },
    { path: 'cover.svg', data: coverSvg },
    { path: 'index.html', data: indexHtml },
    { path: 'style.css', data: styleCss },
    { path: 'app.js', data: appJs },
  ]);
}

function seedInitialData() {
  ensureDir(DATA_DIR);
  ensureDir(PLUGINS_DIR);

  if (!fs.existsSync(ANNOUNCEMENTS_FILE)) {
    const defaultAnnouncements = [
      {
        id: 'ann-qq-group',
        tag: 'QQ群',
        title: '欢迎加入 DeskDock 交流反馈群',
        subtitle: '催更、提需求、插件许愿直达作者，点击一键复制群号',
        actionType: 'copy',
        actionValue: '123456789',
        actionLabel: '复制群号',
        accent: 'rose',
        enabled: true,
        priority: 100,
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'ann-release',
        tag: '公告',
        title: '桌面虚拟整理已支持防强杀守护进程',
        subtitle: '无损不移原文件，一键隐藏原生图标并在异常退出时自动恢复',
        actionType: 'url',
        actionValue: 'https://github.com/cannianwzc/desk-dock/releases',
        actionLabel: '查看更新',
        accent: 'sage',
        enabled: true,
        priority: 80,
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'ann-promo',
        tag: '推广',
        title: 'DeskDock 官方扩展生态持续上新中',
        subtitle: '想定制专属办公插件或商务合作？点右上角「意见反馈」联系我们',
        actionType: 'url',
        actionValue: PUBLIC_URL,
        actionLabel: '了解更多',
        accent: 'dusk',
        enabled: true,
        priority: 60,
        updatedAt: new Date().toISOString(),
      },
    ];
    writeJsonAtomic(ANNOUNCEMENTS_FILE, defaultAnnouncements);
  }

  if (!fs.existsSync(FEEDBACK_FILE)) {
    writeJsonAtomic(FEEDBACK_FILE, []);
  }

  // Migrate any legacy single-file plugin folders into package.zip automatically
  const existingDirs = fs
    .readdirSync(PLUGINS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && VALID_PLUGIN_ID.test(d.name));

  for (const dir of existingDirs) {
    const base = path.join(PLUGINS_DIR, dir.name);
    const zipPath = path.join(base, 'package.zip');
    const manifestPath = path.join(base, 'manifest.json');
    const htmlPath = path.join(base, 'index.html');
    if (!fs.existsSync(zipPath) && fs.existsSync(manifestPath) && fs.existsSync(htmlPath)) {
      if (dir.name === 'pomodoro-lite') {
        ingestPluginZipBuffer(buildSeedPomodoroZip());
      } else {
        const legacyZip = createZip([
          { path: 'manifest.json', data: fs.readFileSync(manifestPath) },
          { path: 'index.html', data: fs.readFileSync(htmlPath) },
        ]);
        ingestPluginZipBuffer(legacyZip);
      }
    }
  }

  // Ensure seeded pomodoro-lite has cover.svg & fileEntries if created before cover support
  const pomoDir = path.join(PLUGINS_DIR, 'pomodoro-lite');
  if (fs.existsSync(pomoDir) && !resolveStoredCover(pomoDir)) {
    ingestPluginZipBuffer(buildSeedPomodoroZip());
  }

  // Seed multi-file official sample plugin if none exists
  const afterDirs = fs
    .readdirSync(PLUGINS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(PLUGINS_DIR, d.name, 'package.zip')));
  if (afterDirs.length === 0) {
    ingestPluginZipBuffer(buildSeedPomodoroZip(), { enabled: true });
  }
}

function listAllPlugins(includeDisabled = false) {
  ensureDir(PLUGINS_DIR);
  const dirs = fs.readdirSync(PLUGINS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  const out = [];
  for (const dir of dirs) {
    if (!VALID_PLUGIN_ID.test(dir.name)) continue;
    const base = path.join(PLUGINS_DIR, dir.name);
    const manifestPath = path.join(base, 'manifest.json');
    const zipPath = path.join(base, 'package.zip');
    const metaPath = path.join(base, 'meta.json');
    if (!fs.existsSync(manifestPath) || !fs.existsSync(zipPath)) continue;

    const manifest = readJsonSafe(manifestPath, null);
    if (!manifest || manifest.id !== dir.name) continue;
    const meta = readJsonSafe(metaPath, { enabled: true, downloads: 0, updatedAt: '' });
    if (!includeDisabled && meta.enabled === false) continue;

    const zipBuf = fs.readFileSync(zipPath);
    const sha256 = meta.sha256 || sha256Hex(zipBuf);
    const sizeBytes = zipBuf.length;
    const storedCover = resolveStoredCover(base);
    const coverUrl = storedCover
      ? `/api/modules/${dir.name}/cover?v=${Number(meta.coverUpdatedAt || 1)}`
      : null;
    out.push({
      ...manifest,
      packageFormat: 'zip',
      sizeBytes,
      sha256,
      fileCount: Number(meta.fileCount || 0),
      coverUrl,
      updatedAt: meta.updatedAt || new Date().toISOString(),
      ...(includeDisabled
        ? {
            enabled: meta.enabled !== false,
            downloads: Number(meta.downloads || 0),
            files: Array.isArray(meta.files) ? meta.files : [],
            fileEntries: Array.isArray(meta.fileEntries) ? meta.fileEntries : [],
          }
        : {}),
    });
  }
  out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return out;
}

function loadPluginZipPackage(pluginId, countDownload = true) {
  if (!VALID_PLUGIN_ID.test(pluginId)) return null;
  const base = path.join(PLUGINS_DIR, pluginId);
  const manifestPath = path.join(base, 'manifest.json');
  const zipPath = path.join(base, 'package.zip');
  const metaPath = path.join(base, 'meta.json');
  if (!fs.existsSync(manifestPath) || !fs.existsSync(zipPath)) return null;

  const manifest = readJsonSafe(manifestPath, null);
  const meta = readJsonSafe(metaPath, { enabled: true, downloads: 0, updatedAt: '' });
  if (!manifest) return null;
  if (countDownload && meta.enabled === false) return null;

  const zipBuffer = fs.readFileSync(zipPath);
  const sizeBytes = zipBuffer.length;
  const sha256 = sha256Hex(zipBuffer);

  if (countDownload) {
    meta.downloads = Number(meta.downloads || 0) + 1;
    writeJsonAtomic(metaPath, meta);
  }

  return {
    format: 'zip',
    manifest,
    zipBuffer,
    zipBase64: zipBuffer.toString('base64'),
    sha256,
    sizeBytes,
    fileCount: Number(meta.fileCount || 0),
  };
}

function getAnnouncements(includeDisabled = false) {
  const list = readJsonSafe(ANNOUNCEMENTS_FILE, []);
  const filtered = includeDisabled ? list : list.filter((item) => item.enabled !== false);
  return [...filtered].sort((a, b) => Number(b.priority || 0) - Number(a.priority || 0));
}

function sanitizeAnnouncementInput(raw, existingId) {
  const title = String(raw?.title || '').trim().slice(0, 60);
  if (!title) {
    throw new Error('公告标题不能为空');
  }
  const subtitle = String(raw?.subtitle || '').trim().slice(0, 140);
  const tag = String(raw?.tag || '公告').trim().slice(0, 12) || '公告';
  const actionType = VALID_ACTION_TYPES.has(raw?.actionType) ? raw.actionType : 'none';
  const actionValue = String(raw?.actionValue || '').trim().slice(0, 300);
  const actionLabel = String(raw?.actionLabel || '').trim().slice(0, 16);
  const accent = VALID_ACCENTS.has(raw?.accent) ? raw.accent : 'rose';
  const priority = Number.isFinite(Number(raw?.priority)) ? Number(raw.priority) : 50;
  const enabled = raw?.enabled !== false;

  if (actionType === 'url' && actionValue && !/^https?:\/\//i.test(actionValue)) {
    throw new Error('外链跳转地址必须以 http:// 或 https:// 开头');
  }

  return {
    id: existingId || `ann-${crypto.randomBytes(4).toString('hex')}`,
    tag,
    title,
    subtitle,
    actionType,
    actionValue,
    actionLabel,
    accent,
    enabled,
    priority,
    updatedAt: new Date().toISOString(),
  };
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function checkFeedbackRateLimit(ip) {
  const now = Date.now();
  const key = sha256Hex(ip).slice(0, 16);
  const list = (feedbackRateBuckets.get(key) || []).filter((ts) => now - ts < FEEDBACK_WINDOW_MS);
  if (list.length >= FEEDBACK_LIMIT_PER_WINDOW) {
    feedbackRateBuckets.set(key, list);
    return false;
  }
  list.push(now);
  feedbackRateBuckets.set(key, list);
  return true;
}

async function notifyWebhook(record) {
  if (!FEEDBACK_WEBHOOK_URL) return;
  try {
    const text = `[DeskDock 新反馈] (${record.category})\n内容：${record.content}\n联系方式：${record.contact || '未留'}\n环境：${record.appVersion || '-'} / ${record.platform || '-'}`;
    await fetch(FEEDBACK_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        msg_type: 'text',
        content: { text },
        text,
        feedback: record,
      }),
    });
  } catch (err) {
    console.warn('[DeskDock Hub] Webhook notify failed:', err?.message || err);
  }
}

function readRequestBuffer(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error(`请求体过大（上限 ${Math.round(maxBytes / (1024 * 1024))}MB）`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readRequestText(req, maxBytes = MAX_JSON_BODY_BYTES) {
  const buf = await readRequestBuffer(req, maxBytes);
  return buf.toString('utf8');
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Token',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function isAdminAuthorized(req) {
  const headerToken = String(req.headers['x-admin-token'] || '');
  if (!headerToken || !ADMIN_TOKEN) return false;
  const a = Buffer.from(headerToken, 'utf8');
  const b = Buffer.from(ADMIN_TOKEN, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function requireAdmin(req, res) {
  if (!isAdminAuthorized(req)) {
    sendJson(res, 401, { error: '管理口令无效或未登录' });
    return false;
  }
  return true;
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Token',
      });
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';

    // 1. 健康检查
    if (req.method === 'GET' && pathname === '/health') {
      sendJson(res, 200, {
        ok: true,
        service: 'deskdock-hub',
        storeName: STORE_NAME,
        publicUrl: PUBLIC_URL,
        time: new Date().toISOString(),
      });
      return;
    }

    // 2. 管理后台页面 & 壁纸静态资源
    if (req.method === 'GET' && (pathname === '/' || pathname === '/admin')) {
      const html = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(html);
      return;
    }

    const wpMatch = pathname.match(/^\/assets\/wallpaper-(dark|light)$/);
    if (req.method === 'GET' && wpMatch) {
      const found = resolveWallpaper(wpMatch[1]);
      if (!found) {
        sendJson(res, 404, { error: '壁纸未就绪' });
        return;
      }
      const buf = fs.readFileSync(found.path);
      res.writeHead(200, {
        'Content-Type': found.mime,
        'Content-Length': String(buf.length),
        'Cache-Control': 'no-cache',
      });
      res.end(buf);
      return;
    }

    // 3. 客户端公开接口：商店目录 + 顶部固定轮播公告
    if (req.method === 'GET' && pathname === '/api/modules') {
      sendJson(res, 200, {
        storeName: STORE_NAME,
        apiVersion: 2,
        announcements: getAnnouncements(false),
        modules: listAllPlugins(false),
      });
      return;
    }

    // 4a. 客户端公开接口：下载单个插件 ZIP 包（JSON 封装，兼容既有协议）
    const pkgMatch = pathname.match(/^\/api\/modules\/([a-z0-9][a-z0-9-]{0,27})\/package$/);
    if (req.method === 'GET' && pkgMatch) {
      const pkg = loadPluginZipPackage(pkgMatch[1], true);
      if (!pkg) {
        sendJson(res, 404, { error: '未找到该模块或模块已下架' });
        return;
      }
      sendJson(res, 200, {
        format: pkg.format,
        manifest: pkg.manifest,
        zipBase64: pkg.zipBase64,
        sha256: pkg.sha256,
        sizeBytes: pkg.sizeBytes,
        fileCount: pkg.fileCount,
      });
      return;
    }

    // 4b. 客户端公开接口：直接下载原始 .zip 二进制包
    const dlMatch = pathname.match(/^\/api\/modules\/([a-z0-9][a-z0-9-]{0,27})\/download$/);
    if (req.method === 'GET' && dlMatch) {
      const pkg = loadPluginZipPackage(dlMatch[1], true);
      if (!pkg) {
        sendJson(res, 404, { error: '未找到该模块或模块已下架' });
        return;
      }
      const filename = `${pkg.manifest.id}-${pkg.manifest.version}.zip`;
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(pkg.zipBuffer.length),
        'X-Package-Sha256': pkg.sha256,
        'Cache-Control': 'no-store',
      });
      res.end(pkg.zipBuffer);
      return;
    }

    // 4c. 客户端与后台公开接口：获取插件封面图
    const coverMatch = pathname.match(/^\/api\/modules\/([a-z0-9][a-z0-9-]{0,27})\/cover$/);
    if (req.method === 'GET' && coverMatch) {
      const pluginDir = path.join(PLUGINS_DIR, coverMatch[1]);
      const found = resolveStoredCover(pluginDir);
      if (!found) {
        sendJson(res, 404, { error: '该插件暂无封面图' });
        return;
      }
      const imgBuf = fs.readFileSync(found.path);
      res.writeHead(200, {
        'Content-Type': found.mime,
        'Content-Length': String(imgBuf.length),
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(imgBuf);
      return;
    }

    // 5. 客户端公开接口：提交意见反馈
    if (req.method === 'POST' && pathname === '/api/feedback') {
      const ip = getClientIp(req);
      if (!checkFeedbackRateLimit(ip)) {
        sendJson(res, 429, { error: '提交过于频繁，请稍后再试' });
        return;
      }
      const bodyRaw = await readRequestText(req);
      let body;
      try {
        body = JSON.parse(bodyRaw || '{}');
      } catch {
        sendJson(res, 400, { error: 'JSON 格式错误' });
        return;
      }

      const category = VALID_FEEDBACK_CATEGORIES.has(body.category) ? body.category : 'feature';
      const content = String(body.content || '').trim();
      if (content.length < 4 || content.length > 1200) {
        sendJson(res, 400, { error: '反馈内容长度需在 4～1200 字之间' });
        return;
      }
      const contact = String(body.contact || '').trim().slice(0, 120);
      const appVersion = String(body.appVersion || '').trim().slice(0, 32);
      const platform = String(body.platform || '').trim().slice(0, 32);

      const record = {
        id: `fb-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
        category,
        content,
        contact,
        appVersion,
        platform,
        status: 'open',
        createdAt: new Date().toISOString(),
        ipHash: sha256Hex(ip).slice(0, 12),
      };

      const list = readJsonSafe(FEEDBACK_FILE, []);
      list.unshift(record);
      writeJsonAtomic(FEEDBACK_FILE, list.slice(0, 5000));
      void notifyWebhook(record);

      sendJson(res, 201, {
        ok: true,
        id: record.id,
        createdAt: record.createdAt,
      });
      return;
    }

    // ================= 管理员后台 API =================

    if (req.method === 'GET' && pathname === '/api/admin/overview') {
      if (!requireAdmin(req, res)) return;
      const plugins = listAllPlugins(true);
      const announcements = getAnnouncements(true);
      const feedback = readJsonSafe(FEEDBACK_FILE, []);
      const totalDownloads = plugins.reduce((sum, p) => sum + Number(p.downloads || 0), 0);
      sendJson(res, 200, {
        storeName: STORE_NAME,
        publicUrl: PUBLIC_URL,
        startedAt: SERVER_STARTED_AT,
        totalDownloads,
        plugins,
        announcements,
        feedback,
      });
      return;
    }

    // 公告 CRUD
    if (req.method === 'POST' && pathname === '/api/admin/announcements') {
      if (!requireAdmin(req, res)) return;
      const body = JSON.parse((await readRequestText(req)) || '{}');
      const item = sanitizeAnnouncementInput(body);
      const list = readJsonSafe(ANNOUNCEMENTS_FILE, []);
      list.push(item);
      writeJsonAtomic(ANNOUNCEMENTS_FILE, list);
      sendJson(res, 201, { ok: true, item, announcements: getAnnouncements(true) });
      return;
    }

    const annMatch = pathname.match(/^\/api\/admin\/announcements\/([a-zA-Z0-9_-]+)$/);
    if (annMatch && req.method === 'PUT') {
      if (!requireAdmin(req, res)) return;
      const id = annMatch[1];
      const body = JSON.parse((await readRequestText(req)) || '{}');
      const list = readJsonSafe(ANNOUNCEMENTS_FILE, []);
      const idx = list.findIndex((a) => a.id === id);
      if (idx < 0) {
        sendJson(res, 404, { error: '公告不存在' });
        return;
      }
      list[idx] = sanitizeAnnouncementInput(body, id);
      writeJsonAtomic(ANNOUNCEMENTS_FILE, list);
      sendJson(res, 200, { ok: true, item: list[idx], announcements: getAnnouncements(true) });
      return;
    }

    if (annMatch && req.method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const id = annMatch[1];
      const list = readJsonSafe(ANNOUNCEMENTS_FILE, []);
      const next = list.filter((a) => a.id !== id);
      writeJsonAtomic(ANNOUNCEMENTS_FILE, next);
      sendJson(res, 200, { ok: true, announcements: getAnnouncements(true) });
      return;
    }

    // 反馈状态更新与删除
    const fbMatch = pathname.match(/^\/api\/admin\/feedback\/([a-zA-Z0-9_-]+)$/);
    if (fbMatch && req.method === 'PATCH') {
      if (!requireAdmin(req, res)) return;
      const id = fbMatch[1];
      const body = JSON.parse((await readRequestText(req)) || '{}');
      const list = readJsonSafe(FEEDBACK_FILE, []);
      const target = list.find((f) => f.id === id);
      if (!target) {
        sendJson(res, 404, { error: '反馈不存在' });
        return;
      }
      if (body.status === 'open' || body.status === 'resolved') {
        target.status = body.status;
      }
      writeJsonAtomic(FEEDBACK_FILE, list);
      sendJson(res, 200, { ok: true, feedback: list });
      return;
    }

    if (fbMatch && req.method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const id = fbMatch[1];
      const list = readJsonSafe(FEEDBACK_FILE, []);
      const next = list.filter((f) => f.id !== id);
      writeJsonAtomic(FEEDBACK_FILE, next);
      sendJson(res, 200, { ok: true, feedback: next });
      return;
    }

    // 插件 ZIP 整包上传（禁止在线编辑源码）
    if (req.method === 'POST' && pathname === '/api/admin/plugins/upload') {
      if (!requireAdmin(req, res)) return;
      const zipBuffer = await readRequestBuffer(req, MAX_ZIP_UPLOAD_BYTES);
      if (zipBuffer.length < 22) {
        sendJson(res, 400, { error: '请上传完整的插件 .zip 压缩包' });
        return;
      }
      const result = ingestPluginZipBuffer(zipBuffer);
      sendJson(res, 201, {
        ok: true,
        uploaded: {
          id: result.manifest.id,
          name: result.manifest.name,
          version: result.manifest.version,
          fileCount: result.fileCount,
          sizeBytes: result.sizeBytes,
          sha256: result.sha256,
        },
        plugins: listAllPlugins(true),
      });
      return;
    }

    // 下载标准示例插件 ZIP 模板（方便开发者参考打包结构）
    if (req.method === 'GET' && pathname === '/api/admin/plugins/sample-template') {
      if (!requireAdmin(req, res)) return;
      const sampleBuf = buildSeedPomodoroZip();
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="pomodoro-lite-template.zip"',
        'Content-Length': String(sampleBuf.length),
        'Cache-Control': 'no-store',
      });
      res.end(sampleBuf);
      return;
    }

    // 管理员下载已上传插件的原始 .zip 包（不计下载次数）
    const adminPluginDlMatch = pathname.match(
      /^\/api\/admin\/plugins\/([a-z0-9][a-z0-9-]{0,27})\/download$/,
    );
    if (adminPluginDlMatch && req.method === 'GET') {
      if (!requireAdmin(req, res)) return;
      const pkg = loadPluginZipPackage(adminPluginDlMatch[1], false);
      if (!pkg) {
        sendJson(res, 404, { error: '插件不存在' });
        return;
      }
      const filename = `${pkg.manifest.id}-${pkg.manifest.version}.zip`;
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(pkg.zipBuffer.length),
        'Cache-Control': 'no-store',
      });
      res.end(pkg.zipBuffer);
      return;
    }

    // 管理员上传 / 更换插件封面图（PNG / JPG / WEBP / SVG，上限 2MB）
    const adminCoverMatch = pathname.match(
      /^\/api\/admin\/plugins\/([a-z0-9][a-z0-9-]{0,27})\/cover$/,
    );
    if (adminCoverMatch && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const id = adminCoverMatch[1];
      const pluginDir = path.join(PLUGINS_DIR, id);
      if (!fs.existsSync(path.join(pluginDir, 'manifest.json'))) {
        sendJson(res, 404, { error: '插件不存在' });
        return;
      }
      const ext = detectCoverExtFromHeader(req.headers['content-type']);
      if (!ext) {
        sendJson(res, 400, { error: '封面图仅支持 PNG / JPG / WEBP / SVG 格式' });
        return;
      }
      const imgBuf = await readRequestBuffer(req, MAX_COVER_UPLOAD_BYTES);
      if (imgBuf.length === 0) {
        sendJson(res, 400, { error: '封面图文件为空' });
        return;
      }
      clearStoredCovers(pluginDir);
      writeBufferAtomic(path.join(pluginDir, `cover${ext}`), imgBuf);
      const metaPath = path.join(pluginDir, 'meta.json');
      const meta = readJsonSafe(metaPath, { enabled: true, downloads: 0, updatedAt: '' });
      meta.hasCover = true;
      meta.coverUpdatedAt = Date.now();
      meta.updatedAt = new Date().toISOString();
      writeJsonAtomic(metaPath, meta);
      sendJson(res, 200, { ok: true, plugins: listAllPlugins(true) });
      return;
    }

    if (adminCoverMatch && req.method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const id = adminCoverMatch[1];
      const pluginDir = path.join(PLUGINS_DIR, id);
      if (fs.existsSync(pluginDir)) {
        clearStoredCovers(pluginDir);
        const metaPath = path.join(pluginDir, 'meta.json');
        const meta = readJsonSafe(metaPath, { enabled: true, downloads: 0, updatedAt: '' });
        meta.hasCover = false;
        meta.coverUpdatedAt = 0;
        writeJsonAtomic(metaPath, meta);
      }
      sendJson(res, 200, { ok: true, plugins: listAllPlugins(true) });
      return;
    }

    // 管理员上传 / 恢复自定义后台壁纸（深色 / 浅色独立）
    const adminWpMatch = pathname.match(/^\/api\/admin\/wallpaper\/(dark|light)$/);
    if (adminWpMatch && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const targetTheme = adminWpMatch[1];
      const ext = detectCoverExtFromHeader(req.headers['content-type']);
      if (!ext) {
        sendJson(res, 400, { error: '壁纸仅支持 PNG / JPG / WEBP / SVG 格式' });
        return;
      }
      const imgBuf = await readRequestBuffer(req, MAX_WALLPAPER_UPLOAD_BYTES);
      if (imgBuf.length === 0) {
        sendJson(res, 400, { error: '壁纸文件为空' });
        return;
      }
      clearCustomWallpaper(targetTheme);
      writeBufferAtomic(path.join(DATA_DIR, `wallpaper-${targetTheme}${ext}`), imgBuf);
      sendJson(res, 200, { ok: true, theme: targetTheme, updatedAt: Date.now() });
      return;
    }

    if (adminWpMatch && req.method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const targetTheme = adminWpMatch[1];
      clearCustomWallpaper(targetTheme);
      sendJson(res, 200, { ok: true, theme: targetTheme, updatedAt: Date.now() });
      return;
    }

    const pluginMatch = pathname.match(/^\/api\/admin\/plugins\/([a-z0-9][a-z0-9-]{0,27})$/);
    if (pluginMatch && req.method === 'PATCH') {
      if (!requireAdmin(req, res)) return;
      const id = pluginMatch[1];
      const body = JSON.parse((await readRequestText(req)) || '{}');
      const metaPath = path.join(PLUGINS_DIR, id, 'meta.json');
      if (!fs.existsSync(path.join(PLUGINS_DIR, id, 'manifest.json'))) {
        sendJson(res, 404, { error: '插件不存在' });
        return;
      }
      const meta = readJsonSafe(metaPath, { enabled: true, downloads: 0, updatedAt: '' });
      if (typeof body.enabled === 'boolean') {
        meta.enabled = body.enabled;
      }
      meta.updatedAt = new Date().toISOString();
      writeJsonAtomic(metaPath, meta);
      sendJson(res, 200, { ok: true, plugins: listAllPlugins(true) });
      return;
    }

    if (pluginMatch && req.method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const id = pluginMatch[1];
      const pluginDir = path.join(PLUGINS_DIR, id);
      if (fs.existsSync(pluginDir)) {
        fs.rmSync(pluginDir, { recursive: true, force: true });
      }
      sendJson(res, 200, { ok: true, plugins: listAllPlugins(true) });
      return;
    }

    sendJson(res, 404, { error: 'Not Found' });
  } catch (err) {
    console.error('[DeskDock Hub] Request error:', err);
    sendJson(res, 400, { error: err instanceof Error ? err.message : '请求处理失败' });
  }
});

seedInitialData();
server.listen(PORT, HOST, () => {
  console.log(`[DeskDock Hub] 服务已启动: http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}`);
  console.log(`[DeskDock Hub] 管理后台:   http://127.0.0.1:${PORT}/admin`);
  console.log(`[DeskDock Hub] 计划域名:   ${PUBLIC_URL}`);
  console.log(`[DeskDock Hub] 数据目录:   ${DATA_DIR}`);
});
