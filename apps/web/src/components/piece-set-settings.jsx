import { useEffect, useRef, useState } from 'react';
import { Download, Trash2, Upload } from 'lucide-react';
import cmStandardTemplateRaw from 'cm-chessboard/assets/pieces/standard.svg?raw';
import {
  BOARD_APPEARANCE_EVENT,
  BOARD_APPEARANCE_KEY,
  BOARD_APPEARANCE_PRESETS,
  DEFAULT_BOARD_PIECE_SET,
  listAllBoardPieceSets,
  normalizeBoardAppearance,
  readBoardAppearance,
  saveBoardAppearance
} from '../state/appearance.js';
import {
  CUSTOM_PIECE_SETS_EVENT,
  CUSTOM_PIECE_SETS_KEY,
  buildSpriteFromPieceFiles,
  deleteCustomPieceSet,
  saveCustomPieceSet,
  validateSpriteSvg
} from '../state/custom-piece-sets.js';
import { Board } from './Board.jsx';
import { SettingsGroup, SettingsRow } from './settings-controls.jsx';

// Italian Game position showcasing all 12 piece types across both sides.
const PREVIEW_FEN = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 3';

function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.readAsText(file);
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function inferSetNameFromFiles(files) {
  if (!files.length) return 'Custom Pieces';
  if (files.length === 1) {
    const base = files[0].name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    return base ? base.slice(0, 32) : 'Custom Sprite';
  }
  return 'Custom Pieces';
}

