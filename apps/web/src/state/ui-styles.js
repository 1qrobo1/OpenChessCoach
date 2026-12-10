// Multi-Style UI/UX Design, Navigation Shell, Collapsible Sidebar, Density & Glass Registry.
// Combines 10 curated niche visual systems + 1 full Custom Theme Studio
// with 3 structural navigation shells (Collapsible Sidebar, Top Bar, Floating Dock),
// theme-paired chessboard & piece presets, 3 spacing densities, and 3 surface finishes.

import { BOARD_APPEARANCE_PRESETS, saveBoardAppearance } from './appearance.js';
import {
  applyCustomThemeToDocument,
  clearCustomThemeFromDocument,
  readCustomTheme
} from './custom-theme.js';

export const UI_STYLE_KEY = 'openchesscoach.uiStyle';
export const UI_SHELL_KEY = 'openchesscoach.navShell';
export const UI_SIDEBAR_COLLAPSED_KEY = 'openchesscoach.sidebarCollapsed';
export const UI_DENSITY_KEY = 'openchesscoach.uiDensity';
export const UI_GLASS_KEY = 'openchesscoach.uiGlass';
export const UI_STYLE_EVENT = 'openchesscoach:ui-style';

export const DEFAULT_UI_STYLE = 'forest-club';
export const DEFAULT_NAV_SHELL = 'sidebar';
export const DEFAULT_UI_DENSITY = 'balanced';
export const DEFAULT_UI_GLASS = 'solid';

export const NAV_SHELLS = Object.freeze([
  {
    id: 'sidebar',
    name: 'Collapsible Sidebar',
    shortName: 'Sidebar',
    description: 'Collapsible workspace sidebar — expands to 236px with labels or collapses to a 72px icon rail.'
  },
  {
    id: 'topbar',
    name: 'Top Bar',
    shortName: 'Top Bar',
    description: 'Single-row horizontal bar with customizable pins, folders, and quick search.'
  },
  {
    id: 'dock',
    name: 'Floating Dock',
    shortName: 'Dock',
    description: 'Frameless full-bleed canvas anchored by a single centered floating glass dock.'
  }
]);

const LEGACY_SHELL_ALIASES = Object.freeze({
  rail: 'sidebar',
  editorial: 'topbar'
});

export const UI_DENSITIES = Object.freeze([
  { id: 'compact', name: 'Compact', description: 'Tighter spacing for maximum data on screen.' },
  { id: 'balanced', name: 'Balanced', description: 'Comfortable rhythm across boards and analytics.' },
  { id: 'spacious', name: 'Spacious', description: 'Airier editorial margins and relaxed cards.' }
]);

export const UI_GLASS_MODES = Object.freeze([
  { id: 'solid', name: 'Solid Matte', description: 'Crisp opaque cards with zero backdrop blur.' },
  { id: 'frosted', name: 'Frosted Glass', description: 'Subtle translucent panels with soft satin blur.' },
  { id: 'liquid-glass', name: 'Apple Liquid Glass', description: 'Refractive translucent glass with specular rim highlights and deep fluid blur.' }
]);

