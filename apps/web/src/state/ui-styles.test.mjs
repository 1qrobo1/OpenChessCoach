import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { BOARD_APPEARANCE_PRESETS, BOARD_PIECE_SETS } from './appearance.js';
import {
  DEFAULT_CUSTOM_THEME,
  buildCustomThemeCssVars,
  contrastInkForHex,
  customThemeFromStylePreset,
  normalizeCustomTheme,
  sanitizeBackgroundImageUrl
} from './custom-theme.js';
import {
  DEFAULT_NAV_SHELL,
  DEFAULT_UI_DENSITY,
  DEFAULT_UI_GLASS,
  DEFAULT_UI_STYLE,
  NAV_SHELLS,
  UI_DENSITIES,
  UI_GLASS_MODES,
  UI_STYLES,
  densityById,
  glassById,
  shellById,
  styleById
} from './ui-styles.js';

test('navigation shells contain only collapsible sidebar, topbar, and dock (no masthead or separate rail)', () => {
  const shellIds = NAV_SHELLS.map((s) => s.id);
  assert.deepEqual(shellIds, ['sidebar', 'topbar', 'dock']);
  assert.equal(shellById('rail').id, 'sidebar');
  assert.equal(shellById('editorial').id, 'topbar');
  assert.equal(shellById('missing').id, DEFAULT_NAV_SHELL);
});

test('every UI style references valid shell, density, glass, board preset, and piece set', () => {
  const shellIds = new Set(NAV_SHELLS.map((s) => s.id));
  const densityIds = new Set(UI_DENSITIES.map((d) => d.id));
  const glassIds = new Set(UI_GLASS_MODES.map((g) => g.id));
  const usedShells = new Set();
  const usedGlass = new Set();

  assert.equal(UI_STYLES.length, 11);
  assert.equal(UI_GLASS_MODES.length, 3);

  for (const style of UI_STYLES) {
    assert.ok(shellIds.has(style.defaultShell), `Invalid shell for ${style.id}`);
    assert.ok(densityIds.has(style.defaultDensity), `Invalid density for ${style.id}`);
    assert.ok(glassIds.has(style.defaultGlass), `Invalid glass mode for ${style.id}`);
    assert.ok(Object.hasOwn(BOARD_APPEARANCE_PRESETS, style.boardPreset), `Invalid boardPreset "${style.boardPreset}" for ${style.id}`);
    assert.ok(Object.hasOwn(BOARD_PIECE_SETS, style.pieceSet), `Invalid pieceSet "${style.pieceSet}" for ${style.id}`);
    assert.ok(style.architectureTag && style.architectureTag.length > 4);
    assert.ok(!/masthead|icon rail/i.test(style.architectureTag), `Removed shell label leaked in ${style.id}`);
    usedShells.add(style.defaultShell);
    usedGlass.add(style.defaultGlass);
  }

  for (const shellId of shellIds) {
    assert.ok(usedShells.has(shellId), `Shell ${shellId} is not represented by any style`);
  }
  for (const glassId of glassIds) {
    assert.ok(usedGlass.has(glassId), `Glass mode ${glassId} is not represented by any style`);
  }
});

test('niche styles include cult aesthetics, custom theme, and resolve legacy aliases cleanly', () => {
  const ids = new Set(UI_STYLES.map((s) => s.id));
  for (const expected of [
    'forest-club',
    'y2k-chrome',
    'frutiger-aero',
    'cassette-futurism',
    'risograph-tokyo',
    'vaporwave-94',
    'crt-phosphor',
    'bauhaus-1925',
    'memphis-84',
    'solarpunk-botanical',
    'custom'
  ]) {
    assert.ok(ids.has(expected), `Missing style ${expected}`);
  }

  assert.equal(styleById('spatial-glass').id, 'y2k-chrome');
  assert.equal(styleById('nordic-frost').id, 'frutiger-aero');
  assert.equal(styleById('quant-terminal').id, 'crt-phosphor');
  assert.equal(styleById('neo-brutalist').id, 'bauhaus-1925');
  assert.equal(styleById('swiss-paper').id, 'risograph-tokyo');
});

