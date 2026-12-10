export const CUSTOM_PIECE_SETS_KEY = 'openchesscoach.customPieceSets';
export const CUSTOM_PIECE_SETS_EVENT = 'openchesscoach:custom-piece-sets';
export const CUSTOM_PIECE_SET_PREFIX = 'custom:';

export const REQUIRED_PIECE_IDS = Object.freeze([
  'wk', 'wq', 'wr', 'wb', 'wn', 'wp',
  'bk', 'bq', 'br', 'bb', 'bn', 'bp'
]);

export const MAX_CUSTOM_SET_BYTES = 1_200_000;
export const MAX_TOTAL_CUSTOM_BYTES = 4_000_000;

const PIECE_SET = new Set(REQUIRED_PIECE_IDS);
const SAFE_DATA_IMAGE_URL = /^data:image\/(png|webp|jpeg|jpg|svg\+xml);base64,[a-z0-9+/=\s]+$/i;

const COLOR_WORDS = {
  w: 'w',
  white: 'w',
  l: 'w',
  light: 'w',
  b: 'b',
  black: 'b',
  d: 'b',
  dark: 'b'
};

const ROLE_WORDS = {
  k: 'k',
  king: 'k',
  q: 'q',
  queen: 'q',
  r: 'r',
  rook: 'r',
  b: 'b',
  bishop: 'b',
  n: 'n',
  knight: 'n',
  p: 'p',
  pawn: 'p'
};

function getDefaultStorage() {
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null;
  } catch (_error) {
    return null;
  }
}

function byteLength(text) {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(String(text || '')).length;
  }
  return String(text || '').length * 2;
}

export function utf8ToBase64(text) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(String(text || ''), 'utf8').toString('base64');
  }
  const bytes = new TextEncoder().encode(String(text || ''));
  let binary = '';
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  return btoa(binary);
}

/**
 * Extracts a canonical cm-chessboard piece ID (`wk`..`bp`) from a filename
 * such as `wK.svg`, `bp.png`, `white_knight.webp`, or `set-bQ.svg`.
 */
export function parsePieceIdFromFilename(filename) {
  if (typeof filename !== 'string' || !filename.trim()) return null;
  const leaf = filename.split(/[\\/]/).pop() || '';
  const stem = leaf.replace(/\.[^.]+$/, '').trim();
  if (!stem) return null;

  const lower = stem.toLowerCase();
  if (PIECE_SET.has(lower)) return lower;

  // Match explicit 2-letter code at start, end, or separated by delimiters (e.g. `piece_wK`, `bQ-40`)
  const codeMatch = stem.match(/(?:^|[^a-zA-Z])([wbWB][kqrbnpKQRBNP])(?:$|[^a-zA-Z])/);
  if (codeMatch) {
    const candidate = codeMatch[1].toLowerCase();
    if (PIECE_SET.has(candidate)) return candidate;
  }

  // Match word pairs like `white_king`, `black-knight`, `king_white`, `w-queen`
  const tokens = stem
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);

  let color = null;
  let role = null;
  for (const token of tokens) {
    if (!color && COLOR_WORDS[token]) {
      color = COLOR_WORDS[token];
      continue;
    }
    if (!role && ROLE_WORDS[token]) {
      role = ROLE_WORDS[token];
    }
  }
  if (color && role) return `${color}${role}`;

  // Handle concatenated words like `whiteking` or `blackpawn`
  const compact = lower.replace(/[^a-z]/g, '');
  const fullWordMatch = compact.match(/^(white|black)(king|queen|rook|bishop|knight|pawn)$/);
  if (fullWordMatch) {
    return `${COLOR_WORDS[fullWordMatch[1]]}${ROLE_WORDS[fullWordMatch[2]]}`;
  }
  const reverseWordMatch = compact.match(/^(king|queen|rook|bishop|knight|pawn)(white|black)$/);
  if (reverseWordMatch) {
    return `${COLOR_WORDS[reverseWordMatch[2]]}${ROLE_WORDS[reverseWordMatch[1]]}`;
  }

  return null;
}

/**
 * Strictly sanitizes an SVG document so it can be safely mounted into the
 * in-document `#cm-chessboard-sprite` container without executable scripts,
 * inline event handlers, foreignObject HTML, or external URL references.
 */