export const UI_STYLES = Object.freeze([
  {
    id: 'forest-club',
    name: 'Obsidian Default',
    tone: 'dark',
    category: 'Default Studio',
    defaultShell: 'sidebar',
    defaultSidebarCollapsed: false,
    defaultDensity: 'balanced',
    defaultGlass: 'solid',
    supportsGlass: true,
    boardPreset: 'obsidianSlate',
    pieceSet: 'cburnett',
    architectureTag: 'Sidebar · Pure Obsidian',
    inspiration: 'OpenChessCoach Signature',
    tagline: 'Pure-neutral obsidian surfaces with 1px hairline borders, crisp off-white ink, and balanced darker mint.',
    typography: 'Fraunces Display + Tabular Sans',
    radius: '12px hairline tiles',
    swatches: { bg: '#090A0B', surface: '#111214', accent: '#4CC88E', secondary: '#7A8478', text: '#EDEDED' }
  },
  {
    id: 'y2k-chrome',
    name: 'Y2K Cyber Chrome',
    tone: 'dark',
    category: 'Millennium 2000',
    defaultShell: 'dock',
    defaultSidebarCollapsed: false,
    defaultDensity: 'balanced',
    defaultGlass: 'liquid-glass',
    supportsGlass: true,
    boardPreset: 'chromeIce',
    pieceSet: 'rhosgfx',
    architectureTag: 'Floating Dock · Liquid Mercury',
    inspiration: '2000s Sony MiniDisc · Liquid Chrome',
    tagline: 'Brushed titanium surfaces, liquid-silver bevel highlights, electric ice-cyan accents, and floating cyber dock.',
    typography: 'Outfit Geometric + Tabular Mono',
    radius: '20px chrome bevel',
    swatches: { bg: '#0C1018', surface: '#161C28', accent: '#38E8FF', secondary: '#5CFFB8', text: '#ECF6FF' }
  },
  {
    id: 'frutiger-aero',
    name: 'Frutiger Aero 2007',
    tone: 'light',
    category: 'Glossy Aqua',
    defaultShell: 'sidebar',
    defaultSidebarCollapsed: false,
    defaultDensity: 'spacious',
    defaultGlass: 'liquid-glass',
    supportsGlass: true,
    boardPreset: 'aeroAqua',
    pieceSet: 'chessnut',
    architectureTag: 'Sidebar · Glossy Sky Glass',
    inspiration: '2007 Vista Glass · Eco-Aqua Optimism',
    tagline: 'Dewy sky-mist canvas, glossy top-lit aqua panes with bright specular sheen, and crisp meadow-emerald highlights.',
    typography: 'Plus Jakarta + Humanist Sans',
    radius: '18px aqua dome',
    swatches: { bg: '#E4F3FF', surface: '#FFFFFF', accent: '#0284C7', secondary: '#059669', text: '#0B253A' }
  },
  {
    id: 'cassette-futurism',
    name: "Cassette Futurism '79",
    tone: 'dark',
    category: 'Analog Sci-Fi',
    defaultShell: 'sidebar',
    defaultSidebarCollapsed: true,
    defaultDensity: 'compact',
    defaultGlass: 'solid',
    supportsGlass: true,
    boardPreset: 'deckOlive',
    pieceSet: 'cm-standard',
    architectureTag: 'Compact Sidebar · Deck Console',
    inspiration: '1979 Nostromo · Syd Mead Industrial',
    tagline: 'Matte olive-charcoal hardware console, chamfered instrument panels, tungsten amber indicators, and oscilloscope green.',
    typography: 'JetBrains Mono + Industrial Sans',
    radius: '4px chamfered deck',
    swatches: { bg: '#111411', surface: '#191E19', accent: '#FF9E2C', secondary: '#5CE68A', text: '#E7E9DF' }
  },
  {
    id: 'risograph-tokyo',
    name: 'Risograph Zine',
    tone: 'light',
    category: 'Indie Print',
    defaultShell: 'topbar',
    defaultSidebarCollapsed: false,
    defaultDensity: 'spacious',
    defaultGlass: 'solid',
    supportsGlass: true,
    boardPreset: 'risoPaper',
    pieceSet: 'merida',
    architectureTag: 'Top Bar · Duotone Press',
    inspiration: 'Tokyo Indie Zine · 2-Drum Riso Ink',
    tagline: 'Warm rice-paper stock with fluorescent-coral and riso-cobalt duotone offset ink registers and crisp editorial rhythm.',
    typography: 'Fraunces Press + Public Sans',
    radius: '3px cut-sheet',
    swatches: { bg: '#F6EFE2', surface: '#FFFDF8', accent: '#E11D48', secondary: '#1D4ED8', text: '#1C1917' }
  },
  {
    id: 'vaporwave-94',
    name: 'Vaporwave 1994',
    tone: 'dark',
    category: 'VHS Mallwave',
    defaultShell: 'dock',
    defaultSidebarCollapsed: false,
    defaultDensity: 'balanced',
    defaultGlass: 'frosted',
    supportsGlass: true,
    boardPreset: 'vaporTwilight',
    pieceSet: 'fantasy',
    architectureTag: 'Floating Dock · Neon Twilight',
    inspiration: '1994 Late-Night VHS · Sunset Plaza',
    tagline: 'Deep midnight-plum glass cards bathed in sunset-magenta and pool-tile turquoise with dreamy horizon luminescence.',
    typography: 'Outfit Display + Retro Mono',
    radius: '14px synthwave tile',
    swatches: { bg: '#120A20', surface: '#1D1133', accent: '#FF5CA8', secondary: '#2EE6D6', text: '#FCEEFF' }
  },
  {
    id: 'crt-phosphor',
    name: 'Amber CRT Phosphor',
    tone: 'dark',
    category: 'Retro Hardware',
    defaultShell: 'sidebar',
    defaultSidebarCollapsed: true,
    defaultDensity: 'compact',
    defaultGlass: 'solid',
    supportsGlass: true,
    boardPreset: 'amberTube',
    pieceSet: 'cm-staunty',
    architectureTag: 'Compact Sidebar · P3 Monochrome',
    inspiration: '1983 P3 Amber Terminal · Cathode Tube',
    tagline: 'Pitch-dark cathode black, warm P3 amber phosphor typography, subtle scanline micro-grid, and pure monospace rhythm.',
    typography: 'JetBrains Mono All-Caps',
    radius: '2px cathode frame',
    swatches: { bg: '#090703', surface: '#141007', accent: '#FFB000', secondary: '#FFD166', text: '#FFE6B3' }
  },
  {
    id: 'bauhaus-1925',
    name: 'Bauhaus 1925',
    tone: 'light',
    category: 'Modernist Grid',
    defaultShell: 'topbar',
    defaultSidebarCollapsed: false,
    defaultDensity: 'balanced',
    defaultGlass: 'solid',
    supportsGlass: false,
    boardPreset: 'bauhausGrid',
    pieceSet: 'kiwen-suwi',
    architectureTag: 'Top Bar · 2px Drafting Grid',
    inspiration: 'Dessau Bauhaus · Geometric Constructivism',
    tagline: 'Archival drafting cream, strict 2px black structural borders, hard 4px ink shadows, and primary crimson geometry.',
    typography: 'Space Grotesk + Geometric Sans',
    radius: '0px strict square',
    swatches: { bg: '#F4EFE3', surface: '#FFFFFF', accent: '#C81E1E', secondary: '#1D4ED8', text: '#141414' }
  },
  {
    id: 'memphis-84',
    name: "Memphis Milano '84",
    tone: 'light',
    category: 'Postmodern Pop',
    defaultShell: 'topbar',
    defaultSidebarCollapsed: false,
    defaultDensity: 'balanced',
    defaultGlass: 'solid',
    supportsGlass: false,
    boardPreset: 'memphisTeal',
    pieceSet: 'celtic',
    architectureTag: 'Top Bar · Postmodern Gallery',
    inspiration: 'Ettore Sottsass · 1984 Milanese Studio',
    tagline: 'Gallery chalk canvas with crisp 2px ink borders, vivid teal offset shadows, and playful postmodern coral hits.',
    typography: 'Bricolage Grotesque + Tabular Sans',
    radius: '10px studio block',
    swatches: { bg: '#FBF7EE', surface: '#FFFFFF', accent: '#008F80', secondary: '#E8436A', text: '#16161A' }
  },
  {
    id: 'solarpunk-botanical',
    name: 'Solarpunk Conservatory',
    tone: 'dark',
    category: 'Eco-Futurism',
    defaultShell: 'sidebar',
    defaultSidebarCollapsed: false,
    defaultDensity: 'spacious',
    defaultGlass: 'frosted',
    supportsGlass: true,
    boardPreset: 'glasshouseMoss',
    pieceSet: 'merida',
    architectureTag: 'Sidebar · Glasshouse Atrium',
    inspiration: 'Art-Nouveau Greenhouse · Eco-Futurism',
    tagline: 'Deep botanical glasshouse moss, frosted sunlit-chlorophyll cards, and serene conservatory teal accents.',
    typography: 'Fraunces Botanical + DM Sans',
    radius: '18px arched greenhouse',
    swatches: { bg: '#0A1611', surface: '#12241C', accent: '#52E09B', secondary: '#2DD4BF', text: '#EDF7F1' }
  },
  {
    id: 'custom',
    name: 'Custom Theme',
    tone: 'dark',
    category: 'Theme Builder',
    isCustom: true,
    defaultShell: 'sidebar',
    defaultSidebarCollapsed: false,
    defaultDensity: 'balanced',
    defaultGlass: 'solid',
    supportsGlass: true,
    boardPreset: 'ocean',
    pieceSet: 'cburnett',
    architectureTag: 'Full Custom · Wallpaper & Palette',
    inspiration: 'Your Own Design System',
    tagline: 'Customize every color, corner radius, font pairing, border, shadow, board, piece set, and background image or gradient.',
    typography: 'Customizable',
    radius: '0px–24px custom',
    swatches: { bg: '#0E1118', surface: '#161B26', accent: '#639BFF', secondary: '#45D9A8', text: '#F1F5F9' }
  }
]);

