// Navigation layout model.
//
// Everything here is pure and storage-agnostic so the bar, the edit mode, the
// command menu and the settings page all edit the same serialisable object, and
// so the behaviour that is easy to get wrong — ordering, snapping, falling back
// from bad saved data — can be tested without a DOM.
//
// The persisted shape is intentionally small: an ordered list of bar items, the
// pinned page ids, the folders, the removed items, and the two grid/shortcut
// preferences. Pages are referenced by id and resolved through NAV_PAGES, so a
// stale id is detectable instead of rendering a broken button.

export const NAV_LAYOUT_KEY = 'openchesscoach.navLayout';
export const NAV_LAYOUT_EVENT = 'openchesscoach:nav-layout';
export const NAV_LAYOUT_VERSION = 1;

export const GRID_SIZES = [4, 8, 12];
export const DEFAULT_GRID_SIZE = 8;
export const WIDTH_PRESETS = { S: 112, M: 152, L: 208 };
export const MIN_ITEM_WIDTH = 44;
export const MAX_ITEM_WIDTH = 480;
// The cap guards persistence, not layout: an icon-only pill is 44px, so a bar
// that holds five labelled shortcuts fits a dozen icons before the bar's own
// overflow hands the rest to More.
export const MAX_PINS = 12;
export const MAX_FOLDERS = 8;

// Every tab the workspace has ever exposed is listed here: the palette searches
// this registry, Settings › Navigation pins from it and the folders pick from
// it, so a route that is missing here is a route the reader cannot find.
export const NAV_PAGES = [
  { id: 'dashboard', label: 'Today', path: '/dashboard', group: 'Train', icon: 'home', hint: 'h' },
  { id: 'daily', label: 'Daily plan', path: '/daily', group: 'Train', icon: 'calendar', hint: 'y' },
  { id: 'puzzles', label: 'Puzzles', path: '/puzzles', group: 'Train', icon: 'target', hint: 'p' },
  { id: 'woodpecker', label: 'Woodpecker Sprints', path: '/woodpecker', group: 'Train', icon: 'zap', hint: 'w' },
  { id: 'shield', label: 'Blunder Shield', path: '/shield', group: 'Train', icon: 'shield', hint: 'b' },
  { id: 'training', label: 'Tactical Audit', path: '/training', group: 'Train', icon: 'wrench', hint: 'f' },
  { id: 'conversion', label: 'Conversion Trainer', path: '/conversion', group: 'Train', icon: 'target', hint: 'v' },
  { id: 'endgames', label: 'Endgame Trainer', path: '/endgames', group: 'Train', icon: 'trophy', hint: 'e' },
  { id: 'telemetry', label: 'Guess GM Move', path: '/telemetry', group: 'Train', icon: 'compass', hint: 'g' },
  { id: 'openings', label: 'Opening DNA', path: '/openings', group: 'Train', icon: 'book', hint: 'o' },
  { id: 'sparring', label: 'Sparring', path: '/sparring', group: 'Play', icon: 'bot', hint: 's' },
  { id: 'review', label: 'Game review', path: '/review', group: 'Review', icon: 'chart', hint: 'r' },
  { id: 'analysis', label: 'Analysis', path: '/analysis', group: 'Review', icon: 'cpu', hint: 'i' },
  { id: 'library', label: 'Game library', path: '/library', group: 'Review', icon: 'file', hint: 'l' },
  { id: 'dna', label: 'Chess DNA', path: '/dna', group: 'Review', icon: 'activity', hint: 'd' },
  { id: 'account', label: 'Player account', path: '/account', group: 'Review', icon: 'user', hint: 'u' },
  { id: 'leaderboard', label: 'Leaderboard', path: '/leaderboard', group: 'Review', icon: 'trophy', hint: 't' },
  { id: 'courses', label: 'Courses', path: '/courses', group: 'Learn', icon: 'cap', hint: 'a' },
  { id: 'coach', label: 'Coach chat', path: '/coach', group: 'Coach', icon: 'bot', hint: 'c' },
  { id: 'settings', label: 'Settings', path: '/settings', group: 'Coach', icon: 'settings', hint: ',' },
  { id: 'settings-navigation', label: 'Navigation settings', path: '/settings/navigation', group: 'Coach', icon: 'compass', hint: 'n' },
  { id: 'styles', label: 'UI Styles', path: '/styles', group: 'Coach', icon: 'palette', hint: 'x' }
];

