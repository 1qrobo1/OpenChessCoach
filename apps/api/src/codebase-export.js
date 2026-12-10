const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { promisify } = require('node:util');

const deflateRawAsync = promisify(zlib.deflateRaw);

const MAX_SINGLE_FILE_BYTES = 25 * 1024 * 1024;
const ARCHIVE_ROOT_PREFIX = 'openchesscoach';

// Directories excluded from the codebase archive: dependencies, VCS/runtime
// artifacts, protected datasets (AGENTS.md), build outputs, and multi-GB
// external data dumps that do not belong in a source ZIP download.
const EXCLUDED_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  '.aistudio',
  '.playwright-cli',
  '.occ',
  '.stockfish-extract',
  'shots-nav',
  'audit'
]);

const EXCLUDED_REL_PATHS = new Set([
  'packages/chess-core/data',
  'apps/web/dist',
  'apps/web/screenshots',
  'OpenChessCoach/1qschool1-collection',
  'public/assets/aistudio',
  'chessigma-analysis/dataset.json',
  'chessigma-analysis/brilliant-cache.json',
  'stockfish.exe',
  'stockfish-windows.zip',
  'dev.log'
]);

const EXCLUDED_EXTENSIONS = new Set([
  '.onnx',
  '.pth',
  '.tgz',
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.jks'
]);

const ALREADY_COMPRESSED_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.woff2', '.woff', '.gz', '.zip', '.br', '.mp4', '.webm'
]);

const SECRET_BASENAME_PATTERNS = [
  /^\.env(?:\..+)?$/i,
  /^\.npmrc$/i,
  /^\.netrc$/i,
  /^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?$/i,
  /^service[-_]?account.*\.json$/i,
  /.*credentials.*\.json$/i,
  /^secrets?\.(?:json|ya?ml|toml|env)$/i
];

function toPosixRelative(relPath) {
  return String(relPath || '').split(path.sep).join('/').replace(/^\/+|\/+$/g, '');
}

/**
 * Pure policy check determining whether a repository-relative path should be
 * excluded from the exported ZIP archive.
 */
function shouldExcludePath(relPath, { isDirectory = false } = {}) {
  const posix = toPosixRelative(relPath);
  if (!posix) return false;

  const segments = posix.split('/');
  const baseName = segments[segments.length - 1];

  // Never traverse outside the repository root.
  if (segments.includes('..')) return true;

  // Block protected or unwanted exact relative paths and anything beneath them.
  for (const blocked of EXCLUDED_REL_PATHS) {
    if (posix === blocked || posix.startsWith(`${blocked}/`)) return true;
  }

  // Block directory names anywhere in the tree.
  for (const seg of segments) {
    if (EXCLUDED_DIR_NAMES.has(seg)) return true;
  }

  if (isDirectory) return false;

  // Allow .env.example explicitly while blocking all real .env* secret files.
  if (baseName.toLowerCase() === '.env.example') return false;

  for (const pattern of SECRET_BASENAME_PATTERNS) {
    if (pattern.test(baseName)) return true;
  }

  // Block chessigma-analysis temp/log files matching .gitignore.
  if (posix.startsWith('chessigma-analysis/') && (baseName.endsWith('.tmp') || baseName.endsWith('.log'))) {
    return true;
  }

  const ext = path.extname(baseName).toLowerCase();
  if (EXCLUDED_EXTENSIONS.has(ext)) return true;

  return false;
}

/**
 * Encodes a JS Date into MS-DOS 16-bit time and date fields for ZIP headers.
 */