const LEGACY_STYLE_ALIASES = Object.freeze({
  'spatial-glass': 'y2k-chrome',
  'nordic-frost': 'frutiger-aero',
  'sigma-noir': 'cassette-futurism',
  'swiss-paper': 'risograph-tokyo',
  'linear-slate': 'vaporwave-94',
  'quant-terminal': 'crt-phosphor',
  'neo-brutalist': 'bauhaus-1925',
  'warm-clay': 'memphis-84',
  'tournament-felt': 'solarpunk-botanical'
});

export function styleById(id) {
  const resolved = LEGACY_STYLE_ALIASES[id] || id;
  const found = UI_STYLES.find((s) => s.id === resolved) || UI_STYLES[0];
  if (found.id === 'custom') {
    const custom = readCustomTheme();
    return {
      ...found,
      name: custom.name || found.name,
      tone: custom.tone,
      boardPreset: custom.boardPreset,
      pieceSet: custom.pieceSet,
      swatches: {
        bg: custom.bg,
        surface: custom.surface,
        accent: custom.accent,
        secondary: custom.secondary,
        text: custom.text
      }
    };
  }
  return found;
}

export function shellById(id) {
  const resolved = LEGACY_SHELL_ALIASES[id] || id;
  return NAV_SHELLS.find((s) => s.id === resolved) || NAV_SHELLS.find((s) => s.id === DEFAULT_NAV_SHELL) || NAV_SHELLS[0];
}

