import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Cpu, RotateCcw } from 'lucide-react';
import { SettingsGroup, SettingsRow, SettingsStepper } from './settings-controls.jsx';
import {
  FULL_ACCOUNT_SYNC_LIMIT,
  REVIEW_NEXT_MAX,
  REVIEW_NEXT_MIN,
  REVIEW_NEXT_PRESETS,
  SYNC_AMOUNT_PRESETS,
  SYNC_IMPORT_MAX,
  SYNC_IMPORT_MIN,
  SYNC_PREFERENCES_EVENT,
  SYNC_PREFERENCES_KEY,
  assessSyncComputeUsage,
  readSyncPreferences,
  saveSyncPreferences
} from '../state/sync-auto-review.js';

const LIGHT_DEFAULTS = Object.freeze({
  syncMode: 'recent',
  syncAmount: 100,
  reviewNextCount: 25
});

export function SyncComputeSettings({ depth = 14 }) {
  const [prefs, setPrefs] = useState(() => readSyncPreferences());
  const [syncInput, setSyncInput] = useState(() => String(readSyncPreferences().syncAmount));
  const [reviewInput, setReviewInput] = useState(() => String(readSyncPreferences().reviewNextCount));

  useEffect(() => {
    const sync = (event) => {
      const next = event?.detail || readSyncPreferences();
      setPrefs(next);
      setSyncInput(String(next.syncAmount));
      setReviewInput(String(next.reviewNextCount));
    };
    const onStorage = (event) => {
      if (event.key === SYNC_PREFERENCES_KEY) sync();
    };
    window.addEventListener(SYNC_PREFERENCES_EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(SYNC_PREFERENCES_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const handleSyncModeChange = (mode) => {
    const next = saveSyncPreferences({ syncMode: mode });
    setPrefs(next);
  };

  const handleSyncAmountChange = (raw) => {
    setSyncInput(String(raw));
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= SYNC_IMPORT_MIN && parsed <= SYNC_IMPORT_MAX) {
      const next = saveSyncPreferences({ syncAmount: parsed });
      setPrefs(next);
    }
  };

  const handleSyncAmountBlur = () => {
    const parsed = Number(syncInput);
    const next = saveSyncPreferences({
      syncAmount: Number.isFinite(parsed) ? parsed : prefs.syncAmount
    });
    setPrefs(next);
    setSyncInput(String(next.syncAmount));
  };

  const handleReviewNextChange = (raw) => {
    setReviewInput(String(raw));
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= REVIEW_NEXT_MIN && parsed <= REVIEW_NEXT_MAX) {
      const next = saveSyncPreferences({ reviewNextCount: parsed });
      setPrefs(next);
    }
  };

  const handleReviewNextBlur = () => {
    const parsed = Number(reviewInput);
    const next = saveSyncPreferences({
      reviewNextCount: Number.isFinite(parsed) ? parsed : prefs.reviewNextCount
    });
    setPrefs(next);
    setReviewInput(String(next.reviewNextCount));
  };

  const applyLightDefaults = () => {
    const next = saveSyncPreferences(LIGHT_DEFAULTS);
    setPrefs(next);
    setSyncInput(String(next.syncAmount));
    setReviewInput(String(next.reviewNextCount));
  };

  const assessment = useMemo(
    () => assessSyncComputeUsage({ ...prefs, depth }),
    [prefs, depth]
  );

  return (
    <SettingsGroup title="Account sync & batch review" testId="sync-compute-settings">
      <SettingsRow
        title="Account sync scope"
        hint={
          prefs.syncMode === 'full'
            ? `Pulls complete Chess.com monthly archives and Lichess history (up to ${FULL_ACCOUNT_SYNC_LIMIT.toLocaleString()} stored locally)`
            : 'Fetch only the newest games from each linked account'
        }
        control={
          <div className="occ-seg" role="group" aria-label="Account sync scope">
            <button
              type="button"
              data-testid="sync-mode-recent"
              className={prefs.syncMode === 'recent' ? 'is-active' : ''}
              aria-pressed={prefs.syncMode === 'recent'}
              onClick={() => handleSyncModeChange('recent')}
            >
              Recent games
            </button>
            <button
              type="button"
              data-testid="sync-mode-full"
              className={prefs.syncMode === 'full' ? 'is-active' : ''}
              aria-pressed={prefs.syncMode === 'full'}
              onClick={() => handleSyncModeChange('full')}
            >
              Full account
            </button>
          </div>
        }
      />

      {prefs.syncMode === 'recent' ? (
        <SettingsRow
          title="Games to sync per account"
          hint={`How many recent games to import on sync (${SYNC_IMPORT_MIN}–${SYNC_IMPORT_MAX})`}
          control={
            <SettingsStepper
              value={syncInput}
              min={SYNC_IMPORT_MIN}
              max={SYNC_IMPORT_MAX}
              step={25}
              presets={SYNC_AMOUNT_PRESETS}
              ariaLabel="Games to sync per account"
              inputTestId="sync-amount-input"
              onChange={handleSyncAmountChange}
              onBlur={handleSyncAmountBlur}
            />
          }
        />
      ) : (
        <SettingsRow
          title="Full account archive limit"
          hint="Chess.com walks every monthly archive; Lichess streams up to the local browser cache cap"
          control={
            <span className="occ-sync-cap-badge" data-testid="full-account-cap-badge">
              Up to {FULL_ACCOUNT_SYNC_LIMIT.toLocaleString()} games
            </span>
          }
        />
      )}

      <SettingsRow
        title="Review next X games"
        hint={`Batch size for the "Review next ${prefs.reviewNextCount}" button on Game Review (${REVIEW_NEXT_MIN}–${REVIEW_NEXT_MAX})`}
        control={
          <SettingsStepper
            value={reviewInput}
            min={REVIEW_NEXT_MIN}
            max={REVIEW_NEXT_MAX}
            step={5}
            presets={REVIEW_NEXT_PRESETS}
            ariaLabel="Review next games batch size"
            inputTestId="review-next-input"
            onChange={handleReviewNextChange}
            onBlur={handleReviewNextBlur}
          />
        }
      />

      <div
        className={`occ-compute-warning-card${assessment.isDanger ? ' is-danger' : assessment.needsWarning ? ' is-warn' : ' is-light'}`}
        data-testid="sync-compute-warning"
        data-level={assessment.level}
        role={assessment.needsWarning ? 'alert' : 'status'}
      >
        <div className="occ-compute-warning-head">
          <div className="occ-compute-warning-title-row">
            {assessment.needsWarning
              ? <AlertTriangle size={16} aria-hidden="true" className="occ-compute-warning-icon" />
              : <Cpu size={16} aria-hidden="true" className="occ-compute-warning-icon" />}
            <strong>{assessment.title}</strong>
            <span className="occ-compute-est">
              ~{assessment.estimatedMinutes} min per full batch · depth {depth}
            </span>
          </div>
          {assessment.needsWarning && (
            <button
              type="button"
              className="ghost compact occ-compute-reset-btn"
              data-testid="sync-compute-reset"
              onClick={applyLightDefaults}
            >
              <RotateCcw size={13} aria-hidden="true" /> Use light defaults
            </button>
          )}
        </div>
        {assessment.warnings.length > 0 ? (
          <ul className="occ-compute-warning-list">
            {assessment.warnings.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : (
          <p className="occ-compute-warning-note">
            Stockfish analysis runs locally in your browser. Current settings keep CPU, battery, and storage overhead low.
          </p>
        )}
      </div>
    </SettingsGroup>
  );
}