export const NAV_ACTIONS = [
  { id: 'analyse', label: 'Analyse a new game', section: 'review', group: 'Actions', hint: 'N', keywords: 'review import pgn analyse analyze' },
  { id: 'mistake', label: 'Practise this mistake', section: 'training', group: 'Actions', hint: 'M', keywords: 'blunder training practise practice' },
  { id: 'styles', label: 'Switch UI style', section: 'styles', group: 'Actions', hint: '', keywords: 'theme design ui ux style studio light dark' },
  { id: 'folder', label: 'Edit folders', section: 'settings-navigation', group: 'Actions', hint: '', keywords: 'folders navigation top bar' },
  { id: 'customise', label: 'Customise top bar', section: 'settings-navigation', group: 'Actions', hint: '', keywords: 'bar layout edit reset export import' }
];

// Combinations the browser or OS owns. Ctrl/Cmd + one of these would be
// swallowed by the tab, the print dialog or history, so the capture field
// refuses them instead of storing a shortcut that never fires.
export const SHORTCUT_RESERVED = ['t', 'n', 'w', 'r', 'l', 'q', 'h', 'j', 'd', 'f', 'p', 's', 'o'];

const SINGLE_KEYS = ['search', 'settings', 'rating'];
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isString = (value) => typeof value === 'string' && value.trim().length > 0;

export function pageById(id) {
  return NAV_PAGES.find((page) => page.id === id) || null;
}

export function itemKey(kind, id = '') {
  return SINGLE_KEYS.includes(kind) ? kind : `${kind}:${id}`;
}

export function parseItemKey(key) {
  if (typeof key !== 'string') return null;
  if (SINGLE_KEYS.includes(key)) return { kind: key, id: '' };
  const [kind, ...rest] = key.split(':');
  const id = rest.join(':');
  if (!['pin', 'folder'].includes(kind) || !id) return null;
  return { kind, id };
}

function isFolderId(id) {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,31}$/.test(id);
}

export function defaultFolders() {
  return [
    { id: 'training', name: 'Training', pages: ['puzzles', 'woodpecker', 'shield', 'training', 'conversion', 'openings'] },
    { id: 'review', name: 'Review', pages: ['library', 'dna', 'leaderboard', 'courses'] }
  ];
}

export function defaultLayout() {
  return {
    version: NAV_LAYOUT_VERSION,
    items: [
      { key: 'pin:review', width: null, iconOnly: false },
      { key: 'pin:analysis', width: null, iconOnly: false },
      { key: 'pin:puzzles', width: null, iconOnly: false },
      { key: 'pin:woodpecker', width: null, iconOnly: false },
      { key: 'pin:shield', width: null, iconOnly: false },
      { key: 'folder:training', width: null, iconOnly: false },
      { key: 'folder:review', width: null, iconOnly: false },
      { key: 'search', width: 168, iconOnly: false },
      { key: 'settings', width: null, iconOnly: true },
      { key: 'rating', width: null, iconOnly: false }
    ],
    pinned: ['review', 'analysis', 'puzzles', 'woodpecker', 'shield'],
    folders: defaultFolders(),
    removed: [],
    grid: { lock: true, size: DEFAULT_GRID_SIZE },
    search: { shortcut: { mod: true, key: 'k' }, slash: true }
  };
}

export function isValidShortcut(shortcut) {
  if (!isObject(shortcut)) return false;
  if (typeof shortcut.mod !== 'boolean') return false;
  if (typeof shortcut.key !== 'string' || !/^[a-z0-9]$/.test(shortcut.key)) return false;
  if (!shortcut.mod && shortcut.key !== 'k') return false;
  return !isReservedShortcut(shortcut);
}

export function isReservedShortcut(shortcut) {
  if (!isObject(shortcut) || !shortcut.mod) return false;
  // Browser-owned combinations would be swallowed or would close the tab.
  if (SHORTCUT_RESERVED.includes(shortcut.key)) return true;
  if (shortcut.key === 'k' && shortcut.shift) return true;
  return shortcut.key === 'tab';
}