export function densityById(id) {
  return UI_DENSITIES.find((d) => d.id === id) || UI_DENSITIES[1];
}

export function glassById(id) {
  return UI_GLASS_MODES.find((g) => g.id === id) || UI_GLASS_MODES[0];
}

export function readUiStyle() {
  try {
    const saved = localStorage.getItem(UI_STYLE_KEY);
    return styleById(saved).id;
  } catch (_error) {
    return DEFAULT_UI_STYLE;
  }
}

export function readNavShell() {
  try {
    const saved = localStorage.getItem(UI_SHELL_KEY);
    if (saved) {
      const resolved = LEGACY_SHELL_ALIASES[saved] || saved;
      if (NAV_SHELLS.some((s) => s.id === resolved)) return resolved;
    }
    return styleById(readUiStyle()).defaultShell || DEFAULT_NAV_SHELL;
  } catch (_error) {
    return DEFAULT_NAV_SHELL;
  }
}

export function readSidebarCollapsed() {
  try {
    const saved = localStorage.getItem(UI_SIDEBAR_COLLAPSED_KEY);
    if (saved === 'true') return true;
    if (saved === 'false') return false;
    // Migrate legacy 'rail' saved shell into collapsed sidebar
    const savedShell = localStorage.getItem(UI_SHELL_KEY);
    if (savedShell === 'rail') return true;
    return Boolean(styleById(readUiStyle()).defaultSidebarCollapsed);
  } catch (_error) {
    return false;
  }
}

export function readUiDensity() {
  try {
    const saved = localStorage.getItem(UI_DENSITY_KEY);
    if (saved && UI_DENSITIES.some((d) => d.id === saved)) return saved;
    return styleById(readUiStyle()).defaultDensity || DEFAULT_UI_DENSITY;
  } catch (_error) {
    return DEFAULT_UI_DENSITY;
  }
}

export function readUiGlass() {
  try {
    const saved = localStorage.getItem(UI_GLASS_KEY);
    if (saved && UI_GLASS_MODES.some((g) => g.id === saved)) return saved;
    return styleById(readUiStyle()).defaultGlass || DEFAULT_UI_GLASS;
  } catch (_error) {
    return DEFAULT_UI_GLASS;
  }
}

function emitUiStyleState() {
  const style = styleById(readUiStyle());
  const shell = readNavShell();
  const sidebarCollapsed = readSidebarCollapsed();
  const density = readUiDensity();
  const glass = readUiGlass();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(UI_STYLE_EVENT, {
      detail: { ...style, shell, sidebarCollapsed, density, glass }
    }));
  }
  return { style, shell, sidebarCollapsed, density, glass };
}

