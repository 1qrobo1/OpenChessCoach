export const BOARD_APPEARANCE_KEY = 'openchesscoach.boardAppearance';
export const BOARD_APPEARANCE_EVENT = 'openchesscoach:board-appearance';
export const BOARD_APPEARANCE_PRESETS = {
  classic: { label: 'Classic Green', lightSquare: '#eeeed2', darkSquare: '#769656', pieceShadow: 0.5 },
  ocean: { label: 'Ocean Blue', lightSquare: '#dce7ef', darkSquare: '#66829c', pieceShadow: 1.25 },
  walnut: { label: 'Walnut', lightSquare: '#f0d9b5', darkSquare: '#b58863', pieceShadow: 1.75 }
};

export function normalizeBoardAppearance(value) {
  const saved = value && typeof value === 'object' ? value : {};
  const preset = saved.preset;
  const base = BOARD_APPEARANCE_PRESETS[preset] || BOARD_APPEARANCE_PRESETS.classic;
  if (preset !== 'custom') return { preset: BOARD_APPEARANCE_PRESETS[preset] ? preset : 'classic', ...base };
  const color = (candidate, fallback) => typeof candidate === 'string' && /^#[\da-f]{6}$/i.test(candidate) ? candidate : fallback;
  const requestedShadow = Number(saved.pieceShadow);
  return {
    preset: 'custom',
    lightSquare: color(saved.lightSquare, base.lightSquare),
    darkSquare: color(saved.darkSquare, base.darkSquare),
    pieceShadow: Number.isFinite(requestedShadow) ? Math.max(0, Math.min(4, requestedShadow)) : base.pieceShadow
  };
}

export function readBoardAppearance() {
  try { return normalizeBoardAppearance(JSON.parse(localStorage.getItem(BOARD_APPEARANCE_KEY) || '{}')); }
  catch (_error) { return normalizeBoardAppearance({ preset: 'classic' }); }
}

export const INTERACTION_PREFERENCES_KEY = 'openchesscoach.interactionPreferences';
export const DEFAULT_INTERACTION_PREFERENCES = { sounds: false, haptics: false };

export function readInteractionPreferences() {
  try { return { ...DEFAULT_INTERACTION_PREFERENCES, ...JSON.parse(localStorage.getItem(INTERACTION_PREFERENCES_KEY) || '{}') }; }
  catch (_error) { return DEFAULT_INTERACTION_PREFERENCES; }
}