export function isValidItem(item) {
  if (!isObject(item) || typeof item.key !== 'string') return false;
  const parsed = parseItemKey(item.key);
  if (!parsed) return false;
  if (item.width !== null && (typeof item.width !== 'number' || !Number.isFinite(item.width))) return false;
  if (item.width !== null && (item.width < MIN_ITEM_WIDTH || item.width > MAX_ITEM_WIDTH)) return false;
  if (typeof item.iconOnly !== 'boolean') return false;
  return true;
}

export function isValidLayout(value) {
  if (!isObject(value)) return false;
  if (value.version !== NAV_LAYOUT_VERSION) return false;

  if (!Array.isArray(value.pinned) || value.pinned.length > MAX_PINS) return false;
  if (new Set(value.pinned).size !== value.pinned.length) return false;
  if (!value.pinned.every((id) => pageById(id))) return false;

  if (!Array.isArray(value.folders) || value.folders.length > MAX_FOLDERS) return false;
  if (!value.folders.every((folder) => isObject(folder)
    && isFolderId(folder.id)
    && typeof folder.name === 'string' && folder.name.trim().length > 0 && folder.name.trim().length <= 40
    && Array.isArray(folder.pages) && new Set(folder.pages).size === folder.pages.length
    && folder.pages.every((id) => pageById(id)))) return false;
  if (new Set(value.folders.map((folder) => folder.id)).size !== value.folders.length) return false;

  if (!Array.isArray(value.removed) || !value.removed.every(isValidItem)) return false;
  if (!Array.isArray(value.items) || value.items.length === 0 || value.items.length > 24) return false;
  if (!value.items.every(isValidItem)) return false;
  const keys = value.items.map((item) => item.key);
  if (new Set(keys).size !== keys.length) return false;
  if (keys.some((key) => value.removed.some((entry) => entry.key === key))) return false;

  for (const key of keys) {
    const parsed = parseItemKey(key);
    if (parsed.kind === 'pin' && !value.pinned.includes(parsed.id)) return false;
    if (parsed.kind === 'folder' && !value.folders.some((folder) => folder.id === parsed.id)) return false;
  }
  for (const id of value.pinned) {
    if (!keys.includes(itemKey('pin', id))) return false;
  }

  if (!isObject(value.grid) || typeof value.grid.lock !== 'boolean' || !GRID_SIZES.includes(value.grid.size)) return false;
  if (!isObject(value.search) || typeof value.search.slash !== 'boolean' || !isValidShortcut(value.search.shortcut)) return false;
  return true;
}

/**
 * Accepts whatever was in storage (or dropped on the app) and returns a layout
 * that is always safe to render. Salvageable entries are kept; anything that
 * would make the bar inconsistent falls back to the default layout.
 */
