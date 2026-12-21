import zlib from 'node:zlib';

const MAX_ZIP_FILES = 200;
const MAX_UNZIPPED_TOTAL_BYTES = 20 * 1024 * 1024; // 20MB anti zip-bomb limit
const FORBIDDEN_EXTENSIONS = new Set([
  '.exe',
  '.dll',
  '.bat',
  '.cmd',
  '.ps1',
  '.sh',
  '.msi',
  '.vbs',
  '.scr',
  '.com',
  '.pif',
  '.reg',
]);

// Precompute standard IEEE 802.3 CRC32 table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function sanitizeZipPath(rawName) {
  const normalized = String(rawName || '')
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '');
  if (!normalized || normalized.endsWith('/')) {
    return null; // directory entry
  }
  if (
    normalized.includes('\0') ||
    normalized.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalized)
  ) {
    throw new Error(`压缩包包含非法绝对路径：${rawName}`);
  }
  const segments = normalized.split('/').filter((s) => s.length > 0 && s !== '.');
  if (segments.length === 0) return null;
  if (segments.some((s) => s === '..')) {
    throw new Error(`压缩包包含路径穿越条目：${rawName}`);
  }
  // Ignore macOS metadata clutter
  if (segments[0] === '__MACOSX' || segments[segments.length - 1] === '.DS_Store') {
    return null;
  }
  const cleanPath = segments.join('/');
  const dotIdx = cleanPath.lastIndexOf('.');
  if (dotIdx >= 0) {
    const ext = cleanPath.slice(dotIdx).toLowerCase();
    if (FORBIDDEN_EXTENSIONS.has(ext)) {
      throw new Error(`压缩包禁止包含可执行或脚本文件：${cleanPath}`);
    }
  }
  return cleanPath;
}

/**
 * Parses a standard ZIP archive (Store method 0 / Deflate method 8) with strict security limits.
 * Automatically strips a single common wrapper directory if all files share one top-level folder
 * and manifest.json sits directly inside it.
 */
export function parseZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
    throw new Error('无效的 ZIP 压缩包文件');
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from the tail
  const minOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('无法解析 ZIP 目录尾，请确认上传的是标准 .zip 文件');
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries === 0) {
    throw new Error('ZIP 压缩包为空');
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('ZIP 中央目录偏移异常，文件可能已损坏');
  }

  const rawEntries = [];
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('ZIP 中央目录条目损坏');
    }
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const expectedCrc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const nameBuf = buffer.subarray(cursor + 46, cursor + 46 + nameLen);
    const rawName = nameBuf.toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    if (flags & 0x0001) {
      throw new Error('不支持加密的 ZIP 压缩包，请取消密码后重新打包');
    }

    const cleanName = sanitizeZipPath(rawName);
    if (!cleanName) continue;

    if (rawEntries.length >= MAX_ZIP_FILES) {
      throw new Error(`插件包文件数量超出安全上限（最多 ${MAX_ZIP_FILES} 个文件）`);
    }
    if (uncompressedSize > MAX_UNZIPPED_TOTAL_BYTES) {
      throw new Error(`单文件体积超过 20MB 限制：${cleanName}`);
    }

    if (
      localHeaderOffset + 30 > buffer.length ||
      buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      throw new Error(`ZIP 本地文件头损坏：${cleanName}`);
    }
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) {
      throw new Error(`ZIP 文件数据截断：${cleanName}`);
    }

    const compressedData = buffer.subarray(dataStart, dataEnd);
    let content;
    if (method === 0) {
      content = Buffer.from(compressedData);
    } else if (method === 8) {
      content = zlib.inflateRawSync(compressedData, {
        maxOutputLength: MAX_UNZIPPED_TOTAL_BYTES - totalUncompressed,
      });
    } else {
      throw new Error(`不支持的 ZIP 压缩方式 (${method})，请使用标准 Deflate/Store 压缩`);
    }

    totalUncompressed += content.length;
    if (totalUncompressed > MAX_UNZIPPED_TOTAL_BYTES) {
      throw new Error('插件包解压后总体积超过 20MB 安全上限');
    }

    if (crc32(content) !== expectedCrc) {
      throw new Error(`文件 CRC32 校验失败：${cleanName}`);
    }

    rawEntries.push({ path: cleanName, data: content });
  }

  if (rawEntries.length === 0) {
    throw new Error('ZIP 压缩包内没有有效文件');
  }

  // Strip a single common root folder if manifest.json sits one level down (e.g. my-plugin/manifest.json)
  const hasRootManifest = rawEntries.some((e) => e.path === 'manifest.json');
  let entries = rawEntries;
  if (!hasRootManifest) {
    const firstPrefix = rawEntries[0].path.split('/')[0];
    const allSharePrefix =
      firstPrefix &&
      rawEntries.every((e) => e.path.startsWith(`${firstPrefix}/`));
    if (allSharePrefix) {
      entries = rawEntries.map((e) => ({
        path: e.path.slice(firstPrefix.length + 1),
        data: e.data,
      }));
    }
  }

  const map = new Map();
  for (const entry of entries) {
    if (!entry.path) continue;
    map.set(entry.path, entry.data);
  }
  return map;
}

/**
 * Creates a clean standard Deflate ZIP buffer from a list of { path, data } entries.
 */
export function createZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.path, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8');
    const crc = crc32(rawBuf);
    const compressed = zlib.deflateRawSync(rawBuf, { level: 6 });

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}
