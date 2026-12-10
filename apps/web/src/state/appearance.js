import {
  CUSTOM_PIECE_SET_PREFIX,
  getCustomPieceSetById,
  readCustomPieceSets
} from './custom-piece-sets.js';

export const BOARD_APPEARANCE_KEY = 'openchesscoach.boardAppearance';
export const BOARD_APPEARANCE_EVENT = 'openchesscoach:board-appearance';
export const BOARD_APPEARANCE_PRESETS = {
  classic: { label: 'Classic Green', lightSquare: '#eeeed2', darkSquare: '#769656', pieceShadow: 0.5 },
  botanical: { label: 'Botanical Study', lightSquare: '#DCDFD3', darkSquare: '#537049', pieceShadow: 0.5 },
  obsidianSlate: { label: 'Obsidian Slate', lightSquare: '#D5DDD8', darkSquare: '#4E6358', pieceShadow: 0.75 },
  ocean: { label: 'Ocean Blue', lightSquare: '#dce7ef', darkSquare: '#66829c', pieceShadow: 1.25 },
  walnut: { label: 'Walnut', lightSquare: '#f0d9b5', darkSquare: '#b58863', pieceShadow: 1.75 },
  chromeIce: { label: 'Chrome Ice', lightSquare: '#DCEAF7', darkSquare: '#3B6D8C', pieceShadow: 0.9 },
  aeroAqua: { label: 'Aero Aqua', lightSquare: '#E6F7FF', darkSquare: '#2E90B8', pieceShadow: 0.7 },
  deckOlive: { label: 'Deck Olive', lightSquare: '#D8D6C3', darkSquare: '#4E5A47', pieceShadow: 0.6 },
  risoPaper: { label: 'Riso Coral', lightSquare: '#F9EFE1', darkSquare: '#C45063', pieceShadow: 0.4 },
  vaporTwilight: { label: 'Vapor Twilight', lightSquare: '#EBD9F7', darkSquare: '#6F3D9E', pieceShadow: 1.0 },
  amberTube: { label: 'Amber Phosphor', lightSquare: '#EED296', darkSquare: '#6E4B14', pieceShadow: 0.6 },
  bauhausGrid: { label: 'Bauhaus Primary', lightSquare: '#F5F0E4', darkSquare: '#B6322D', pieceShadow: 0.2 },
  memphisTeal: { label: 'Memphis Teal', lightSquare: '#FBF4E4', darkSquare: '#1E8A7E', pieceShadow: 0.4 },
  glasshouseMoss: { label: 'Glasshouse Moss', lightSquare: '#DCEADE', darkSquare: '#2F6B50', pieceShadow: 0.65 }
};
// Built-in piece sprites include cm-chessboard's 2 bundled default sets
// (standard.svg & staunty.svg) plus open-licensed sets in assets/pieces.
export const BOARD_PIECE_SETS = {
  cburnett: { label: 'Classic', author: 'Colin M. L. Burnett', license: 'GPL-2.0-or-later' },
  'cm-standard': { label: 'CM Standard', author: 'shaack / Wikimedia', license: 'CC BY-SA 3.0', isCmDefault: true },
  'cm-staunty': { label: 'CM Staunty', author: 'shaack / Lichess Staunty', license: 'CC BY-NC-SA 4.0', isCmDefault: true },
  celtic: { label: 'Celtic', author: 'Maurizio Monge', license: 'MIT' },
  fantasy: { label: 'Fantasy', author: 'Maurizio Monge', license: 'MIT' },
  chessnut: { label: 'Chessnut', author: 'Alexis Luengas', license: 'Apache-2.0' },
  'kiwen-suwi': { label: 'Kiwen Suwi', author: 'neverRare', license: 'CC BY 4.0' },
  rhosgfx: { label: 'RhosGFX', author: 'rhosgfx', license: 'CC0 1.0' },
  merida: { label: 'Merida', author: 'Armando H. Marroquin', license: 'GPL-2.0-or-later' }
};
export const DEFAULT_BOARD_PIECE_SET = 'cburnett';

export function normalizeBoardPieceSet(value) {
  if (typeof value === 'string' && Object.hasOwn(BOARD_PIECE_SETS, value)) {
    return value;
  }
  if (typeof value === 'string' && value.startsWith(CUSTOM_PIECE_SET_PREFIX) && getCustomPieceSetById(value)) {
    return value;
  }
  return DEFAULT_BOARD_PIECE_SET;
}

