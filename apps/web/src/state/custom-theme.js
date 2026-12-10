// Full Custom Theme Engine — pure normalization, WCAG contrast derivation,
// custom background (solid / gradient / uploaded or URL image with scrim & blur),
// corner geometry, typography, borders, shadows, and board/piece syncing.

import {
  BOARD_APPEARANCE_PRESETS,
  DEFAULT_BOARD_PIECE_SET,
  normalizeBoardPieceSet
} from './appearance.js';

export const CUSTOM_THEME_KEY = 'openchesscoach.customTheme';
export const CUSTOM_THEME_EVENT = 'openchesscoach:custom-theme';

export const CUSTOM_FONT_PRESETS = Object.freeze([
  {
    id: 'geometric',
    label: 'Outfit + Plus Jakarta',
    display: '"Outfit", "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
    sans: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif'
  },
  {
    id: 'editorial',
    label: 'Fraunces + Plus Jakarta',
    display: '"Fraunces", Georgia, serif',
    sans: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif'
  },
  {
    id: 'studio',
    label: 'Bricolage + Plus Jakarta',
    display: '"Bricolage Grotesque", "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
    sans: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif'
  },
  {
    id: 'modernist',
    label: 'Space Grotesk + Geometric',
    display: '"Space Grotesk", "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
    sans: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif'
  },
  {
    id: 'terminal',
    label: 'JetBrains Mono',
    display: '"JetBrains Mono", ui-monospace, monospace',
    sans: '"JetBrains Mono", ui-monospace, monospace'
  }
]);

export const CUSTOM_SHADOW_PRESETS = Object.freeze([
  { id: 'none', label: 'Flat' },
  { id: 'soft', label: 'Soft' },
  { id: 'hard', label: 'Hard Ink' },
  { id: 'glow', label: 'Glow' }
]);

export const CUSTOM_BG_MODES = Object.freeze([
  { id: 'solid', label: 'Solid' },
  { id: 'gradient', label: 'Gradient' },
  { id: 'image', label: 'Image' }
]);

export const DEFAULT_CUSTOM_THEME = Object.freeze({
  name: 'My Custom Theme',
  tone: 'dark',
  bg: '#0E1118',
  surface: '#161B26',
  surfaceRaised: '#1F2636',
  accent: '#639BFF',
  secondary: '#45D9A8',
  text: '#F1F5F9',
  muted: '#94A3B8',
  border: '#2B354A',
  backgroundMode: 'gradient',
  backgroundGradientEnd: '#1A1330',
  backgroundGradientAngle: 135,
  backgroundImage: '',
  backgroundOverlay: 42,
  backgroundBlur: 0,
  radius: 12,
  borderWidth: 1,
  shadowStyle: 'soft',
  fontPreset: 'geometric',
  boardPreset: 'ocean',
  boardLightSquare: '#dce7ef',
  boardDarkSquare: '#66829c',
  pieceSet: DEFAULT_BOARD_PIECE_SET
});

const HEX_RE = /^#[\da-f]{6}$/i;

function safeHex(value, fallback) {
  return typeof value === 'string' && HEX_RE.test(value.trim()) ? value.trim().toUpperCase() : fallback;
}

export function hexToRgb(hex) {
  const clean = safeHex(hex, '#090A0B').slice(1);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16)
  ];
}

export function rgbString(hex) {
  return hexToRgb(hex).join(', ');
}

function relativeLuminance([r, g, b]) {
  const ch = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

export function contrastInkForHex(hex) {
  const lum = relativeLuminance(hexToRgb(hex));
  return lum > 0.34 ? '#090A0B' : '#FFFFFF';
}

export function sanitizeBackgroundImageUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^data:image\/(png|jpe?g|webp|gif|avif|svg\+xml);base64,/i.test(trimmed)) {
    return trimmed.slice(0, 2_400_000);
  }
  if (/^https?:\/\/[^\s"'<>]+$/i.test(trimmed) || /^\/assets\/[^\s"'<>]+$/i.test(trimmed)) {
    return trimmed.slice(0, 2048);
  }
  return '';
}