export function sanitizeSvgMarkup(rawSvg) {
  if (typeof rawSvg !== 'string') return '';
  let markup = rawSvg
    .replace(/^\uFEFF/, '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();

  const svgStart = markup.search(/<svg\b/i);
  const svgEnd = markup.toLowerCase().lastIndexOf('</svg>');
  if (svgStart === -1 || svgEnd === -1 || svgEnd < svgStart) return '';
  markup = markup.slice(svgStart, svgEnd + 6);

  // Strip executable or HTML-embedding elements completely
  const dangerousTags = ['script', 'foreignobject', 'iframe', 'object', 'embed', 'applet', 'meta', 'link', 'base'];
  for (const tag of dangerousTags) {
    markup = markup
      .replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi'), '')
      .replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi'), '');
  }

  // Strip inline event handler attributes (onclick, onload, onerror, etc.)
  markup = markup.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Allow only internal fragment links (#id) or safe base64 image data URIs on href / xlink:href / src
  markup = markup.replace(
    /\s+((?:xlink:)?href|src)\s*=\s*("([^"]*)"|'([^']*)')/gi,
    (_full, attrName, _quoted, doubleVal, singleVal) => {
      const value = (doubleVal ?? singleVal ?? '').trim();
      if (/^#[a-zA-Z0-9_.:-]+$/.test(value)) {
        return ` ${attrName}="${value}"`;
      }
      if (SAFE_DATA_IMAGE_URL.test(value)) {
        return ` ${attrName}="${value.replace(/\s+/g, '')}"`;
      }
      return '';
    }
  );

  // Neutralize remote/script CSS url(...) and legacy expression(...)
  markup = markup.replace(/url\(\s*(['"]?)(?!#)[^)]+\1\s*\)/gi, 'none');
  markup = markup.replace(/expression\s*\([^)]*\)/gi, '');
  markup = markup.replace(/@import\b[^;]*;?/gi, '');

  return markup.trim();
}

function normalizePieceIdAttributes(svgMarkup) {
  const existingIds = new Set();
  const idRegex = /\bid\s*=\s*["']([^"']+)["']/gi;
  let match;
  while ((match = idRegex.exec(svgMarkup)) !== null) {
    existingIds.add(match[1]);
  }

  return svgMarkup.replace(/\bid\s*=\s*(["'])([^"']+)\1/gi, (full, quote, rawId) => {
    const trimmed = rawId.trim();
    const lowered = trimmed.toLowerCase();
    if (PIECE_SET.has(lowered) && trimmed !== lowered && !existingIds.has(lowered)) {
      existingIds.add(lowered);
      return `id=${quote}${lowered}${quote}`;
    }
    return full;
  });
}

export function extractPresentPieceIds(svgMarkup) {
  const found = new Set();
  if (typeof svgMarkup !== 'string') return found;
  const regex = /\bid\s*=\s*["']([wb][kqrbnp])["']/g;
  let match;
  while ((match = regex.exec(svgMarkup)) !== null) {
    if (PIECE_SET.has(match[1])) found.add(match[1]);
  }
  return found;
}

/**
 * Validates and sanitizes a single cm-chessboard SVG sprite containing all 12 pieces (`wk`..`bp`).
 */
export function validateSpriteSvg(rawSvg) {
  const sanitized = sanitizeSvgMarkup(rawSvg);
  if (!sanitized) {
    return {
      ok: false,
      missingIds: [...REQUIRED_PIECE_IDS],
      error: 'File is not a valid SVG sprite.'
    };
  }

  const normalized = normalizePieceIdAttributes(sanitized);
  const present = extractPresentPieceIds(normalized);
  const missingIds = REQUIRED_PIECE_IDS.filter((id) => !present.has(id));
  if (missingIds.length > 0) {
    return {
      ok: false,
      missingIds,
      error: `SVG sprite is missing ${missingIds.length} piece ID${missingIds.length === 1 ? '' : 's'}: ${missingIds.join(', ')}.`
    };
  }

  if (byteLength(normalized) > MAX_CUSTOM_SET_BYTES) {
    return {
      ok: false,
      missingIds: [],
      error: 'Piece sprite is too large (max 1.2 MB). Try optimizing the SVG or using smaller images.'
    };
  }

  return {
    ok: true,
    spriteSvg: normalized,
    pieceCount: REQUIRED_PIECE_IDS.length
  };
}

/**
 * Compiles 12 individual piece files (`.svg`, `.png`, `.webp`, `.jpg`) into a single
 * 40×40 cm-chessboard-compatible SVG sprite for synchronous flash-free rendering.
 */
export function buildSpriteFromPieceFiles(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return {
      ok: false,
      missingIds: [...REQUIRED_PIECE_IDS],
      matchedIds: [],
      error: 'Select either 1 SVG sprite or 12 individual piece files (wK through bP).'
    };
  }

  const piecesById = new Map();
  const unrecognized = [];

  for (const entry of entries) {
    const pieceId = parsePieceIdFromFilename(entry?.name || '');
    if (!pieceId) {
      unrecognized.push(entry?.name || 'unknown');
      continue;
    }

    let safeUrl = '';
    if (typeof entry?.svgText === 'string' && entry.svgText.trim()) {
      const cleanSvg = sanitizeSvgMarkup(entry.svgText);
      if (!cleanSvg) {
        return {
          ok: false,
          missingIds: [],
          matchedIds: [...piecesById.keys()],
          error: `"${entry.name}" is not a valid SVG file.`
        };
      }
      safeUrl = `data:image/svg+xml;base64,${utf8ToBase64(cleanSvg)}`;
    } else if (typeof entry?.dataUrl === 'string') {
      const compactUrl = entry.dataUrl.trim().replace(/\s+/g, '');
      if (!SAFE_DATA_IMAGE_URL.test(compactUrl)) {
        return {
          ok: false,
          missingIds: [],
          matchedIds: [...piecesById.keys()],
          error: `"${entry.name}" must be an SVG, PNG, WebP, or JPEG image.`
        };
      }
      safeUrl = compactUrl;
    }

    if (safeUrl) {
      piecesById.set(pieceId, safeUrl);
    }
  }

  const matchedIds = REQUIRED_PIECE_IDS.filter((id) => piecesById.has(id));
  const missingIds = REQUIRED_PIECE_IDS.filter((id) => !piecesById.has(id));

  if (missingIds.length > 0) {
    const extraHint = unrecognized.length > 0
      ? ` Unrecognized: ${unrecognized.slice(0, 3).join(', ')}.`
      : '';
    return {
      ok: false,
      missingIds,
      matchedIds,
      error: `Missing ${missingIds.length} piece${missingIds.length === 1 ? '' : 's'} (${missingIds.join(', ')}).${extraHint}`
    };
  }

  const groups = REQUIRED_PIECE_IDS.map((id) => {
    const href = piecesById.get(id);
    return `  <g id="${id}"><image href="${href}" x="0" y="0" width="40" height="40" preserveAspectRatio="xMidYMid meet"/></g>`;
  }).join('\n');

  const spriteSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">\n${groups}\n</svg>`;

  if (byteLength(spriteSvg) > MAX_CUSTOM_SET_BYTES) {
    return {
      ok: false,
      missingIds: [],
      matchedIds,
      error: 'Combined piece files exceed 1.2 MB. Use SVG or compact PNG/WebP icons (under ~80 KB each).'
    };
  }

  return {
    ok: true,
    spriteSvg,
    pieceCount: REQUIRED_PIECE_IDS.length,
    matchedIds
  };
}

function normalizeCustomSetEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || !raw.id.startsWith(CUSTOM_PIECE_SET_PREFIX)) return null;
  if (typeof raw.spriteSvg !== 'string' || !raw.spriteSvg.includes('<svg')) return null;
  const label = typeof raw.label === 'string' && raw.label.trim()
    ? raw.label.trim().slice(0, 40)
    : 'Custom Set';
  return {
    id: raw.id,
    label,
    author: 'Imported',
    license: 'Custom',
    source: raw.source === 'files' ? 'files' : 'sprite',
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : 0,
    spriteSvg: raw.spriteSvg
  };
}

export function readCustomPieceSets(storage = getDefaultStorage()) {
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(CUSTOM_PIECE_SETS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeCustomSetEntry).filter(Boolean);
  } catch (_error) {
    return [];
  }
}

export function getCustomPieceSetById(id, storage = getDefaultStorage()) {
  if (typeof id !== 'string' || !id.startsWith(CUSTOM_PIECE_SET_PREFIX)) return null;
  return readCustomPieceSets(storage).find((set) => set.id === id) || null;
}

function emitCustomSetsChanged(sets) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CUSTOM_PIECE_SETS_EVENT, { detail: sets }));
  }
}