test('fallback lookups return safe defaults for unknown ids', () => {
  assert.equal(styleById('missing').id, DEFAULT_UI_STYLE);
  assert.equal(shellById('missing').id, DEFAULT_NAV_SHELL);
  assert.equal(densityById('missing').id, DEFAULT_UI_DENSITY);
  assert.equal(glassById('missing').id, DEFAULT_UI_GLASS);
});

test('custom theme engine normalizes inputs, derives full CSS tokens, and sanitizes background URLs', () => {
  assert.equal(sanitizeBackgroundImageUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeBackgroundImageUrl('https://example.com/bg.jpg'), 'https://example.com/bg.jpg');
  assert.match(sanitizeBackgroundImageUrl('data:image/png;base64,AAAA'), /^data:image\/png;base64,/);

  assert.equal(contrastInkForHex('#FFFFFF'), '#090A0B');
  assert.equal(contrastInkForHex('#111827'), '#FFFFFF');

  const sharp = normalizeCustomTheme({
    name: 'Square Midnight',
    tone: 'dark',
    bg: '#10121a',
    accent: '#38e8ff',
    radius: 0,
    borderWidth: 2,
    shadowStyle: 'hard',
    backgroundMode: 'image',
    backgroundImage: 'data:image/png;base64,iVBORw0KGgo=',
    backgroundOverlay: 50,
    backgroundBlur: 6,
    boardPreset: 'chromeIce',
    pieceSet: 'merida'
  });
  assert.equal(sharp.radius, 0);
  assert.equal(sharp.borderWidth, 2);

  const vars = buildCustomThemeCssVars(sharp);
  assert.equal(vars['--occ-radius-tile'], '0px');
  assert.equal(vars['--occ-radius-pill'], '0px');
  assert.equal(vars['--occ-border-width'], '2px');
  assert.match(vars['--occ-custom-bg-image'], /^url\("data:image\/png;base64,/);
  assert.equal(vars['--occ-custom-bg-blur'], '6px');
  assert.equal(vars['--occ-mint-ink'], '#090A0B');

  const cloned = customThemeFromStylePreset(styleById('bauhaus-1925'));
  assert.equal(cloned.tone, 'light');
  assert.equal(cloned.radius, 0);
  assert.equal(cloned.boardPreset, 'bauhausGrid');
  assert.equal(cloned.pieceSet, 'kiwen-suwi');

  const defVars = buildCustomThemeCssVars(DEFAULT_CUSTOM_THEME);
  assert.match(defVars['--occ-canvas-bg-image'], /^linear-gradient\(/);
});

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function extractThemeBlock(css, themeId) {
  const escaped = themeId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `html\\[data-ui-style="${escaped}"\\],\\s*\\[data-ui-style="${escaped}"\\]\\s*\\.occ\\s*\\{([\\s\\S]*?)\\}`,
    'm'
  );
  const m = css.match(re);
  return m ? m[1] : null;
}

test('every preset theme in UI_STYLES defines a complete semantic token contract in ui-styles.css', () => {
  const css = fs.readFileSync(path.join(SRC_DIR, 'ui-styles.css'), 'utf8');
  const requiredTokens = [
    '--occ-bg',
    '--occ-tile',
    '--occ-tile-2',
    '--occ-text',
    '--occ-muted',
    '--occ-mint',
    '--occ-mint-ink',
    '--occ-radius-tile',
    '--occ-radius-control',
    '--occ-radius-sm',
    '--occ-radius-xs',
    '--occ-radius-pill',
    '--occ-radius-sheet',
    '--occ-card-border',
    '--occ-card-shadow',
    '--occ-primary-bg',
    '--occ-primary-color',
    '--occ-primary-border',
    '--occ-primary-shadow',
    '--font-display'
  ];

  for (const style of UI_STYLES.filter((s) => !s.isCustom)) {
    const block = extractThemeBlock(css, style.id);
    assert.ok(block, `Missing html + .occ token block for theme "${style.id}"`);
    for (const token of requiredTokens) {
      const tokenRe = new RegExp(`${token}\\s*:`);
      assert.ok(tokenRe.test(block), `Theme "${style.id}" is missing ${token}`);
    }
  }

  const bauhaus = extractThemeBlock(css, 'bauhaus-1925');
  for (const r of ['--occ-radius-tile', '--occ-radius-control', '--occ-radius-sm', '--occ-radius-xs', '--occ-radius-pill', '--occ-radius-sheet']) {
    assert.match(bauhaus, new RegExp(`${r}:\\s*0px\\s*;`), `Bauhaus must keep ${r}: 0px`);
  }
  const crt = extractThemeBlock(css, 'crt-phosphor');
  assert.match(crt, /--occ-radius-tile:\s*2px\s*;/);
  const riso = extractThemeBlock(css, 'risograph-tokyo');
  assert.match(riso, /--occ-radius-tile:\s*3px\s*;/);
  const cassette = extractThemeBlock(css, 'cassette-futurism');
  assert.match(cassette, /--occ-radius-tile:\s*4px\s*;/);
});

test('workspace-consistency.css scopes flat shadow removal strictly to Obsidian Default solid mode', () => {
  const wc = fs.readFileSync(path.join(SRC_DIR, 'workspace-consistency.css'), 'utf8');
  assert.ok(!/^\s*\.occ\s+\*\s*\{[^}]*box-shadow:\s*none\s*!important/m.test(wc), 'Global .occ * shadow killer must not exist');
  assert.match(wc, /\[data-ui-style="forest-club"\]\[data-ui-glass="solid"\]/);
});

test('all UI CSS files use theme radius tokens instead of hardcoded Obsidian pixel rounding', () => {
  function walkCss(dir, out = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walkCss(p, out);
      else if (p.endsWith('.css')) out.push(p);
    }
    return out;
  }

  const violations = [];
  for (const file of walkCss(SRC_DIR)) {
    const rel = path.relative(SRC_DIR, file);
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    let currentSelector = '';
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (trimmed.includes('{')) {
        currentSelector = trimmed.split('{')[0];
      }
      if (
        /border-(?:top-left-|top-right-|bottom-left-|bottom-right-)?radius\s*:/.test(line) &&
        !/var\(/.test(line) &&
        !/radius\s*:\s*(0|0px|50%|10%|inherit|initial|unset)\s*(!important)?\s*;/.test(line)
      ) {
        if (rel === 'ui-styles.css' && /\.style-wf\b|\.style-wf-/.test(currentSelector)) return;
        if (rel === 'mobile-liquid-glass.css' && /\.occ-mobile-tabbar|\.occ-mobile-tab\b|\.liqui-glass|\.mobile-tabbar|\.lg-/.test(currentSelector)) return;
        violations.push(`${rel}:${idx + 1}: ${trimmed}`);
      }
    });
  }
  assert.deepEqual(violations, [], `Found hardcoded pixel border-radius values:\n${violations.join('\n')}`);
});