function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function normalizeCustomTheme(value) {
  const input = value && typeof value === 'object' ? value : {};
  const tone = input.tone === 'light' ? 'light' : 'dark';
  const bg = safeHex(input.bg, DEFAULT_CUSTOM_THEME.bg);
  const surface = safeHex(input.surface, DEFAULT_CUSTOM_THEME.surface);
  const surfaceRaised = safeHex(input.surfaceRaised, DEFAULT_CUSTOM_THEME.surfaceRaised);
  const accent = safeHex(input.accent, DEFAULT_CUSTOM_THEME.accent);
  const secondary = safeHex(input.secondary, DEFAULT_CUSTOM_THEME.secondary);
  const text = safeHex(input.text, tone === 'light' ? '#121826' : '#F1F5F9');
  const muted = safeHex(input.muted, tone === 'light' ? '#4B5565' : '#94A3B8');
  const border = safeHex(input.border, tone === 'light' ? '#CBD5E1' : '#2B354A');
  const backgroundMode = CUSTOM_BG_MODES.some((m) => m.id === input.backgroundMode)
    ? input.backgroundMode
    : DEFAULT_CUSTOM_THEME.backgroundMode;
  const backgroundGradientEnd = safeHex(input.backgroundGradientEnd, DEFAULT_CUSTOM_THEME.backgroundGradientEnd);
  const backgroundGradientAngle = clamp(input.backgroundGradientAngle, 0, 360, DEFAULT_CUSTOM_THEME.backgroundGradientAngle);
  const backgroundImage = sanitizeBackgroundImageUrl(input.backgroundImage);
  const backgroundOverlay = clamp(input.backgroundOverlay, 0, 85, DEFAULT_CUSTOM_THEME.backgroundOverlay);
  const backgroundBlur = clamp(input.backgroundBlur, 0, 20, DEFAULT_CUSTOM_THEME.backgroundBlur);
  const radius = clamp(input.radius, 0, 24, DEFAULT_CUSTOM_THEME.radius);
  const borderWidth = Number(input.borderWidth) === 2 ? 2 : 1;
  const shadowStyle = CUSTOM_SHADOW_PRESETS.some((s) => s.id === input.shadowStyle)
    ? input.shadowStyle
    : DEFAULT_CUSTOM_THEME.shadowStyle;
  const fontPreset = CUSTOM_FONT_PRESETS.some((f) => f.id === input.fontPreset)
    ? input.fontPreset
    : DEFAULT_CUSTOM_THEME.fontPreset;
  const boardPreset = (input.boardPreset === 'custom' || Object.hasOwn(BOARD_APPEARANCE_PRESETS, input.boardPreset))
    ? input.boardPreset
    : DEFAULT_CUSTOM_THEME.boardPreset;
  const presetObj = BOARD_APPEARANCE_PRESETS[boardPreset] || BOARD_APPEARANCE_PRESETS.ocean;
  const boardLightSquare = safeHex(input.boardLightSquare, presetObj.lightSquare);
  const boardDarkSquare = safeHex(input.boardDarkSquare, presetObj.darkSquare);
  const pieceSet = normalizeBoardPieceSet(input.pieceSet);
  const rawName = typeof input.name === 'string' ? input.name.trim().slice(0, 36) : '';

  return {
    name: rawName || DEFAULT_CUSTOM_THEME.name,
    tone,
    bg,
    surface,
    surfaceRaised,
    accent,
    secondary,
    text,
    muted,
    border,
    backgroundMode,
    backgroundGradientEnd,
    backgroundGradientAngle,
    backgroundImage,
    backgroundOverlay,
    backgroundBlur,
    radius,
    borderWidth,
    shadowStyle,
    fontPreset,
    boardPreset,
    boardLightSquare,
    boardDarkSquare,
    pieceSet
  };
}