export function listAllBoardPieceSets() {
  const builtIn = Object.entries(BOARD_PIECE_SETS).map(([key, set]) => ({
    key,
    label: set.label,
    author: set.author,
    license: set.license,
    isCmDefault: Boolean(set.isCmDefault),
    isCustom: false
  }));
  const custom = readCustomPieceSets().map((set) => ({
    key: set.id,
    label: set.label,
    author: set.author,
    license: set.license,
    source: set.source,
    isCmDefault: false,
    isCustom: true
  }));
  return [...builtIn, ...custom];
}

export function normalizeBoardAppearance(value) {
  const saved = value && typeof value === 'object' ? value : {};
  const preset = saved.preset;
  const base = BOARD_APPEARANCE_PRESETS[preset] || BOARD_APPEARANCE_PRESETS.classic;
  const pieceSet = normalizeBoardPieceSet(saved.pieceSet);
  if (preset !== 'custom') return { preset: BOARD_APPEARANCE_PRESETS[preset] ? preset : 'classic', ...base, pieceSet };
  const color = (candidate, fallback) => typeof candidate === 'string' && /^#[\da-f]{6}$/i.test(candidate) ? candidate : fallback;
  const requestedShadow = Number(saved.pieceShadow);
  return {
    preset: 'custom',
    lightSquare: color(saved.lightSquare, base.lightSquare),
    darkSquare: color(saved.darkSquare, base.darkSquare),
    pieceShadow: Number.isFinite(requestedShadow) ? Math.max(0, Math.min(4, requestedShadow)) : base.pieceShadow,
    pieceSet
  };
}

export function readBoardAppearance() {
  try { return normalizeBoardAppearance(JSON.parse(localStorage.getItem(BOARD_APPEARANCE_KEY) || '{}')); }
  catch (_error) { return normalizeBoardAppearance({ preset: 'classic' }); }
}

export function saveBoardAppearance(value) {
  const normalized = normalizeBoardAppearance(value);
  try { localStorage.setItem(BOARD_APPEARANCE_KEY, JSON.stringify(normalized)); } catch (_error) { /* Keep the active appearance for this session. */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(BOARD_APPEARANCE_EVENT, { detail: normalized }));
  return normalized;
}

export const BOARD_ORIENTATION_KEY = 'openchesscoach.boardOrientation';
export const BOARD_ORIENTATION_EVENT = 'openchesscoach:board-orientation';

export function normalizeBoardOrientation(value) {
  return value === 'b' ? 'b' : value === 'w' ? 'w' : null;
}

export function readBoardOrientation() {
  try { return normalizeBoardOrientation(localStorage.getItem(BOARD_ORIENTATION_KEY)); }
  catch (_error) { return null; }
}

export function saveBoardOrientation(value) {
  const normalized = normalizeBoardOrientation(value) || 'w';
  try { localStorage.setItem(BOARD_ORIENTATION_KEY, normalized); } catch (_error) { /* Keep orientation in session memory. */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(BOARD_ORIENTATION_EVENT, { detail: normalized }));
  return normalized;
}

export const INTERACTION_PREFERENCES_KEY = 'openchesscoach.interactionPreferences';
export const INTERACTION_PREFERENCES_EVENT = 'openchesscoach:interaction-preferences';
export const DEFAULT_INTERACTION_PREFERENCES = { sounds: false, haptics: false, externalLinks: true };

export function readInteractionPreferences() {
  try { return { ...DEFAULT_INTERACTION_PREFERENCES, ...JSON.parse(localStorage.getItem(INTERACTION_PREFERENCES_KEY) || '{}') }; }
  catch (_error) { return DEFAULT_INTERACTION_PREFERENCES; }
}

export function saveInteractionPreferences(patch) {
  const next = { ...readInteractionPreferences(), ...(patch && typeof patch === 'object' ? patch : {}) };
  try { localStorage.setItem(INTERACTION_PREFERENCES_KEY, JSON.stringify(next)); } catch (_error) { /* Keep preferences in session memory. */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(INTERACTION_PREFERENCES_EVENT, { detail: next }));
  return next;
}