function encodeDosDateTime(dateInput) {
  const d = dateInput instanceof Date && !Number.isNaN(dateInput.getTime()) ? dateInput : new Date();
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const dosTime = ((d.getHours() & 0x1f) << 11)
    | ((d.getMinutes() & 0x3f) << 5)
    | ((Math.floor(d.getSeconds() / 2)) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9)
    | (((d.getMonth() + 1) & 0x0f) << 5)
    | (d.getDate() & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Walks the repository root safely without following symlinks and returns a
 * deterministic, sorted list of files eligible for export.
 */
async function collectExportFiles(repoRoot, options = {}) {
  const resolvedRoot = path.resolve(repoRoot);
  const maxFileBytes = Number.isFinite(options.maxFileBytes) ? options.maxFileBytes : MAX_SINGLE_FILE_BYTES;
  const files = [];
  let totalBytes = 0;
  let skippedLargeFiles = 0;

  async function walk(currentDir, relPrefix) {
    let entries;
    try {
      entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
    } catch (_error) {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const relPosix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const fullPath = path.resolve(currentDir, entry.name);

      // Strict containment check: resolved path must remain inside repoRoot.
      if (!fullPath.startsWith(resolvedRoot + path.sep)) continue;

      let stat;
      try {
        stat = await fs.promises.lstat(fullPath);
      } catch (_error) {
        continue;
      }

      // Never follow symlinks to prevent escaping the repository root.
      if (stat.isSymbolicLink()) continue;

      if (stat.isDirectory()) {
        if (shouldExcludePath(relPosix, { isDirectory: true })) continue;
        await walk(fullPath, relPosix);
      } else if (stat.isFile()) {
        if (shouldExcludePath(relPosix, { isDirectory: false })) continue;
        if (stat.size > maxFileBytes) {
          skippedLargeFiles += 1;
          continue;
        }
        totalBytes += stat.size;
        files.push({
          relPath: relPosix,
          fullPath,
          size: stat.size,
          mtime: stat.mtime,
          mode: stat.mode
        });
      }
    }
  }

  await walk(resolvedRoot, '');
  return {
    root: resolvedRoot,
    files,
    fileCount: files.length,
    totalBytes,
    skippedLargeFiles
  };
}

function buildLocalHeader(nameBuf, { method, dosTime, dosDate, crc, compressedSize, uncompressedSize }) {
  const header = Buffer.alloc(30 + nameBuf.length);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4); // version needed: 2.0
  header.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
  header.writeUInt16LE(method, 8);
  header.writeUInt16LE(dosTime, 10);
  header.writeUInt16LE(dosDate, 12);
  header.writeUInt32LE(crc >>> 0, 14);
  header.writeUInt32LE(compressedSize >>> 0, 18);
  header.writeUInt32LE(uncompressedSize >>> 0, 22);
  header.writeUInt16LE(nameBuf.length, 26);
  header.writeUInt16LE(0, 28); // extra field length
  nameBuf.copy(header, 30);
  return header;
}

function buildCentralHeader(nameBuf, { method, dosTime, dosDate, crc, compressedSize, uncompressedSize, externalAttrs, localOffset }) {
  const header = Buffer.alloc(46 + nameBuf.length);
  header.writeUInt32LE(0x02014b50, 0);
  header.writeUInt16LE((3 << 8) | 20, 4); // version made by: Unix + 2.0
  header.writeUInt16LE(20, 6); // version needed: 2.0
  header.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
  header.writeUInt16LE(method, 10);
  header.writeUInt16LE(dosTime, 12);
  header.writeUInt16LE(dosDate, 14);
  header.writeUInt32LE(crc >>> 0, 16);
  header.writeUInt32LE(compressedSize >>> 0, 20);
  header.writeUInt32LE(uncompressedSize >>> 0, 24);
  header.writeUInt16LE(nameBuf.length, 28);
  header.writeUInt16LE(0, 30); // extra length
  header.writeUInt16LE(0, 32); // comment length
  header.writeUInt16LE(0, 34); // disk number start
  header.writeUInt16LE(0, 36); // internal attrs
  header.writeUInt32LE(externalAttrs >>> 0, 38);
  header.writeUInt32LE(localOffset >>> 0, 42);
  nameBuf.copy(header, 46);
  return header;
}

function buildEndOfCentralDirectory({ entryCount, centralSize, centralOffset }) {
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entryCount & 0xffff, 8);
  eocd.writeUInt16LE(entryCount & 0xffff, 10);
  eocd.writeUInt32LE(centralSize >>> 0, 12);
  eocd.writeUInt32LE(centralOffset >>> 0, 16);
  eocd.writeUInt16LE(0, 20);
  return eocd;
}