export function buildCustomThemeCssVars(rawTheme) {
  const t = normalizeCustomTheme(rawTheme);
  const font = CUSTOM_FONT_PRESETS.find((f) => f.id === t.fontPreset) || CUSTOM_FONT_PRESETS[0];
  const accentInk = contrastInkForHex(t.accent);
  const accentRgb = rgbString(t.accent);
  const secondaryRgb = rgbString(t.secondary);
  const surfaceRgb = rgbString(t.surface);
  const bgRgb = rgbString(t.bg);
  const textRgb = rgbString(t.text);

  const rTile = t.radius;
  const rControl = rTile === 0 ? 0 : Math.max(2, Math.round(rTile * 0.72));
  const rSm = rTile === 0 ? 0 : Math.max(2, Math.round(rTile * 0.55));
  const rXs = rTile === 0 ? 0 : Math.max(2, Math.round(rTile * 0.38));
  const rPill = rTile === 0 ? 0 : 999;
  const rSheet = rTile === 0 ? 0 : Math.min(28, rTile + 8);

  const lineStrong = t.tone === 'light'
    ? `color-mix(in srgb, ${t.border} 78%, #000000)`
    : `color-mix(in srgb, ${t.border} 76%, #FFFFFF)`;

  let cardShadow = 'none';
  let controlShadow = 'none';
  let primaryShadow = 'none';
  if (t.shadowStyle === 'soft') {
    cardShadow = t.tone === 'light'
      ? '0 8px 24px rgba(15, 23, 42, 0.08)'
      : '0 10px 28px rgba(0, 0, 0, 0.34)';
    controlShadow = t.tone === 'light'
      ? '0 2px 6px rgba(15, 23, 42, 0.06)'
      : '0 2px 8px rgba(0, 0, 0, 0.24)';
    primaryShadow = `0 6px 18px rgba(${accentRgb}, 0.28)`;
  } else if (t.shadowStyle === 'hard') {
    const hardColor = t.tone === 'light' ? t.text : t.accent;
    cardShadow = `4px 4px 0 ${hardColor}`;
    controlShadow = `2px 2px 0 ${hardColor}`;
    primaryShadow = `3px 3px 0 ${hardColor}`;
  } else if (t.shadowStyle === 'glow') {
    cardShadow = `0 0 0 1px rgba(${accentRgb}, 0.24), 0 10px 28px rgba(${accentRgb}, 0.16)`;
    controlShadow = `0 0 12px rgba(${accentRgb}, 0.14)`;
    primaryShadow = `0 0 18px rgba(${accentRgb}, 0.38)`;
  }

  let canvasBgImage = 'none';
  let customBgUrl = 'none';
  if (t.backgroundMode === 'gradient') {
    canvasBgImage = `linear-gradient(${t.backgroundGradientAngle}deg, ${t.bg} 0%, ${t.backgroundGradientEnd} 100%)`;
  } else if (t.backgroundMode === 'image' && t.backgroundImage) {
    // Escape quotes/parentheses defensively for CSS url()
    const safeUrl = t.backgroundImage.replace(/["'()\\\n\r]/g, '');
    customBgUrl = `url("${safeUrl}")`;
    canvasBgImage = 'none';
  }

  const scrimAlpha = (t.backgroundOverlay / 100).toFixed(2);
  const customBgScrim = `rgba(${bgRgb}, ${scrimAlpha})`;

  return {
    '--occ-bg': t.bg,
    '--occ-bg-deep': t.tone === 'light'
      ? `color-mix(in srgb, ${t.bg} 92%, #000000)`
      : `color-mix(in srgb, ${t.bg} 86%, #000000)`,
    '--occ-tile': t.surface,
    '--occ-tile-2': t.surfaceRaised,
    '--occ-line': t.border,
    '--occ-line-strong': lineStrong,
    '--occ-text': t.text,
    '--occ-text-soft': `rgba(${textRgb}, 0.86)`,
    '--occ-muted': t.muted,
    '--occ-dim': `rgba(${textRgb}, 0.48)`,
    '--occ-mint': t.accent,
    '--occ-mint-ink': accentInk,
    '--occ-mint-tint': `rgba(${accentRgb}, 0.16)`,
    '--occ-eyebrow-color': t.accent,
    '--occ-error': t.tone === 'light' ? '#C81E1E' : '#F87171',
    '--occ-radius-tile': `${rTile}px`,
    '--occ-radius-control': `${rControl}px`,
    '--occ-radius-sm': `${rSm}px`,
    '--occ-radius-xs': `${rXs}px`,
    '--occ-radius-pill': `${rPill}px`,
    '--occ-radius-sheet': `${rSheet}px`,
    '--occ-border-width': `${t.borderWidth}px`,
    '--occ-card-border': `${t.borderWidth}px solid ${t.border}`,
    '--occ-control-border': `${t.borderWidth}px solid ${lineStrong}`,
    '--occ-card-shadow': cardShadow,
    '--occ-control-shadow': controlShadow,
    '--occ-card-bg-image': 'none',
    '--occ-canvas-bg-image': canvasBgImage,
    '--occ-custom-bg-image': customBgUrl,
    '--occ-custom-bg-scrim': customBgScrim,
    '--occ-custom-bg-blur': `${t.backgroundBlur}px`,
    '--occ-primary-bg': t.accent,
    '--occ-primary-color': accentInk,
    '--occ-primary-border': `${t.borderWidth}px solid ${t.borderWidth === 2 ? t.text : 'transparent'}`,
    '--occ-primary-shadow': primaryShadow,
    '--occ-secondary-bg': t.surfaceRaised,
    '--occ-secondary-color': t.text,
    '--occ-secondary-border': `${t.borderWidth}px solid ${lineStrong}`,
    '--occ-secondary-shadow': controlShadow,
    '--font-display': font.display,
    '--font-sans': font.sans,
    '--glass-tint-rgb': surfaceRgb,
    '--glass-glow-a': `rgba(${accentRgb}, 0.22)`,
    '--glass-glow-b': `rgba(${secondaryRgb}, 0.16)`
  };
}

export const CUSTOM_THEME_CSS_VAR_KEYS = Object.freeze(
  Object.keys(buildCustomThemeCssVars(DEFAULT_CUSTOM_THEME))
);

export function readCustomTheme() {
  try {
    const raw = localStorage.getItem(CUSTOM_THEME_KEY);
    if (!raw) return normalizeCustomTheme(DEFAULT_CUSTOM_THEME);
    return normalizeCustomTheme(JSON.parse(raw));
  } catch (_error) {
    return normalizeCustomTheme(DEFAULT_CUSTOM_THEME);
  }
}

const CUSTOM_STYLE_TAG_ID = 'occ-custom-theme-vars';

export function buildCustomThemeStyleSheet(theme) {
  const vars = buildCustomThemeCssVars(theme);
  const decls = Object.entries(vars)
    .map(([key, value]) => `  ${key}: ${value};`)
    .join('\n');
  return `html[data-ui-style="custom"],\n[data-ui-style="custom"] .occ {\n${decls}\n}`;
}

export function applyCustomThemeToDocument(theme) {
  if (typeof document === 'undefined') return;
  const normalized = normalizeCustomTheme(theme);
  const root = document.documentElement;
  let styleEl = document.getElementById(CUSTOM_STYLE_TAG_ID);
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = CUSTOM_STYLE_TAG_ID;
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = buildCustomThemeStyleSheet(normalized);
  root.dataset.uiTone = normalized.tone;
  root.dataset.theme = normalized.tone;
  root.dataset.customBg = (normalized.backgroundMode === 'image' && normalized.backgroundImage)
    ? 'image'
    : normalized.backgroundMode;
  root.dataset.customSquare = normalized.radius === 0 ? 'true' : 'false';
}

export function clearCustomThemeFromDocument() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const styleEl = document.getElementById(CUSTOM_STYLE_TAG_ID);
  if (styleEl) styleEl.remove();
  for (const key of CUSTOM_THEME_CSS_VAR_KEYS) {
    root.style.removeProperty(key);
  }
  delete root.dataset.customBg;
  delete root.dataset.customSquare;
}

export function saveCustomTheme(patchOrTheme, { replace = false } = {}) {
  const next = normalizeCustomTheme(
    replace ? patchOrTheme : { ...readCustomTheme(), ...(patchOrTheme && typeof patchOrTheme === 'object' ? patchOrTheme : {}) }
  );
  try {
    localStorage.setItem(CUSTOM_THEME_KEY, JSON.stringify(next));
  } catch (_error) {
    // Keep active theme in session memory if localStorage quota is exceeded
  }
  if (typeof document !== 'undefined' && document.documentElement.dataset.uiStyle === 'custom') {
    applyCustomThemeToDocument(next);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CUSTOM_THEME_EVENT, { detail: next }));
  }
  return next;
}