test('mobile segmented controls, tab strips, and chip bars prevent ragged multi-line wrapping', () => {
  const settingsCss = fs.readFileSync(path.join(SRC_DIR, 'settings-unified.css'), 'utf8');
  const mobileMediaStart = settingsCss.indexOf('@media (max-width: 860px)');
  assert.ok(mobileMediaStart >= 0, 'settings-unified.css must define @media (max-width: 860px)');
  const mobileSettingsBlock = settingsCss.slice(mobileMediaStart);
  assert.match(mobileSettingsBlock, /\.occ\s+\.occ-seg\s*\{[^}]*flex-wrap:\s*nowrap/s);
  assert.doesNotMatch(mobileSettingsBlock, /\.occ\s+\.occ-seg\s*\{[^}]*flex-wrap:\s*wrap\b/s);
  assert.match(mobileSettingsBlock, /\.occ\s+\.occ-board-preset-grid\s*\{[^}]*display:\s*grid/s);
  assert.match(mobileSettingsBlock, /\.occ\s+\.occ-piece-set-grid\s*\{[^}]*display:\s*grid/s);

  const cmdCss = fs.readFileSync(path.join(SRC_DIR, 'pages/command-modules.css'), 'utf8');
  assert.match(cmdCss, /\.occ-segmented\s*\{[^}]*flex-wrap:\s*nowrap/s);
  assert.match(cmdCss, /\.occ-segmented\s+button\s*\{[^}]*white-space:\s*nowrap/s);
  assert.match(cmdCss, /\.occ-chip-row\s*\{[^}]*flex:\s*none/s);
  assert.match(cmdCss, /\.occ-drill-workspace\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s);
  assert.match(cmdCss, /\.occ-drill-tabs,\s*\.occ-chip-row,\s*\.occ-preset-row\s*\{[^}]*flex-wrap:\s*nowrap/s);
  assert.match(cmdCss, /\.occ-eval-big-grid\s*>\s*\.occ-eval-big-btn:last-child:nth-child\(odd\)\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/s);

  const mobileCss = fs.readFileSync(path.join(SRC_DIR, 'mobile.css'), 'utf8');
  assert.match(mobileCss, /\.occ\s+\.opening-mode-tabs\s*\{[^}]*flex-wrap:\s*nowrap/s);
  assert.match(mobileCss, /\.occ\s+\.listudy-side-pills\s*\{[^}]*flex-wrap:\s*nowrap/s);
  assert.match(mobileCss, /\.occ\s+\.dna-subnav,\s*\.occ\s+\.dna-tactics-tabs\s*\{[^}]*flex-wrap:\s*nowrap/s);
});