function writeChunk(stream, buffer) {
  return new Promise((resolve, reject) => {
    if (stream.destroyed || stream.writableEnded) {
      resolve();
      return;
    }
    const ok = stream.write(buffer);
    if (ok) {
      resolve();
      return;
    }
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onError = (err) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      resolve();
    };
    const cleanup = () => {
      stream.removeListener('drain', onDrain);
      stream.removeListener('error', onError);
      stream.removeListener('close', onClose);
    };
    stream.once('drain', onDrain);
    stream.once('error', onError);
    stream.once('close', onClose);
  });
}

/**
 * Streams a standards-compliant ZIP archive for the provided file list directly
 * to a Node.js Writable stream (such as an Express response).
 */
async function streamZipArchive(files, writable, options = {}) {
  const prefix = options.prefix === undefined ? ARCHIVE_ROOT_PREFIX : String(options.prefix || '');
  const signal = options.signal;
  const centralHeaders = [];
  let offset = 0;
  let writtenFiles = 0;

  for (const file of files) {
    if (signal?.aborted || writable.destroyed || writable.writableEnded) {
      return { aborted: true, writtenFiles, totalZipBytes: offset };
    }

    let raw;
    try {
      raw = await fs.promises.readFile(file.fullPath);
    } catch (_error) {
      // Skip files that disappeared between manifest scan and read.
      continue;
    }

    const entryName = prefix ? `${prefix}/${file.relPath}` : file.relPath;
    const nameBuf = Buffer.from(entryName, 'utf8');
    const crc = zlib.crc32(raw);
    const ext = path.extname(file.relPath).toLowerCase();

    let method = 0;
    let payload = raw;
    if (raw.length > 0 && !ALREADY_COMPRESSED_EXTENSIONS.has(ext)) {
      const deflated = await deflateRawAsync(raw, { level: 6 });
      if (deflated.length < raw.length) {
        method = 8;
        payload = deflated;
      }
    }

    const { dosTime, dosDate } = encodeDosDateTime(file.mtime);
    const localOffset = offset;
    const localHeader = buildLocalHeader(nameBuf, {
      method,
      dosTime,
      dosDate,
      crc,
      compressedSize: payload.length,
      uncompressedSize: raw.length
    });

    await writeChunk(writable, localHeader);
    offset += localHeader.length;

    if (payload.length > 0) {
      await writeChunk(writable, payload);
      offset += payload.length;
    }

    const unixPerms = (file.mode ? (file.mode & 0o777) : 0o644) | 0o100000;
    centralHeaders.push(buildCentralHeader(nameBuf, {
      method,
      dosTime,
      dosDate,
      crc,
      compressedSize: payload.length,
      uncompressedSize: raw.length,
      externalAttrs: (unixPerms << 16) >>> 0,
      localOffset
    }));
    writtenFiles += 1;
  }

  if (signal?.aborted || writable.destroyed || writable.writableEnded) {
    return { aborted: true, writtenFiles, totalZipBytes: offset };
  }

  const centralOffset = offset;
  let centralSize = 0;
  for (const ch of centralHeaders) {
    await writeChunk(writable, ch);
    centralSize += ch.length;
    offset += ch.length;
  }

  const eocd = buildEndOfCentralDirectory({
    entryCount: writtenFiles,
    centralSize,
    centralOffset
  });
  await writeChunk(writable, eocd);
  offset += eocd.length;

  return { aborted: false, writtenFiles, totalZipBytes: offset };
}

function buildArchiveFilename(now = new Date()) {
  const iso = now.toISOString().slice(0, 10);
  return `openchesscoach-codebase-${iso}.zip`;
}

module.exports = {
  ARCHIVE_ROOT_PREFIX,
  MAX_SINGLE_FILE_BYTES,
  shouldExcludePath,
  encodeDosDateTime,
  collectExportFiles,
  streamZipArchive,
  buildArchiveFilename
};