export function customThemeFromStylePreset(styleObj) {
  if (!styleObj || !styleObj.swatches) return normalizeCustomTheme(DEFAULT_CUSTOM_THEME);
  const sw = styleObj.swatches;
  const isLight = styleObj.tone === 'light';
  const boardPresetKey = Object.hasOwn(BOARD_APPEARANCE_PRESETS, styleObj.boardPreset)
    ? styleObj.boardPreset
    : 'classic';
  const board = BOARD_APPEARANCE_PRESETS[boardPresetKey];
  const radiusMatch = String(styleObj.radius || '').match(/(\d+)px/);
  const parsedRadius = radiusMatch ? Number(radiusMatch[1]) : 12;
  const isHard = styleObj.id === 'bauhaus-1925' || styleObj.id === 'memphis-84';
  const fontPreset = styleObj.id === 'crt-phosphor' || styleObj.id === 'cassette-futurism'
    ? 'terminal'
    : styleObj.id === 'bauhaus-1925'
      ? 'modernist'
      : styleObj.id === 'memphis-84'
        ? 'studio'
        : styleObj.id === 'y2k-chrome' || styleObj.id === 'vaporwave-94'
          ? 'geometric'
          : 'editorial';

  return normalizeCustomTheme({
    name: `${styleObj.name} Custom`,
    tone: styleObj.tone,
    bg: sw.bg,
    surface: sw.surface,
    surfaceRaised: isLight ? '#F1F5F9' : '#1E2430',
    accent: sw.accent,
    secondary: sw.secondary,
    text: sw.text,
    muted: isLight ? '#475569' : '#9CA3AF',
    border: isHard ? sw.text : (isLight ? '#CBD5E1' : '#2D3442'),
    backgroundMode: 'solid',
    backgroundGradientEnd: sw.surface,
    backgroundGradientAngle: 135,
    backgroundImage: '',
    backgroundOverlay: 42,
    backgroundBlur: 0,
    radius: parsedRadius,
    borderWidth: isHard ? 2 : 1,
    shadowStyle: isHard ? 'hard' : (styleObj.id === 'forest-club' ? 'none' : 'soft'),
    fontPreset,
    boardPreset: boardPresetKey,
    boardLightSquare: board.lightSquare,
    boardDarkSquare: board.darkSquare,
    pieceSet: styleObj.pieceSet || DEFAULT_BOARD_PIECE_SET
  });
}

// Downscale an uploaded background image to fit comfortably inside localStorage
// while preserving crisp full-screen quality.
export function compressBackgroundImageFile(file, { maxDimension = 1440, quality = 0.82 } = {}) {
  return new Promise((resolve, reject) => {
    if (!file) { reject(new Error('No image selected.')); return; }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (typeof Image === 'undefined' || typeof document === 'undefined' || file.type === 'image/svg+xml') {
        resolve(dataUrl);
        return;
      }
      const img = new Image();
      img.onerror = () => resolve(dataUrl);
      img.onload = () => {
        try {
          const scale = Math.min(1, maxDimension / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(1, Math.round((img.width || 1) * scale));
          const h = Math.max(1, Math.round((img.height || 1) * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) { resolve(dataUrl); return; }
          ctx.drawImage(img, 0, 0, w, h);
          const compressed = canvas.toDataURL('image/jpeg', quality);
          resolve(compressed.length < dataUrl.length ? compressed : dataUrl);
        } catch (_err) {
          resolve(dataUrl);
        }
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}
