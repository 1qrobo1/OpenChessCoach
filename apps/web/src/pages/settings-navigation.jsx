import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, GripVertical, Plus, Settings, X } from 'lucide-react';
import {
  GRID_SIZES, MAX_PINS, NAV_PAGES, isValidShortcut,
  isReservedShortcut, pageById, shortcutFromEvent, shortcutLabel
} from '../state/navigation.js';
import { PageIcon } from '../components/topbar.jsx';
import { SettingsSubnav } from '../components/settings-subnav.jsx';
import { SettingsGroup, SettingsRow, SettingsToggle } from '../components/settings-controls.jsx';
import { UI_STYLES, UI_STYLE_EVENT, readUiStyle, styleById } from '../state/ui-styles.js';

export function SettingsNavigationPage({
  layout, onNavigate, onOpenSettingsSection, onTogglePin, onAddFolder, onRenameFolder, onSetFolderPages, onDeleteFolder,
  onShortcut, onSlashToggle, onGridLock, onGridSize, onCustomiseBar, onReorderPins, embedded = false
}) {
  const [addingShortcut, setAddingShortcut] = useState(false);
  const [editingFolder, setEditingFolder] = useState(null);
  const [folderDraft, setFolderDraft] = useState('');
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState('');
  const [dragPin, setDragPin] = useState(null);
  const captureRef = useRef(null);

  const pinnedPages = layout.items
    .filter((item) => item.key.startsWith('pin:'))
    .map((item) => pageById(item.key.slice(4)))
    .filter(Boolean);
  const unpinned = NAV_PAGES.filter((page) => !layout.pinned.includes(page.id));

  useEffect(() => {
    if (!capturing) return undefined;
    const onKeyDown = (event) => {
      event.preventDefault();
      if (event.key === 'Escape') { setCapturing(false); setCaptureError(''); return; }
      if (['Shift', 'Control', 'Meta', 'Alt'].includes(event.key)) return;
      const shortcut = shortcutFromEvent(event);
      if (!shortcut) { setCaptureError('Use a letter or number with ⌘/Ctrl.'); return; }
      if (!shortcut.mod) { setCaptureError('Include ⌘ or Ctrl.'); return; }
      if (isReservedShortcut(shortcut)) { setCaptureError('Reserved by browser. Try another key.'); return; }
      if (!isValidShortcut(shortcut)) { setCaptureError('Shortcut unavailable.'); return; }
      onShortcut(shortcut);
      setCapturing(false);
      setCaptureError('');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [capturing, onShortcut]);

  const [activeStyle, setActiveStyle] = useState(readUiStyle);

  useEffect(() => {
    const sync = (event) => setActiveStyle(event?.detail?.id || readUiStyle());
    window.addEventListener(UI_STYLE_EVENT, sync);
    return () => window.removeEventListener(UI_STYLE_EVENT, sync);
  }, []);

  const openFolderEditor = (folder) => {
    setEditingFolder(folder.id);
    setFolderDraft(folder.name);
  };

  const toggleFolderPage = (folder, pageId) => {
    const exists = folder.pages.includes(pageId);
    onSetFolderPages(folder.id, exists ? folder.pages.filter((id) => id !== pageId) : [...folder.pages, pageId]);
  };

  const content = (
    <div className="settings-main">
      <header className="settings-head">
        <h1>Navigation</h1>
        <p>Pinned shortcuts, folders, and search hotkeys.</p>
      </header>

      <div className="settings-stack">
        <SettingsGroup title="Top bar">
          <SettingsRow
            title="Customise bar"
            hint="Adjust item spacing and icon labels"
            control={
              <div className="button-row">
                <button type="button" className="primary compact" onClick={onCustomiseBar}>
                  <Settings size={14} aria-hidden="true" />Edit bar
                </button>
                <button
                  type="button"
                  className="secondary compact"
                  onClick={() => (onOpenSettingsSection ? onOpenSettingsSection('appearance') : onNavigate('settings', 'appearance'))}
                >
                  {styleById(activeStyle).name} ({UI_STYLES.length})
                </button>
              </div>
            }
          />
        </SettingsGroup>

        <SettingsGroup
          title={`Pinned shortcuts · ${layout.pinned.length}/${MAX_PINS}`}
          action={
            <button
              type="button"
              className="secondary compact"
              disabled={layout.pinned.length >= MAX_PINS}
              onClick={() => setAddingShortcut((open) => !open)}
              aria-expanded={addingShortcut}
            >
              <Plus size={14} aria-hidden="true" />Add
            </button>
          }
        >
          {pinnedPages.map((page, index) => (
            <div
              className="occ-pin-row"
              key={page.id}
              draggable
              onDragStart={() => setDragPin(index)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => { if (dragPin !== null && dragPin !== index) onReorderPins(dragPin, index); setDragPin(null); }}
            >
              <span className="settings-grip" aria-hidden="true"><GripVertical size={15} /></span>
              <PageIcon name={page.icon} />
              <span className="occ-pin-label">{page.label}</span>
              <div className="occ-pin-actions">
                <button
                  type="button"
                  className="occ-icon-btn"
                  aria-label={`Move ${page.label} up`}
                  disabled={index === 0}
                  onClick={() => onReorderPins(index, index - 1)}
                >
                  <ChevronUp size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="occ-icon-btn"
                  aria-label={`Move ${page.label} down`}
                  disabled={index === pinnedPages.length - 1}
                  onClick={() => onReorderPins(index, index + 1)}
                >
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="occ-icon-btn"
                  aria-label={`Unpin ${page.label}`}
                  onClick={() => onTogglePin(page.id)}
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
          {addingShortcut && (
            <div className="occ-set-row is-stacked" role="group" aria-label="Add a shortcut">
              {unpinned.length === 0 ? (
                <span className="occ-set-hint">All pages are pinned.</span>
              ) : (
                <div className="occ-chip-grid">
                  {unpinned.map((page) => (
                    <button
                      key={page.id}
                      type="button"
                      className="occ-toggle-chip"
                      onClick={() => { onTogglePin(page.id); setAddingShortcut(false); }}
                    >
                      <PageIcon name={page.icon} />
                      <span>{page.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </SettingsGroup>

        <SettingsGroup
          title="Folders"
          action={
            <button type="button" className="secondary compact" onClick={() => onAddFolder('New folder')}>
              <Plus size={14} aria-hidden="true" />New folder
            </button>
          }
        >
          {layout.folders.length === 0 ? (
            <p className="occ-set-empty">No folders yet.</p>
          ) : (
            layout.folders.map((folder) => {
              const isOpen = editingFolder === folder.id;
              const summary = folder.pages.length
                ? folder.pages.map((id) => pageById(id)?.label).filter(Boolean).join(' · ')
                : 'No pages yet';
              return (
                <div key={folder.id} className="occ-set-row is-stacked">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div className="occ-set-copy">
                      <span className="occ-set-title">{folder.name}</span>
                      <span className="occ-set-hint">{summary}</span>
                    </div>
                    <button
                      type="button"
                      className="secondary compact"
                      aria-expanded={isOpen}
                      onClick={() => {
                        if (isOpen) { onRenameFolder(folder.id, folderDraft); setEditingFolder(null); }
                        else openFolderEditor(folder);
                      }}
                    >
                      {isOpen ? 'Done' : 'Edit'}
                    </button>
                  </div>
                  {isOpen && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 4 }}>
                      <input
                        className="occ-set-input"
                        aria-label="Folder name"
                        value={folderDraft}
                        onChange={(event) => setFolderDraft(event.target.value)}
                        onBlur={() => onRenameFolder(folder.id, folderDraft)}
                      />
                      <div className="occ-chip-grid" role="group" aria-label={`Pages in ${folder.name}`}>
                        {NAV_PAGES.map((page) => {
                          const included = folder.pages.includes(page.id);
                          return (
                            <button
                              key={page.id}
                              type="button"
                              className={`occ-toggle-chip${included ? ' is-active' : ''}`}
                              aria-pressed={included}
                              onClick={() => toggleFolderPage(folder, page.id)}
                            >
                              {page.label}
                            </button>
                          );
                        })}
                      </div>
                      <div className="button-row">
                        <button
                          type="button"
                          className="ghost compact"
                          onClick={() => { onDeleteFolder(folder.id); setEditingFolder(null); }}
                        >
                          Delete folder
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </SettingsGroup>

        <SettingsGroup title="Search & grid">
          <SettingsRow
            title="Search shortcut"
            hint={captureError || (capturing ? 'Press a key combination…' : 'Open quick jump from anywhere')}
            control={
              <div className="button-row">
                <kbd className="occ-kbd">{shortcutLabel(layout.search.shortcut, navigator.platform)}</kbd>
                <button
                  ref={captureRef}
                  type="button"
                  className={capturing ? 'primary compact' : 'secondary compact'}
                  onClick={() => { setCapturing((open) => !open); setCaptureError(''); }}
                  aria-pressed={capturing}
                >
                  {capturing ? 'Listening…' : 'Change'}
                </button>
              </div>
            }
          />
          <SettingsToggle
            title="Open search with /"
            hint="Ignored while typing in inputs"
            checked={layout.search.slash}
            onChange={onSlashToggle}
          />
          <SettingsToggle
            title="Snap to grid"
            hint="Align bar items while dragging"
            checked={layout.grid.lock}
            onChange={onGridLock}
          />
          <SettingsRow
            title="Grid step"
            hint="Pixel increment for bar alignment"
            control={
              <div className="occ-seg" role="group" aria-label="Grid size">
                {GRID_SIZES.map((size) => (
                  <button
                    key={size}
                    type="button"
                    className={layout.grid.size === size ? 'is-active' : ''}
                    aria-pressed={layout.grid.size === size}
                    onClick={() => onGridSize(size)}
                  >
                    {size}px
                  </button>
                ))}
              </div>
            }
          />
        </SettingsGroup>
      </div>
    </div>
  );

  if (embedded) return content;
  return (
    <div className="settings-shell">
      <SettingsSubnav
        active="navigation"
        onSelect={(id) => (onOpenSettingsSection ? onOpenSettingsSection(id) : onNavigate('settings'))}
        onNavigate={onNavigate}
      />
      {content}
    </div>
  );
}