export function normalizeLayout(value) {
  if (!isObject(value)) return defaultLayout();
  if (isValidLayout(value)) {
    return {
      ...value,
      pinned: [...value.pinned],
      folders: value.folders.map((folder) => ({ ...folder, pages: [...folder.pages] })),
      items: value.items.map((item) => ({ ...item })),
      removed: value.removed.map((item) => ({ ...item })),
      grid: { ...value.grid },
      search: { ...value.search, shortcut: { ...value.search.shortcut } }
    };
  }

  const fallback = defaultLayout();
  if (value.version !== NAV_LAYOUT_VERSION) return fallback;

  const folders = Array.isArray(value.folders)
    ? value.folders.filter((folder) => isObject(folder)
      && isFolderId(folder.id)
      && typeof folder.name === 'string' && folder.name.trim()
      && Array.isArray(folder.pages) && folder.pages.every((id) => pageById(id))
      && folder.pages.every((id, index) => folder.pages.indexOf(id) === index))
      .slice(0, MAX_FOLDERS)
    : [];
  const uniqueFolders = [];
  for (const folder of folders) {
    if (!uniqueFolders.some((entry) => entry.id === folder.id)) {
      uniqueFolders.push({ id: folder.id, name: folder.name.trim().slice(0, 40), pages: [...folder.pages] });
    }
  }

  const pinned = Array.isArray(value.pinned)
    ? value.pinned.filter((id) => pageById(id)).filter((id, index, all) => all.indexOf(id) === index).slice(0, MAX_PINS)
    : [];

  const seenSingles = new Set();
  const keptKeys = [];
  const accepts = (item) => {
    if (!isValidItem(item)) return false;
    if (keptKeys.includes(item.key)) return false;
    const parsed = parseItemKey(item.key);
    if (parsed.kind === 'pin' && !pinned.includes(parsed.id)) return false;
    if (parsed.kind === 'folder' && !uniqueFolders.some((folder) => folder.id === parsed.id)) return false;
    if (SINGLE_KEYS.includes(parsed.kind)) {
      if (seenSingles.has(parsed.kind)) return false;
      seenSingles.add(parsed.kind);
    }
    return true;
  };
  const items = (Array.isArray(value.items) ? value.items : [])
    .filter((item) => { const accepted = accepts(item); if (accepted) keptKeys.push(item.key); return accepted; })
    .slice(0, 24);
  const removed = (Array.isArray(value.removed) ? value.removed : [])
    .filter((item) => isValidItem(item) && !items.some((entry) => entry.key === item.key))
    .filter((item, index, all) => all.findIndex((entry) => entry.key === item.key) === index);

  const candidate = {
    version: NAV_LAYOUT_VERSION,
    items: items.length ? items : fallback.items,
    pinned,
    folders: uniqueFolders.length ? uniqueFolders : fallback.folders,
    removed,
    grid: isObject(value.grid) && typeof value.grid.lock === 'boolean' && GRID_SIZES.includes(value.grid.size)
      ? { lock: value.grid.lock, size: value.grid.size }
      : { ...fallback.grid },
    search: {
      shortcut: isValidShortcut(value.search?.shortcut) ? { ...value.search.shortcut } : { ...fallback.search.shortcut },
      slash: typeof value.search?.slash === 'boolean' ? value.search.slash : fallback.search.slash
    }
  };
  return isValidLayout(candidate) ? candidate : fallback;
}

// ---------------------------------------------------------------- persistence

export function readNavLayout() {
  try {
    const raw = localStorage.getItem(NAV_LAYOUT_KEY);
    if (!raw) return defaultLayout();
    return normalizeLayout(JSON.parse(raw));
  } catch (_error) {
    return defaultLayout();
  }
}

export function readNavLayoutResult() {
  let raw = null;
  try { raw = localStorage.getItem(NAV_LAYOUT_KEY); } catch (_error) { return { layout: defaultLayout(), recovered: false }; }
  if (!raw) return { layout: defaultLayout(), recovered: false };
  try {
    const parsed = JSON.parse(raw);
    const layout = normalizeLayout(parsed);
    return { layout, recovered: !isValidLayout(parsed) };
  } catch (_error) {
    return { layout: defaultLayout(), recovered: true };
  }
}

export function saveNavLayout(layout) {
  const normalized = normalizeLayout(layout);
  try { localStorage.setItem(NAV_LAYOUT_KEY, JSON.stringify(normalized)); } catch (_error) { /* Session-only is acceptable. */ }
  try { window.dispatchEvent(new CustomEvent(NAV_LAYOUT_EVENT, { detail: normalized })); } catch (_error) { /* Server-side render. */ }
  return normalized;
}

// -------------------------------------------------------------------- editing

function withItems(layout, items) {
  return normalizeLayout({ ...layout, items, removed: layout.removed.filter((entry) => !items.some((item) => item.key === entry.key)) });
}

export function moveItem(layout, key, targetIndex) {
  const index = layout.items.findIndex((item) => item.key === key);
  if (index === -1) return layout;
  const items = [...layout.items];
  const [item] = items.splice(index, 1);
  const clamped = Math.max(0, Math.min(items.length, Math.round(Number(targetIndex) || 0)));
  items.splice(clamped, 0, item);
  return withItems(layout, items);
}

export function moveItemBy(layout, key, delta) {
  const index = layout.items.findIndex((item) => item.key === key);
  if (index === -1) return layout;
  return moveItem(layout, key, index + delta);
}

export function resizeItem(layout, key, width) {
  const items = layout.items.map((item) => item.key === key
    ? { ...item, width: Math.max(MIN_ITEM_WIDTH, Math.min(MAX_ITEM_WIDTH, Math.round(Number(width) || MIN_ITEM_WIDTH))) }
    : item);
  return withItems(layout, items);
}

export function applyWidthPreset(layout, key, preset) {
  const width = WIDTH_PRESETS[String(preset).toUpperCase()];
  if (!width) return layout;
  return resizeItem(layout, key, width);
}