export function applyNavShell(shellId, { persist = true } = {}) {
  const shell = shellById(shellId);
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.navShell = shell.id;
  }
  if (persist) {
    try { localStorage.setItem(UI_SHELL_KEY, shell.id); } catch (_error) { /* session-only */ }
  }
  emitUiStyleState();
  return shell;
}

export function applySidebarCollapsed(collapsed, { persist = true } = {}) {
  const next = Boolean(collapsed);
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.sidebarCollapsed = next ? 'true' : 'false';
  }
  if (persist) {
    try { localStorage.setItem(UI_SIDEBAR_COLLAPSED_KEY, next ? 'true' : 'false'); } catch (_error) { /* session-only */ }
  }
  emitUiStyleState();
  return next;
}

export function applyUiDensity(densityId, { persist = true } = {}) {
  const density = densityById(densityId);
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.uiDensity = density.id;
  }
  if (persist) {
    try { localStorage.setItem(UI_DENSITY_KEY, density.id); } catch (_error) { /* session-only */ }
  }
  emitUiStyleState();
  return density;
}

export function applyUiGlass(glassId, { persist = true } = {}) {
  const glass = glassById(glassId);
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.uiGlass = glass.id;
  }
  if (persist) {
    try { localStorage.setItem(UI_GLASS_KEY, glass.id); } catch (_error) { /* session-only */ }
  }
  emitUiStyleState();
  return glass;
}

export function syncBoardForStyle(style) {
  if (!style) return null;
  if (style.id === 'custom') {
    const custom = readCustomTheme();
    if (custom.boardPreset === 'custom') {
      return saveBoardAppearance({
        preset: 'custom',
        lightSquare: custom.boardLightSquare,
        darkSquare: custom.boardDarkSquare,
        pieceShadow: 0.6,
        pieceSet: custom.pieceSet
      });
    }
    const presetConfig = BOARD_APPEARANCE_PRESETS[custom.boardPreset] || BOARD_APPEARANCE_PRESETS.ocean;
    return saveBoardAppearance({
      preset: custom.boardPreset,
      ...presetConfig,
      pieceSet: custom.pieceSet
    });
  }
  const presetKey = Object.hasOwn(BOARD_APPEARANCE_PRESETS, style.boardPreset) ? style.boardPreset : 'classic';
  const presetConfig = BOARD_APPEARANCE_PRESETS[presetKey];
  return saveBoardAppearance({
    preset: presetKey,
    ...presetConfig,
    pieceSet: style.pieceSet
  });
}

export function applyUiStyle(id, { persist = true, syncShell = true, syncGlass = true, syncBoard = false } = {}) {
  const style = styleById(id);
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.uiStyle = style.id;
    if (style.id === 'custom') {
      applyCustomThemeToDocument(readCustomTheme());
    } else {
      clearCustomThemeFromDocument();
      document.documentElement.dataset.uiTone = style.tone;
      document.documentElement.dataset.theme = style.tone;
    }
  }
  if (persist) {
    try { localStorage.setItem(UI_STYLE_KEY, style.id); } catch (_error) { /* session-only */ }
  }
  if (syncBoard) {
    syncBoardForStyle(style);
  }
  if (syncShell) {
    applyNavShell(style.defaultShell, { persist });
    applySidebarCollapsed(Boolean(style.defaultSidebarCollapsed), { persist });
    applyUiDensity(style.defaultDensity, { persist });
  }
  if (syncGlass) {
    applyUiGlass(style.defaultGlass || DEFAULT_UI_GLASS, { persist });
  }
  if (!syncShell && !syncGlass) {
    emitUiStyleState();
  }
  return style;
}

export function hydrateUiAppearance() {
  const styleId = readUiStyle();
  const shellId = readNavShell();
  const sidebarCollapsed = readSidebarCollapsed();
  const densityId = readUiDensity();
  const glassId = readUiGlass();
  applyUiStyle(styleId, { persist: false, syncShell: false, syncGlass: false, syncBoard: false });
  applyNavShell(shellId, { persist: false });
  applySidebarCollapsed(sidebarCollapsed, { persist: false });
  applyUiDensity(densityId, { persist: false });
  applyUiGlass(glassId, { persist: false });
  return { styleId, shellId, sidebarCollapsed, densityId, glassId };
}
