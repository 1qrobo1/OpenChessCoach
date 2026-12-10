import { useEffect, useRef, useState } from 'react';
import { Download, RotateCcw, Upload } from 'lucide-react';
import {
  GRID_SIZES, WIDTH_PRESETS, exportLayout, importLayout, itemKey, pageById
} from '../state/navigation.js';
import {
  NAV_SHELLS, UI_STYLE_EVENT, applyNavShell, readNavShell
} from '../state/ui-styles.js';

export function itemLabel(layout, key) {
  if (key.startsWith('pin:')) return pageById(key.slice(4))?.label || 'Item';
  if (key.startsWith('folder:')) return layout.folders.find((folder) => folder.id === key.split(':')[1])?.name || 'Folder';
  if (key === 'search') return 'Search';
  if (key === 'settings') return 'Settings';
  if (key === 'rating') return 'Rating';
  return 'Item';
}

export function BarItemPopover({ layout, item, onChangeWidth, onToggleIconOnly }) {
  const preset = Object.entries(WIDTH_PRESETS).find(([, width]) => width === item.width)?.[0];
  return <div className="occ-item-popover" role="group" aria-label={`${itemLabel(layout, item.key)} options`}>
    <span className="occ-popover-title">{itemLabel(layout, item.key)} · width {item.width ?? 'auto'}</span>
    <div className="occ-preset-row" role="group" aria-label="Width presets">
      {Object.entries(WIDTH_PRESETS).map(([name, width]) => <button
        key={name}
        type="button"
        className={`occ-preset${preset === name ? ' is-active' : ''}`}
        aria-pressed={preset === name}
        onClick={() => onChangeWidth(item.key, width)}
      >{name}</button>)}
    </div>
    <label className="occ-switch-row">
      <span>Icon only</span>
      <input type="checkbox" role="switch" checked={item.iconOnly} onChange={(event) => onToggleIconOnly(item.key, event.target.checked)} />
      <i aria-hidden="true" />
    </label>
    <p className="occ-popover-hint">Arrow keys move · Shift+arrows resize · Delete removes</p>
  </div>;
}

export function BarEditStrip({
  layout, announcement, onDone, onReset, onGridLock, onGridSize, onReplaceLayout, onRestore
}) {
  const fileRef = useRef(null);
  const [importError, setImportError] = useState('');
  const [activeShell, setActiveShell] = useState(readNavShell);

  useEffect(() => {
    const sync = (event) => setActiveShell(event?.detail?.shell || readNavShell());
    window.addEventListener(UI_STYLE_EVENT, sync);
    return () => window.removeEventListener(UI_STYLE_EVENT, sync);
  }, []);

  const download = () => {
    const blob = new Blob([exportLayout(layout)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'openchesscoach-top-bar.json';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  const readFile = async (file) => {
    setImportError('');
    if (!file) return;
    if (file.size > 200_000) { setImportError('That file is too large for a bar layout.'); return; }
    let text = '';
    try { text = await file.text(); } catch (_error) { setImportError('That file could not be read.'); return; }
    const result = importLayout(text);
    if (!result.ok) { setImportError(result.error); return; }
    onReplaceLayout(result.layout);
  };

  return <div className="occ-edit-strip">
    <div className="occ-edit-strip-line">
      <span className="occ-edit-title">Customising navigation</span>

      <div className="occ-size-row" role="group" aria-label="Layout shell">
        <span className="occ-edit-label">Layout</span>
        {NAV_SHELLS.map((shell) => <button
          key={shell.id}
          type="button"
          className={`occ-size occ-shell-pill${activeShell === shell.id ? ' is-active' : ''}`}
          aria-pressed={activeShell === shell.id}
          onClick={() => { applyNavShell(shell.id); setActiveShell(shell.id); }}
        >{shell.shortName}</button>)}
      </div>

      <label className="occ-switch-row occ-switch-inline">
        <span>Grid lock</span>
        <input type="checkbox" role="switch" checked={layout.grid.lock} onChange={(event) => onGridLock(event.target.checked)} />
        <i aria-hidden="true" />
      </label>

      <div className="occ-size-row" role="group" aria-label="Grid size">
        <span className="occ-edit-label">Grid</span>
        {GRID_SIZES.map((size) => <button
          key={size}
          type="button"
          className={`occ-size${layout.grid.size === size ? ' is-active' : ''}`}
          aria-pressed={layout.grid.size === size}
          aria-label={`${size} pixel grid`}
          onClick={() => onGridSize(size)}
        >{size}</button>)}
      </div>

      <div className="occ-edit-actions">
        <button type="button" className="occ-button" onClick={onReset}><RotateCcw size={14} aria-hidden="true" />Reset</button>
        <button type="button" className="occ-button" onClick={download}><Download size={14} aria-hidden="true" />Export</button>
        <button type="button" className="occ-button" onClick={() => fileRef.current?.click()}><Upload size={14} aria-hidden="true" />Import</button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="occ-file-input"
          onChange={(event) => { readFile(event.target.files?.[0]); event.target.value = ''; }}
        />
        <button type="button" className="occ-button occ-button-primary" onClick={onDone}>Done</button>
      </div>
    </div>

    <span className="occ-live" role="status" aria-live="polite">{announcement}</span>
    {importError && <p className="occ-import-error" role="alert">{importError}</p>}

    <div className="occ-tray">
      <span className="occ-tray-label">Removed · tap to add back</span>
      {layout.removed.length === 0
        ? <span className="occ-tray-empty">Nothing removed</span>
        : layout.removed.map((item) => <button
          key={item.key}
          type="button"
          className="occ-chip"
          onClick={() => onRestore(item.key)}
          aria-label={`Add ${itemLabel(layout, item.key)} back to the bar`}
        >+ {itemLabel(layout, item.key)}</button>)}
    </div>
  </div>;
}

export function itemKeys(layout) {
  return layout.items.map((item) => item.key);
}

export function keyForPage(pageId) {
  return itemKey('pin', pageId);
}
