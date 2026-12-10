import { useEffect, useRef, useState } from 'react';
import {
  Download, Image as ImageIcon, Moon, RotateCcw, Sun, Trash2, Upload
} from 'lucide-react';
import {
  BOARD_APPEARANCE_PRESETS,
  listAllBoardPieceSets,
  saveBoardAppearance
} from '../state/appearance.js';
import { CUSTOM_PIECE_SETS_EVENT } from '../state/custom-piece-sets.js';
import {
  CUSTOM_BG_MODES,
  CUSTOM_FONT_PRESETS,
  CUSTOM_SHADOW_PRESETS,
  CUSTOM_THEME_EVENT,
  DEFAULT_CUSTOM_THEME,
  compressBackgroundImageFile,
  customThemeFromStylePreset,
  normalizeCustomTheme,
  readCustomTheme,
  saveCustomTheme
} from '../state/custom-theme.js';
import { UI_STYLES, applyUiStyle } from '../state/ui-styles.js';

const PRESET_TEMPLATES = UI_STYLES.filter((s) => !s.isCustom);

export function CustomThemeEditor({ onThemeUpdated }) {
  const [theme, setTheme] = useState(readCustomTheme);
  const [pieceSets, setPieceSets] = useState(listAllBoardPieceSets);
  const [bgUrlDraft, setBgUrlDraft] = useState(() => (
    theme.backgroundImage && !theme.backgroundImage.startsWith('data:') ? theme.backgroundImage : ''
  ));
  const [status, setStatus] = useState('');
  const [statusError, setStatusError] = useState(false);
  const [uploadingBg, setUploadingBg] = useState(false);
  const bgFileRef = useRef(null);
  const jsonFileRef = useRef(null);

  useEffect(() => {
    const syncCustom = (event) => {
      const next = normalizeCustomTheme(event?.detail || readCustomTheme());
      setTheme(next);
      if (next.backgroundImage && !next.backgroundImage.startsWith('data:')) {
        setBgUrlDraft(next.backgroundImage);
      } else if (!next.backgroundImage) {
        setBgUrlDraft('');
      }
    };
    const syncPieces = () => setPieceSets(listAllBoardPieceSets());
    window.addEventListener(CUSTOM_THEME_EVENT, syncCustom);
    window.addEventListener(CUSTOM_PIECE_SETS_EVENT, syncPieces);
    return () => {
      window.removeEventListener(CUSTOM_THEME_EVENT, syncCustom);
      window.removeEventListener(CUSTOM_PIECE_SETS_EVENT, syncPieces);
    };
  }, []);

  const syncBoardFromTheme = (nextTheme) => {
    if (nextTheme.boardPreset === 'custom') {
      saveBoardAppearance({
        preset: 'custom',
        lightSquare: nextTheme.boardLightSquare,
        darkSquare: nextTheme.boardDarkSquare,
        pieceShadow: 0.6,
        pieceSet: nextTheme.pieceSet
      });
      return;
    }
    const presetConfig = BOARD_APPEARANCE_PRESETS[nextTheme.boardPreset] || BOARD_APPEARANCE_PRESETS.ocean;
    saveBoardAppearance({
      preset: nextTheme.boardPreset,
      ...presetConfig,
      pieceSet: nextTheme.pieceSet
    });
  };

  const commit = (patch, { syncBoard = false, replace = false } = {}) => {
    const next = saveCustomTheme(patch, { replace });
    setTheme(next);
    if (document.documentElement.dataset.uiStyle !== 'custom') {
      applyUiStyle('custom', { persist: true, syncShell: false, syncGlass: false, syncBoard: false });
    }
    if (syncBoard) syncBoardFromTheme(next);
    onThemeUpdated?.(next);
    return next;
  };

  const handleLoadTemplate = (presetId) => {
    if (!presetId) return;
    const source = PRESET_TEMPLATES.find((s) => s.id === presetId);
    if (!source) return;
    const cloned = customThemeFromStylePreset(source);
    commit(cloned, { syncBoard: true, replace: true });
    setBgUrlDraft('');
    setStatusError(false);
    setStatus(`Loaded ${source.name} as a starting template.`);
  };

  const handleReset = () => {
    commit(DEFAULT_CUSTOM_THEME, { syncBoard: true, replace: true });
    setBgUrlDraft('');
    setStatusError(false);
    setStatus('Reset custom theme to defaults.');
  };

  const handleBackgroundFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatusError(true);
      setStatus('Select a PNG, JPEG, WebP, or SVG image file.');
      return;
    }
    setUploadingBg(true);
    setStatusError(false);
    setStatus('');
    try {
      const dataUrl = await compressBackgroundImageFile(file);
      commit({ backgroundMode: 'image', backgroundImage: dataUrl });
      setBgUrlDraft('');
      setStatus(`Applied "${file.name}" as custom background.`);
    } catch (error) {
      setStatusError(true);
      setStatus(error?.message || 'Could not load that image.');
    } finally {
      setUploadingBg(false);
    }
  };

  const handleApplyBgUrl = () => {
    const trimmed = bgUrlDraft.trim();
    if (!trimmed) {
      commit({ backgroundImage: '' });
      return;
    }
    if (!/^(https?:\/\/|\/assets\/)/i.test(trimmed)) {
      setStatusError(true);
      setStatus('Enter a valid https:// image URL or upload an image file.');
      return;
    }
    setStatusError(false);
    commit({ backgroundMode: 'image', backgroundImage: trimmed });
    setStatus('Applied custom background image URL.');
  };

  const handleExportJson = () => {
    try {
      const blob = new Blob([JSON.stringify(theme, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(theme.name || 'custom-theme').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatusError(false);
      setStatus('Exported custom theme JSON.');
    } catch (_error) {
      setStatusError(true);
      setStatus('Could not export theme JSON.');
    }
  };

  const handleImportJson = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const next = commit(parsed, { syncBoard: true, replace: true });
      setBgUrlDraft(next.backgroundImage && !next.backgroundImage.startsWith('data:') ? next.backgroundImage : '');
      setStatusError(false);
      setStatus(`Imported "${next.name}".`);
    } catch (_error) {
      setStatusError(true);
      setStatus('Could not read that theme JSON file.');
    }
  };

  const activeBoardColors = theme.boardPreset === 'custom'
    ? { lightSquare: theme.boardLightSquare, darkSquare: theme.boardDarkSquare }
    : (BOARD_APPEARANCE_PRESETS[theme.boardPreset] || BOARD_APPEARANCE_PRESETS.ocean);

  return (
    <section
      className="custom-theme-studio"
      aria-label="Custom theme builder"
      data-testid="custom-theme-editor"
    >
      <div className="custom-theme-head">
        <div className="custom-theme-head-copy">
          <span className="dash-eyebrow">Custom Theme Studio</span>
          <h3>Customize every surface, background, and board detail</h3>
        </div>
        <div className="custom-theme-head-actions">
          <select
            className="occ-set-select"
            aria-label="Start from a preset theme"
            defaultValue=""
            onChange={(event) => {
              handleLoadTemplate(event.target.value);
              event.target.value = '';
            }}
          >
            <option value="">Start from preset…</option>
            {PRESET_TEMPLATES.map((preset) => (
              <option key={preset.id} value={preset.id}>{preset.name}</option>
            ))}
          </select>
          <button type="button" className="secondary compact" onClick={handleExportJson}>
            <Download size={14} aria-hidden="true" /> Export
          </button>
          <button type="button" className="secondary compact" onClick={() => jsonFileRef.current?.click()}>
            <Upload size={14} aria-hidden="true" /> Import
          </button>
          <input
            ref={jsonFileRef}
            type="file"
            accept="application/json,.json"
            className="occ-visually-hidden-file"
            aria-label="Import custom theme JSON"
            onChange={handleImportJson}
          />
          <button type="button" className="secondary compact" onClick={handleReset}>
            <RotateCcw size={14} aria-hidden="true" /> Reset
          </button>
        </div>
      </div>

      <div className="custom-theme-grid">
        {/* 1. Identity & Palette */}
        <div className="custom-theme-section">
          <span className="custom-theme-section-title">Palette &amp; tone</span>
          <div className="custom-theme-inline-row">
            <input
              type="text"
              className="occ-set-input"
              aria-label="Custom theme name"
              placeholder="Theme name"
              maxLength={36}
              value={theme.name}
              onChange={(event) => commit({ name: event.target.value })}
            />
            <div className="occ-seg" role="group" aria-label="Theme tone">
              <button
                type="button"
                data-testid="custom-tone-dark"
                className={theme.tone === 'dark' ? 'is-active' : ''}
                aria-pressed={theme.tone === 'dark'}
                onClick={() => commit({
                  tone: 'dark',
                  bg: theme.tone === 'light' ? '#0E1118' : theme.bg,
                  surface: theme.tone === 'light' ? '#161B26' : theme.surface,
                  surfaceRaised: theme.tone === 'light' ? '#1F2636' : theme.surfaceRaised,
                  text: theme.tone === 'light' ? '#F1F5F9' : theme.text,
                  muted: theme.tone === 'light' ? '#94A3B8' : theme.muted,
                  border: theme.tone === 'light' ? '#2B354A' : theme.border
                })}
              >
                <Moon size={12} aria-hidden="true" /> Dark
              </button>
              <button
                type="button"
                data-testid="custom-tone-light"
                className={theme.tone === 'light' ? 'is-active' : ''}
                aria-pressed={theme.tone === 'light'}
                onClick={() => commit({
                  tone: 'light',
                  bg: theme.tone === 'dark' ? '#F5F7FB' : theme.bg,
                  surface: theme.tone === 'dark' ? '#FFFFFF' : theme.surface,
                  surfaceRaised: theme.tone === 'dark' ? '#EDF2F7' : theme.surfaceRaised,
                  text: theme.tone === 'dark' ? '#111827' : theme.text,
                  muted: theme.tone === 'dark' ? '#4B5563' : theme.muted,
                  border: theme.tone === 'dark' ? '#CBD5E1' : theme.border
                })}
              >
                <Sun size={12} aria-hidden="true" /> Light
              </button>
            </div>
          </div>

          <div className="custom-color-grid">
            {[
              ['bg', 'Canvas'],
              ['surface', 'Cards'],
              ['surfaceRaised', 'Controls'],
              ['accent', 'Accent'],
              ['secondary', 'Secondary'],
              ['text', 'Text'],
              ['muted', 'Muted'],
              ['border', 'Border']
            ].map(([field, label]) => (
              <label className="custom-color-swatch" key={field}>
                <input
                  type="color"
                  aria-label={`${label} color`}
                  data-testid={`custom-color-${field}`}
                  value={theme[field]}
                  onChange={(event) => commit({ [field]: event.target.value })}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>

        {/* 2. Custom Background */}
        <div className="custom-theme-section">
          <span className="custom-theme-section-title">Custom background</span>
          <div className="occ-seg" role="group" aria-label="Background type">
            {CUSTOM_BG_MODES.map((mode) => (
              <button
                key={mode.id}
                type="button"
                data-testid={`custom-bg-mode-${mode.id}`}
                className={theme.backgroundMode === mode.id ? 'is-active' : ''}
                aria-pressed={theme.backgroundMode === mode.id}
                onClick={() => commit({ backgroundMode: mode.id })}
              >
                {mode.label}
              </button>
            ))}
          </div>

          {theme.backgroundMode === 'solid' && (
            <p className="custom-theme-hint">Uses your Canvas color as a clean flat backdrop.</p>
          )}

          {theme.backgroundMode === 'gradient' && (
            <div className="custom-theme-bg-controls">
              <label className="custom-color-swatch">
                <input
                  type="color"
                  aria-label="Gradient end color"
                  data-testid="custom-bg-gradient-end"
                  value={theme.backgroundGradientEnd}
                  onChange={(event) => commit({ backgroundGradientEnd: event.target.value })}
                />
                <span>End color</span>
              </label>
              <label className="custom-slider-field">
                <span>Angle <strong>{theme.backgroundGradientAngle}°</strong></span>
                <input
                  type="range"
                  min="0"
                  max="360"
                  step="5"
                  aria-label="Gradient angle"
                  value={theme.backgroundGradientAngle}
                  onChange={(event) => commit({ backgroundGradientAngle: Number(event.target.value) })}
                />
              </label>
            </div>
          )}

          {theme.backgroundMode === 'image' && (
            <div className="custom-theme-bg-controls is-image">
              <div className="custom-theme-inline-row">
                <input
                  ref={bgFileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                  className="occ-visually-hidden-file"
                  data-testid="custom-bg-file-input"
                  aria-label="Upload custom background image"
                  onChange={handleBackgroundFile}
                />
                <button
                  type="button"
                  className="primary compact"
                  disabled={uploadingBg}
                  onClick={() => bgFileRef.current?.click()}
                >
                  <ImageIcon size={14} aria-hidden="true" />
                  {uploadingBg ? 'Loading…' : 'Upload wallpaper'}
                </button>
                {theme.backgroundImage && (
                  <button
                    type="button"
                    className="secondary compact"
                    onClick={() => {
                      setBgUrlDraft('');
                      commit({ backgroundImage: '' });
                    }}
                  >
                    <Trash2 size={14} aria-hidden="true" /> Clear
                  </button>
                )}
              </div>

              <div className="custom-theme-inline-row">
                <input
                  type="url"
                  className="occ-set-input"
                  aria-label="Background image URL"
                  data-testid="custom-bg-url-input"
                  placeholder="Or paste https:// image URL…"
                  value={bgUrlDraft}
                  onChange={(event) => setBgUrlDraft(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter') handleApplyBgUrl(); }}
                />
                <button type="button" className="secondary compact" onClick={handleApplyBgUrl}>
                  Use URL
                </button>
              </div>

              <div className="custom-slider-pair">
                <label className="custom-slider-field">
                  <span>Tint scrim <strong>{theme.backgroundOverlay}%</strong></span>
                  <input
                    type="range"
                    min="0"
                    max="85"
                    step="1"
                    aria-label="Background tint overlay"
                    value={theme.backgroundOverlay}
                    onChange={(event) => commit({ backgroundOverlay: Number(event.target.value) })}
                  />
                </label>
                <label className="custom-slider-field">
                  <span>Blur <strong>{theme.backgroundBlur}px</strong></span>
                  <input
                    type="range"
                    min="0"
                    max="20"
                    step="1"
                    aria-label="Background blur"
                    value={theme.backgroundBlur}
                    onChange={(event) => commit({ backgroundBlur: Number(event.target.value) })}
                  />
                </label>
              </div>
            </div>
          )}
        </div>

        {/* 3. Typography, Geometry & Depth */}
        <div className="custom-theme-section">
          <span className="custom-theme-section-title">Typography, corners &amp; depth</span>
          <label className="custom-select-field">
            <span>Font pairing</span>
            <select
              className="occ-set-select"
              aria-label="Custom font pairing"
              data-testid="custom-font-select"
              value={theme.fontPreset}
              onChange={(event) => commit({ fontPreset: event.target.value })}
            >
              {CUSTOM_FONT_PRESETS.map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </select>
          </label>

          <label className="custom-slider-field">
            <span>Corner radius <strong>{theme.radius}px</strong></span>
            <input
              type="range"
              min="0"
              max="24"
              step="1"
              aria-label="Corner radius"
              data-testid="custom-radius-slider"
              value={theme.radius}
              onChange={(event) => commit({ radius: Number(event.target.value) })}
            />
          </label>

          <div className="custom-theme-inline-row">
            <div className="occ-seg" role="group" aria-label="Border thickness">
              <button
                type="button"
                className={theme.borderWidth === 1 ? 'is-active' : ''}
                aria-pressed={theme.borderWidth === 1}
                onClick={() => commit({ borderWidth: 1 })}
              >
                1px border
              </button>
              <button
                type="button"
                className={theme.borderWidth === 2 ? 'is-active' : ''}
                aria-pressed={theme.borderWidth === 2}
                onClick={() => commit({ borderWidth: 2 })}
              >
                2px border
              </button>
            </div>

            <div className="occ-seg" role="group" aria-label="Card shadow style">
              {CUSTOM_SHADOW_PRESETS.map((sh) => (
                <button
                  key={sh.id}
                  type="button"
                  className={theme.shadowStyle === sh.id ? 'is-active' : ''}
                  aria-pressed={theme.shadowStyle === sh.id}
                  onClick={() => commit({ shadowStyle: sh.id })}
                >
                  {sh.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 4. Theme Board & Pieces */}
        <div className="custom-theme-section">
          <span className="custom-theme-section-title">Paired board &amp; pieces</span>
          <div className="custom-board-pair">
            <div
              className="custom-board-mini"
              aria-hidden="true"
              style={{
                '--swatch-light': activeBoardColors.lightSquare,
                '--swatch-dark': activeBoardColors.darkSquare
              }}
            />
            <div className="custom-board-selects">
              <label className="custom-select-field">
                <span>Board palette</span>
                <select
                  className="occ-set-select"
                  aria-label="Custom theme board preset"
                  data-testid="custom-board-preset-select"
                  value={theme.boardPreset}
                  onChange={(event) => {
                    const key = event.target.value;
                    if (key === 'custom') {
                      commit({ boardPreset: 'custom' }, { syncBoard: true });
                    } else {
                      const p = BOARD_APPEARANCE_PRESETS[key];
                      commit({
                        boardPreset: key,
                        boardLightSquare: p.lightSquare,
                        boardDarkSquare: p.darkSquare
                      }, { syncBoard: true });
                    }
                  }}
                >
                  {Object.entries(BOARD_APPEARANCE_PRESETS).map(([key, p]) => (
                    <option key={key} value={key}>{p.label}</option>
                  ))}
                  <option value="custom">Custom squares</option>
                </select>
              </label>

              <label className="custom-select-field">
                <span>Piece set</span>
                <select
                  className="occ-set-select"
                  aria-label="Custom theme piece set"
                  data-testid="custom-piece-set-select"
                  value={theme.pieceSet}
                  onChange={(event) => commit({ pieceSet: event.target.value }, { syncBoard: true })}
                >
                  {pieceSets.map((set) => (
                    <option key={set.key} value={set.key}>{set.label}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <div className="custom-theme-inline-row">
            <label className="custom-color-swatch">
              <input
                type="color"
                aria-label="Custom light square"
                value={activeBoardColors.lightSquare}
                onChange={(event) => commit({
                  boardPreset: 'custom',
                  boardLightSquare: event.target.value
                }, { syncBoard: true })}
              />
              <span>Light square</span>
            </label>
            <label className="custom-color-swatch">
              <input
                type="color"
                aria-label="Custom dark square"
                value={activeBoardColors.darkSquare}
                onChange={(event) => commit({
                  boardPreset: 'custom',
                  boardDarkSquare: event.target.value
                }, { syncBoard: true })}
              />
              <span>Dark square</span>
            </label>
          </div>
        </div>
      </div>

      {status && (
        <p
          className={`occ-set-status-banner${statusError ? ' is-error' : ''}`}
          role={statusError ? 'alert' : 'status'}
          data-testid="custom-theme-status"
        >
          {status}
        </p>
      )}
    </section>
  );
}
