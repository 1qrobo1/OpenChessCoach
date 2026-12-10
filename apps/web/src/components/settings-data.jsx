import { useRef, useState } from 'react';
import { Archive, Download, Loader2, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { SETTINGS_BACKUP_MAX_BYTES, exportSettingsJSON, importSettingsText } from '../state/settings-backup.js';
import { downloadCodebaseZip, formatByteSize } from '../utils/codebase-export.js';
import { SettingsGroup, SettingsRow } from './settings-controls.jsx';

export function SettingsDataPanel({ accountSync, navigation, onClearLichess }) {
  const fileRef = useRef(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [zipBusy, setZipBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const setStatus = (text, error = false) => setNotice({ text, error });

  const download = () => {
    try {
      const json = exportSettingsJSON({ layout: navigation?.layout, accountSettings: accountSync.settings });
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'openchesscoach-settings.json';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setStatus('Settings exported (navigation and public accounts only).');
    } catch (_error) {
      setStatus('Could not create the settings file.', true);
    }
  };

  const downloadCodebase = async () => {
    if (zipBusy) return;
    setZipBusy(true);
    setNotice(null);
    try {
      const exported = await downloadCodebaseZip();
      const countText = exported.fileCount ? `${exported.fileCount.toLocaleString()} files, ` : '';
      setStatus(`Codebase exported as ${exported.filename} (${countText}${formatByteSize(exported.zipBytes)}).`);
    } catch (error) {
      setStatus(error?.message || 'Could not export the codebase ZIP archive.', true);
    } finally {
      setZipBusy(false);
    }
  };

  const readFile = async (file) => {
    if (!file) return;
    setNotice(null);
    if (file.size > SETTINGS_BACKUP_MAX_BYTES) {
      setStatus('That settings file is too large.', true);
      return;
    }
    let text = '';
    try { text = await file.text(); } catch (_error) {
      setStatus('That settings file could not be read.', true);
      return;
    }
    const result = importSettingsText(text);
    if (!result.ok) {
      setStatus(result.error, true);
      return;
    }
    setBusy(true);
    navigation?.onReplaceLayout?.(result.layout);
    accountSync.restoreSettings(result.accountSettings);
    Promise.resolve(accountSync.refresh?.()).catch(() => {});
    setBusy(false);
    setStatus('Settings imported. Public accounts will refresh automatically.');
  };

  const clearAccountData = () => {
    accountSync.clearAllAccountData();
    try { localStorage.removeItem('openchesscoach.import'); } catch (_error) { /* Storage unavailable. */ }
    onClearLichess?.();
    setConfirmClear(false);
    setStatus('Connected accounts and study tokens removed. Saved reviews kept.');
  };

  return (
    <>
      <SettingsGroup title="Backup & data" testId="settings-data-panel">
        <SettingsRow
          title="Settings JSON"
          hint="Navigation layout and public accounts · stays local"
          control={
            <div className="button-row">
              <button className="secondary compact" type="button" data-testid="settings-export" onClick={download}>
                <Download size={14} aria-hidden="true" />Export
              </button>
              <button className="secondary compact" type="button" data-testid="settings-import" disabled={busy} onClick={() => fileRef.current?.click()}>
                <Upload size={14} aria-hidden="true" />Import
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="occ-file-input"
                data-testid="settings-import-file"
                aria-label="Choose an OpenChessCoach settings file"
                onChange={(event) => { readFile(event.target.files?.[0]); event.target.value = ''; }}
              />
            </div>
          }
        />
        <SettingsRow
          title="Full codebase ZIP"
          hint="All source, packages, docs & skills · excludes node_modules & secrets"
          control={
            <button
              className="secondary compact"
              type="button"
              data-testid="settings-export-codebase-zip"
              disabled={zipBusy}
              onClick={downloadCodebase}
            >
              {zipBusy
                ? <Loader2 size={14} className="occ-export-spin" aria-hidden="true" />
                : <Archive size={14} aria-hidden="true" />}
              {zipBusy ? 'Packing…' : 'Export ZIP'}
            </button>
          }
        />
        <SettingsRow
          title="Disconnect accounts"
          hint="Removes usernames, rating cache, and study tokens · keeps saved reviews"
          control={
            <button
              className="secondary compact settings-data-clear"
              type="button"
              data-testid="settings-clear-account-data"
              onClick={() => setConfirmClear(true)}
            >
              <Trash2 size={14} aria-hidden="true" />Disconnect
            </button>
          }
        />
        {confirmClear && (
          <div className="occ-set-confirm" role="group" aria-label="Confirm disconnecting accounts and removing tokens">
            <p>Remove all connected usernames, cached ratings, and Lichess study tokens from this browser? Saved reviews and training progress are kept.</p>
            <div className="button-row">
              <button className="secondary compact settings-data-clear" type="button" data-testid="settings-clear-confirm" onClick={clearAccountData}>
                <Trash2 size={14} aria-hidden="true" />Yes, disconnect
              </button>
              <button className="ghost compact" type="button" data-testid="settings-clear-cancel" onClick={() => setConfirmClear(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </SettingsGroup>
      {notice && (
        <p className={`occ-set-status-banner${notice.error ? ' is-error' : ''}`} role={notice.error ? 'alert' : 'status'}>
          {!notice.error && <ShieldCheck size={14} aria-hidden="true" />}{notice.text}
        </p>
      )}
    </>
  );
}