export function PieceSetSettings() {
  const [appearance, setAppearance] = useState(readBoardAppearance);
  const [pieceSets, setPieceSets] = useState(listAllBoardPieceSets);
  const [customName, setCustomName] = useState('');
  const [importing, setImporting] = useState(false);
  const [importStatus, setImportStatus] = useState('');
  const [importError, setImportError] = useState(false);
  const fileInputRef = useRef(null);

  useEffect(() => {
    const syncAppearance = (event) => setAppearance(normalizeBoardAppearance(event?.detail || readBoardAppearance()));
    const syncCustomSets = () => {
      setPieceSets(listAllBoardPieceSets());
      setAppearance(readBoardAppearance());
    };
    const syncStorage = (event) => {
      if (event.key === BOARD_APPEARANCE_KEY) syncAppearance();
      if (event.key === CUSTOM_PIECE_SETS_KEY) syncCustomSets();
    };
    window.addEventListener(BOARD_APPEARANCE_EVENT, syncAppearance);
    window.addEventListener(CUSTOM_PIECE_SETS_EVENT, syncCustomSets);
    window.addEventListener('storage', syncStorage);
    return () => {
      window.removeEventListener(BOARD_APPEARANCE_EVENT, syncAppearance);
      window.removeEventListener(CUSTOM_PIECE_SETS_EVENT, syncCustomSets);
      window.removeEventListener('storage', syncStorage);
    };
  }, []);

  const updateAppearance = (patch) => {
    setAppearance(saveBoardAppearance({ ...appearance, ...patch }));
  };

  const selectPreset = (preset) => {
    const presetConfig = BOARD_APPEARANCE_PRESETS[preset];
    if (!presetConfig) return;
    setAppearance(saveBoardAppearance({ ...appearance, preset, ...presetConfig }));
  };

  const selectPieceSet = (pieceSetKey) => {
    setAppearance(saveBoardAppearance({ ...appearance, pieceSet: pieceSetKey }));
  };

  const handleDeleteCustomSet = (setToDelete) => {
    deleteCustomPieceSet(setToDelete.key);
    setPieceSets(listAllBoardPieceSets());
    if (appearance.pieceSet === setToDelete.key) {
      setAppearance(saveBoardAppearance({ ...appearance, pieceSet: DEFAULT_BOARD_PIECE_SET }));
    }
    setImportError(false);
    setImportStatus(`Removed "${setToDelete.label}".`);
  };

  const handleDownloadTemplate = () => {
    try {
      const blob = new Blob([cmStandardTemplateRaw], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'cm-chessboard-pieces-template.svg';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (_error) {
      setImportError(true);
      setImportStatus('Could not download template SVG.');
    }
  };

  const handleFilesSelected = async (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length) return;

    setImporting(true);
    setImportError(false);
    setImportStatus('');

    try {
      let spriteSvg = '';
      let source = 'sprite';

      if (files.length === 1) {
        const [file] = files;
        const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
        if (!isSvg) {
          setImportError(true);
          setImportStatus('Upload either 1 SVG sprite (with piece IDs wk–bp) or 12 individual piece files.');
          return;
        }
        const text = await readFileAsText(file);
        const checked = validateSpriteSvg(text);
        if (!checked.ok) {
          setImportError(true);
          setImportStatus(checked.error);
          return;
        }
        spriteSvg = checked.spriteSvg;
        source = 'sprite';
      } else {
        const entries = await Promise.all(files.map(async (file) => {
          const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
          if (isSvg) {
            return { name: file.name, svgText: await readFileAsText(file) };
          }
          return { name: file.name, dataUrl: await readFileAsDataUrl(file) };
        }));
        const compiled = buildSpriteFromPieceFiles(entries);
        if (!compiled.ok) {
          setImportError(true);
          setImportStatus(compiled.error);
          return;
        }
        spriteSvg = compiled.spriteSvg;
        source = 'files';
      }

      const label = customName.trim() || inferSetNameFromFiles(files);
      const saved = saveCustomPieceSet({ name: label, spriteSvg, source });
      if (!saved.ok) {
        setImportError(true);
        setImportStatus(saved.error);
        return;
      }

      setPieceSets(listAllBoardPieceSets());
      setAppearance(saveBoardAppearance({ ...appearance, pieceSet: saved.set.id }));
      setCustomName('');
      setImportError(false);
      setImportStatus(`Imported "${saved.set.label}" and applied it to all boards.`);
    } catch (error) {
      setImportError(true);
      setImportStatus(error?.message || 'Could not import piece set.');
    } finally {
      setImporting(false);
    }
  };

  const activeSet = pieceSets.find((set) => set.key === appearance.pieceSet) || pieceSets[0];
  const cmDefaultSets = pieceSets.filter((set) => set.isCmDefault);
  const classicSets = pieceSets.filter((set) => !set.isCmDefault && !set.isCustom);
  const customSets = pieceSets.filter((set) => set.isCustom);

  return (
    <SettingsGroup title="Board & pieces">
      <div className="occ-board-prefs-preview-row">
        <div className="occ-board-prefs-stage" aria-label="Live board and piece preview">
          <Board
            fen={PREVIEW_FEN}
            interactive={false}
            showFooter={false}
            showAppearance={false}
            showCoordinates={false}
            keyboardTabIndex={-1}
          />
        </div>
        <div className="occ-board-prefs-controls">
          <div className="occ-board-prefs-block">
            <span className="occ-board-prefs-label">Board colors</span>
            <div className="occ-board-preset-grid" role="group" aria-label="Board color presets">
              {Object.entries(BOARD_APPEARANCE_PRESETS).map(([presetKey, preset]) => (
                <button
                  key={presetKey}
                  type="button"
                  className={`occ-board-preset-btn${appearance.preset === presetKey ? ' is-active' : ''}`}
                  aria-pressed={appearance.preset === presetKey}
                  onClick={() => selectPreset(presetKey)}
                >
                  <span
                    className="board-preset-swatch"
                    style={{ '--swatch-light': preset.lightSquare, '--swatch-dark': preset.darkSquare }}
                    aria-hidden="true"
                  />
                  <span>{preset.label}</span>
                </button>
              ))}
              <button
                type="button"
                className={`occ-board-preset-btn${appearance.preset === 'custom' ? ' is-active' : ''}`}
                aria-pressed={appearance.preset === 'custom'}
                onClick={() => updateAppearance({ preset: 'custom' })}
              >
                <span>Custom</span>
              </button>
            </div>
            {appearance.preset === 'custom' && (
              <div className="occ-board-custom-colors">
                <label className="occ-color-field">
                  <span>Light</span>
                  <input
                    type="color"
                    aria-label="Light square color"
                    value={appearance.lightSquare}
                    onChange={(event) => updateAppearance({ preset: 'custom', lightSquare: event.target.value })}
                  />
                </label>
                <label className="occ-color-field">
                  <span>Dark</span>
                  <input
                    type="color"
                    aria-label="Dark square color"
                    value={appearance.darkSquare}
                    onChange={(event) => updateAppearance({ preset: 'custom', darkSquare: event.target.value })}
                  />
                </label>
                <label className="occ-shadow-field">
                  <span>Shadow {Number(appearance.pieceShadow).toFixed(1)}</span>
                  <input
                    type="range"
                    min="0"
                    max="4"
                    step="0.1"
                    aria-label="Piece shadow"
                    value={appearance.pieceShadow}
                    onChange={(event) => updateAppearance({ preset: 'custom', pieceShadow: Number(event.target.value) })}
                  />
                </label>
              </div>
            )}
          </div>

          <div className="occ-board-prefs-block">
            <div className="occ-board-prefs-label-row">
              <span className="occ-board-prefs-label">cm-chessboard defaults</span>
              {activeSet && (
                <span className="occ-board-prefs-active-meta">
                  Active: {activeSet.label}
                </span>
              )}
            </div>
            <div className="occ-piece-set-grid" role="group" aria-label="cm-chessboard default piece sets">
              {cmDefaultSets.map((set) => (
                <button
                  key={set.key}
                  type="button"
                  className={`occ-piece-set-btn${appearance.pieceSet === set.key ? ' is-active' : ''}`}
                  aria-pressed={appearance.pieceSet === set.key}
                  data-piece-set={set.key}
                  title={`${set.label} by ${set.author} (${set.license})`}
                  onClick={() => selectPieceSet(set.key)}
                >
                  {set.label}
                </button>
              ))}
            </div>
          </div>

          <div className="occ-board-prefs-block">
            <span className="occ-board-prefs-label">Built-in piece sets</span>
            <div className="occ-piece-set-grid" role="group" aria-label="Built-in piece sets">
              {classicSets.map((set) => (
                <button
                  key={set.key}
                  type="button"
                  className={`occ-piece-set-btn${appearance.pieceSet === set.key ? ' is-active' : ''}`}
                  aria-pressed={appearance.pieceSet === set.key}
                  data-piece-set={set.key}
                  title={`${set.label} by ${set.author} (${set.license})`}
                  onClick={() => selectPieceSet(set.key)}
                >
                  {set.label}
                </button>
              ))}
            </div>
          </div>

          {customSets.length > 0 && (
            <div className="occ-board-prefs-block">
              <span className="occ-board-prefs-label">Imported custom sets</span>
              <div className="occ-custom-piece-list" role="group" aria-label="Imported custom piece sets">
                {customSets.map((set) => (
                  <div
                    key={set.key}
                    className={`occ-custom-piece-item${appearance.pieceSet === set.key ? ' is-active' : ''}`}
                  >
                    <button
                      type="button"
                      className="occ-custom-piece-select"
                      aria-pressed={appearance.pieceSet === set.key}
                      data-piece-set={set.key}
                      onClick={() => selectPieceSet(set.key)}
                    >
                      <span>{set.label}</span>
                      <span className="occ-custom-piece-kind">
                        {set.source === 'files' ? '12 files' : 'SVG sprite'}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="occ-icon-btn"
                      aria-label={`Remove ${set.label}`}
                      title={`Remove ${set.label}`}
                      onClick={() => handleDeleteCustomSet(set)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <SettingsRow
        stacked
        title="Import custom piece set"
        hint="Upload 1 cm-chessboard SVG sprite (IDs wk–bp) or select all 12 piece files (wK.svg, wp.png, …)."
        control={
          <div className="occ-piece-import-bar">
            <input
              type="text"
              className="occ-set-input occ-piece-import-name"
              aria-label="Custom piece set name"
              placeholder="Set name (optional)"
              maxLength={40}
              value={customName}
              onChange={(event) => setCustomName(event.target.value)}
            />
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".svg,.png,.webp,.jpg,.jpeg,image/svg+xml,image/png,image/webp,image/jpeg"
              className="occ-visually-hidden-file"
              data-testid="custom-piece-import-input"
              aria-label="Upload custom piece set files"
              onChange={handleFilesSelected}
            />
            <button
              type="button"
              className="primary compact"
              disabled={importing}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} aria-hidden="true" />
              {importing ? 'Importing…' : 'Upload pieces'}
            </button>
            <button
              type="button"
              className="secondary compact"
              onClick={handleDownloadTemplate}
              title="Download a starter cm-chessboard SVG sprite template"
            >
              <Download size={14} aria-hidden="true" />
              SVG template
            </button>
          </div>
        }
      />

      {importStatus && (
        <div className="occ-piece-import-feedback">
          <p
            className={`occ-set-status-banner${importError ? ' is-error' : ''}`}
            role={importError ? 'alert' : 'status'}
            data-testid="custom-piece-import-status"
          >
            {importStatus}
          </p>
        </div>
      )}
    </SettingsGroup>
  );
}