function makeCustomSetId(label, existingIds) {
  const slug = String(label || 'custom')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24) || 'custom';
  let suffix = 1;
  let candidate = `${CUSTOM_PIECE_SET_PREFIX}${slug}`;
  while (existingIds.has(candidate)) {
    suffix += 1;
    candidate = `${CUSTOM_PIECE_SET_PREFIX}${slug}-${suffix}`;
  }
  return candidate;
}

export function saveCustomPieceSet({ name, spriteSvg, source = 'sprite' }, storage = getDefaultStorage()) {
  const checked = validateSpriteSvg(spriteSvg);
  if (!checked.ok) {
    return { ok: false, error: checked.error, missingIds: checked.missingIds };
  }

  const label = String(name || '').trim().slice(0, 40) || 'Custom Pieces';
  const existing = readCustomPieceSets(storage);
  const existingIds = new Set(existing.map((item) => item.id));
  const nextSet = {
    id: makeCustomSetId(label, existingIds),
    label,
    author: 'Imported',
    license: 'Custom',
    source: source === 'files' ? 'files' : 'sprite',
    createdAt: Date.now(),
    spriteSvg: checked.spriteSvg
  };

  const nextList = [...existing, nextSet];
  const serialized = JSON.stringify(nextList);
  if (byteLength(serialized) > MAX_TOTAL_CUSTOM_BYTES) {
    return {
      ok: false,
      error: 'Custom piece storage limit (4 MB) reached. Remove an older custom set first.'
    };
  }

  if (storage) {
    try {
      storage.setItem(CUSTOM_PIECE_SETS_KEY, serialized);
    } catch (_error) {
      return {
        ok: false,
        error: 'Browser storage is full. Remove an older custom set or use smaller image files.'
      };
    }
  }

  emitCustomSetsChanged(nextList);
  return { ok: true, set: nextSet, sets: nextList };
}

export function deleteCustomPieceSet(id, storage = getDefaultStorage()) {
  const existing = readCustomPieceSets(storage);
  const nextList = existing.filter((item) => item.id !== id);
  if (storage) {
    try {
      storage.setItem(CUSTOM_PIECE_SETS_KEY, JSON.stringify(nextList));
    } catch (_error) {
      // Ignore storage write errors on delete.
    }
  }
  emitCustomSetsChanged(nextList);
  return nextList;
}