export function setIconOnly(layout, key, iconOnly) {
  return withItems(layout, layout.items.map((item) => item.key === key ? { ...item, iconOnly: Boolean(iconOnly) } : item));
}

export function removeItem(layout, key) {
  const item = layout.items.find((entry) => entry.key === key);
  if (!item) return layout;
  const parsed = parseItemKey(key);
  const items = layout.items.filter((entry) => entry.key !== key);
  return normalizeLayout({
    ...layout,
    items,
    // A shortcut on the bar and a pinned page are the same thing, so taking the
    // pill off the bar also unpins it; the tray entry is what brings it back.
    pinned: parsed.kind === 'pin' ? layout.pinned.filter((id) => id !== parsed.id) : layout.pinned,
    removed: [...layout.removed.filter((entry) => entry.key !== key), item]
  });
}

export function restoreItem(layout, key) {
  const item = layout.removed.find((entry) => entry.key === key);
  if (!item || layout.items.some((entry) => entry.key === key)) return layout;
  const parsed = parseItemKey(key);
  // A folder removed with "x" may have been deleted in settings since.
  if (parsed.kind === 'folder' && !layout.folders.some((folder) => folder.id === parsed.id)) return layout;
  if (parsed.kind === 'pin' && !layout.pinned.includes(parsed.id) && layout.pinned.length >= MAX_PINS) return layout;
  return normalizeLayout({
    ...layout,
    items: [...layout.items, item],
    pinned: parsed.kind === 'pin' && !layout.pinned.includes(parsed.id) ? [...layout.pinned, parsed.id] : layout.pinned,
    removed: layout.removed.filter((entry) => entry.key !== key)
  });
}

export function isPinned(layout, pageId) {
  return layout.pinned.includes(pageId);
}

export function togglePin(layout, pageId) {
  if (!pageById(pageId)) return layout;
  if (layout.pinned.includes(pageId)) {
    const pinned = layout.pinned.filter((id) => id !== pageId);
    return normalizeLayout({
      ...layout,
      pinned,
      items: layout.items.filter((item) => item.key !== itemKey('pin', pageId)),
      removed: layout.removed.filter((item) => item.key !== itemKey('pin', pageId))
    });
  }
  if (layout.pinned.length >= MAX_PINS) return layout;
  const restored = layout.removed.find((item) => item.key === itemKey('pin', pageId));
  const items = layout.items.some((item) => item.key === itemKey('pin', pageId))
    ? layout.items
    : [...layout.items, restored || { key: itemKey('pin', pageId), width: null, iconOnly: false }];
  return normalizeLayout({
    ...layout,
    pinned: [...layout.pinned, pageId],
    items,
    removed: layout.removed.filter((item) => item.key !== itemKey('pin', pageId))
  });
}

export function setGrid(layout, { lock, size } = {}) {
  return normalizeLayout({
    ...layout,
    grid: {
      lock: typeof lock === 'boolean' ? lock : layout.grid.lock,
      size: GRID_SIZES.includes(Number(size)) ? Number(size) : layout.grid.size
    }
  });
}

export function setShortcut(layout, shortcut) {
  if (!isValidShortcut(shortcut)) return layout;
  return normalizeLayout({ ...layout, search: { ...layout.search, shortcut: { ...shortcut } } });
}

export function setSlashToggle(layout, slash) {
  return normalizeLayout({ ...layout, search: { ...layout.search, slash: Boolean(slash) } });
}

function slug(name, taken) {
  const base = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'folder';
  let id = base;
  let index = 2;
  while (taken.includes(id)) { id = `${base}-${index}`; index += 1; }
  return id;
}

export function addFolder(layout, name) {
  if (layout.folders.length >= MAX_FOLDERS) return layout;
  const folder = { id: slug(name, layout.folders.map((entry) => entry.id)), name: String(name).trim().slice(0, 40) || 'New folder', pages: [] };
  return normalizeLayout({
    ...layout,
    folders: [...layout.folders, folder],
    items: [...layout.items, { key: itemKey('folder', folder.id), width: null, iconOnly: false }]
  });
}