test('desktop and mobile board sizing tokens stay unified across every workspace', () => {
  const wc = fs.readFileSync(path.join(SRC_DIR, 'workspace-consistency.css'), 'utf8');
  assert.match(wc, /--occ-desktop-board-size:\s*min\(560px,\s*calc\(100dvh\s*-\s*200px\)\)/);
  assert.match(wc, /\.puzzle-source-toggle\s*\{[^}]*flex-wrap:\s*nowrap/s);

  const mobileCss = fs.readFileSync(path.join(SRC_DIR, 'mobile.css'), 'utf8');
  assert.match(mobileCss, /--occ-mobile-board-size:\s*min\(calc\(100vw\s*-\s*16px\),\s*440px\)/);

  const cmdCss = fs.readFileSync(path.join(SRC_DIR, 'pages/command-modules.css'), 'utf8');
  assert.match(cmdCss, /\.occ-preset-row\s*\{[^}]*flex-wrap:\s*nowrap/s);
  assert.match(cmdCss, /\.occ-chip-row\s*\{[^}]*flex-wrap:\s*nowrap/s);
  assert.match(cmdCss, /\.occ-drill-board-frame\s*\{[^}]*var\(--occ-desktop-board-size/s);
  assert.match(cmdCss, /\.occ-drill-board-frame,\s*\.occ-blindfold-shield\s*\{[^}]*var\(--occ-mobile-board-size/s);

  const abCss = fs.readFileSync(path.join(SRC_DIR, 'pages/analysis-board.css'), 'utf8');
  assert.match(abCss, /--ab-board-size:[^;]*var\(--occ-desktop-board-size/);
  assert.match(abCss, /\.ab-board-host\s*\{[^}]*var\(--occ-mobile-board-size/s);

  const spCss = fs.readFileSync(path.join(SRC_DIR, 'pages/sparring.css'), 'utf8');
  assert.match(spCss, /--sp-board-size:[^;]*var\(--occ-desktop-board-size/);
  assert.match(spCss, /--sp-board-size:\s*var\(--occ-mobile-board-size/);

  const lfCss = fs.readFileSync(path.join(SRC_DIR, 'layout-fixes.css'), 'utf8');
  assert.match(lfCss, /\.puzzles-external-card\s*\{[^}]*flex-wrap:\s*nowrap/s);
  assert.match(lfCss, /\.woodpecker-submodes\s*\{[^}]*flex-wrap:\s*nowrap/s);
  assert.match(lfCss, /\.shield-v2-layout,\s*\.occ\s+\.blunder-fix-v2-layout\s*\{[^}]*var\(--occ-desktop-board-size/s);
});