export function renameFolder(layout, id, name) {
  const trimmed = String(name).trim().slice(0, 40);
  if (!trimmed) return layout;
  return normalizeLayout({ ...layout, folders: layout.folders.map((folder) => folder.id === id ? { ...folder, name: trimmed } : folder) });
}

export function setFolderPages(layout, id, pages) {
  const known = [...new Set(pages)].filter((pageId) => pageById(pageId));
  return normalizeLayout({ ...layout, folders: layout.folders.map((folder) => folder.id === id ? { ...folder, pages: known } : folder) });
}

export function deleteFolder(layout, id) {
  const key = itemKey('folder', id);
  return normalizeLayout({
    ...layout,
    folders: layout.folders.filter((folder) => folder.id !== id),
    items: layout.items.filter((item) => item.key !== key),
    removed: layout.removed.filter((item) => item.key !== key)
  });
}

// -------------------------------------------------------------- measurements

export function snapToGrid(value, size, locked) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  if (!locked || !GRID_SIZES.includes(Number(size))) return Math.round(numeric);
  return Math.round(numeric / Number(size)) * Number(size);
}

export function snapItemWidth(layout, width) {
  const snapped = snapToGrid(width, layout.grid.size, layout.grid.lock);
  return Math.max(MIN_ITEM_WIDTH, Math.min(MAX_ITEM_WIDTH, snapped));
}

/**
 * A label needs its own text width plus horizontal padding and the icon. When
 * the item is narrower than that, the bar shows the icon alone rather than
 * clipping the word — the reference inventory asks for collapse, not ellipsis.
 */
export function labelFits(width, labelWidth) {
  return Number(width) >= Number(labelWidth) + 24;
}

export function collapseForWidth(width, labelWidth) {
  return !labelFits(width, labelWidth);
}

export function fitsInBar({ widths, available }) {
  return widths.reduce((sum, width) => sum + width, 0) <= available;
}

// ------------------------------------------------------------------ shortcuts

export function shortcutLabel(shortcut, platform = '') {
  const mac = /mac|iphone|ipad/i.test(platform);
  const key = String(shortcut?.key || '').toUpperCase();
  if (!shortcut?.mod) return key;
  return mac ? `⌘ ${key}` : `Ctrl ${key}`;
}

export function shortcutFromEvent(event) {
  // Shifted combinations are a different shortcut, not this one; the model only
  // stores a modifier plus a single character, so refuse rather than silently
  // recording the unshifted key.
  if (event.shiftKey) return null;
  // Uppercase also reaches here from a shifted letter or Caps Lock; both are a
  // different gesture from the lowercase shortcut we store.
  const key = String(event.key || '');
  if (!/^[a-z0-9]$/.test(key)) return null;
  return { mod: Boolean(event.metaKey || event.ctrlKey), key };
}

export function matchesShortcut(event, shortcut) {
  if (!shortcut) return false;
  const key = String(event.key || '').toLowerCase();
  if (key !== shortcut.key) return false;
  if (shortcut.mod !== Boolean(event.metaKey || event.ctrlKey)) return false;
  return !event.altKey;
}

// -------------------------------------------------------------- import/export

export function exportLayout(layout) {
  return JSON.stringify(normalizeLayout(layout), null, 2);
}

export function importLayout(text) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'That file is empty.' };
  let parsed;
  try { parsed = JSON.parse(text); } catch (_error) { return { ok: false, error: 'That file is not valid JSON.' }; }
  if (!isObject(parsed)) return { ok: false, error: 'Expected a layout object.' };
  if (parsed.version !== NAV_LAYOUT_VERSION) {
    return { ok: false, error: `Unsupported layout version ${JSON.stringify(parsed.version)}. This build reads version ${NAV_LAYOUT_VERSION}.` };
  }
  if (!Array.isArray(parsed.items) || parsed.items.length === 0) return { ok: false, error: 'The layout has no bar items.' };
  const unknown = parsed.items.map((item) => item?.key).filter((key) => !parseItemKey(key) || (parseItemKey(key).kind === 'pin' && !pageById(parseItemKey(key).id)));
  if (unknown.length) return { ok: false, error: `Unknown bar item: ${unknown[0]}.` };
  if (!isValidLayout(parsed)) return { ok: false, error: 'The layout is not valid: check widths, folders and the search shortcut.' };
  return { ok: true, layout: normalizeLayout(parsed) };
}
