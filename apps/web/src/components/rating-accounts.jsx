import { useEffect, useState } from 'react';
import { ExternalLink, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  RATING_ACCOUNT_TAGS, RATING_PROVIDERS, RATING_TIME_CONTROLS, accountTagLabel, labelError,
  timeControlLabel, usernameError
} from '../state/rating.js';
import { SettingsGroup, SettingsRow, SettingsToggle } from './settings-controls.jsx';

function StatusPill({ row }) {
  return (
    <span className={`rating-account-status ${row.state}`} role="status" aria-live="polite">
      {row.state === 'syncing' && <span className="rating-spinner" aria-hidden="true" />}
      {row.statusLabel}
    </span>
  );
}

export function RatingAccountsSettings({ accountSync }) {
  const {
    settings, rows, addAccount, updateAccountLabel, updateAccountTag, setIncludeInStats,
    removeAccount, setPrimary, setTimeControl, refresh
  } = accountSync;
  const [provider, setProvider] = useState('chesscom');
  const [label, setLabel] = useState('');
  const [tag, setTag] = useState('');
  const [username, setUsername] = useState('');
  const [showOptional, setShowOptional] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [labels, setLabels] = useState(() => Object.fromEntries(rows.map((row) => [row.id, row.label])));
  const [labelErrors, setLabelErrors] = useState({});

  useEffect(() => {
    setLabels(Object.fromEntries(settings.accounts.map((account) => [account.id, account.label])));
  }, [settings.accounts]);

  const submit = async (event) => {
    event.preventDefault();
    const usernameMessage = usernameError(username);
    if (usernameMessage) { setError(usernameMessage); return; }
    const labelMessage = label ? labelError(label) : '';
    if (labelMessage) { setError(labelMessage); return; }
    setBusy(true);
    setError('');
    const result = await addAccount({ provider, username, label, tag });
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    setUsername('');
    setLabel('');
    setTag('');
    setShowOptional(false);
  };

  const saveLabel = (row) => {
    const draft = labels[row.id] || '';
    const message = labelError(draft);
    if (message) {
      setLabelErrors((current) => ({ ...current, [row.id]: message }));
      return;
    }
    const result = updateAccountLabel(row.id, draft);
    setLabelErrors((current) => ({ ...current, [row.id]: result.ok ? '' : result.error }));
  };

  return (
    <>
      <SettingsGroup title="Rating display">
        <SettingsRow
          title="Top-bar time control"
          hint="Shown in the header badge and account graph"
          control={
            <div className="occ-seg" role="group" aria-label="Top-bar time control">
              {RATING_TIME_CONTROLS.map((control) => {
                const active = settings.timeControl === control;
                return (
                  <button
                    key={control}
                    type="button"
                    className={active ? 'is-active' : ''}
                    aria-pressed={active}
                    onClick={() => setTimeControl(control)}
                  >
                    {timeControlLabel(control)}
                  </button>
                );
              })}
            </div>
          }
        />
      </SettingsGroup>

      <SettingsGroup
        title="Connected accounts"
        action={
          <button
            type="button"
            className="ghost compact"
            onClick={() => setShowOptional((open) => !open)}
          >
            {showOptional ? 'Hide label & tag' : 'Label / tag'}
          </button>
        }
      >
        <form className="occ-account-add-form" onSubmit={submit}>
          <select
            aria-label="Provider"
            value={provider}
            onChange={(event) => setProvider(event.target.value)}
          >
            {RATING_PROVIDERS.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}
          </select>
          <input
            aria-label="Public username"
            value={username}
            onChange={(event) => { setUsername(event.target.value); setError(''); }}
            placeholder={provider === 'chesscom' ? 'Chess.com username' : 'Lichess username'}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
          <button className="primary compact" type="submit" disabled={busy || !username.trim()}>
            <Plus size={14} aria-hidden="true" />{busy ? 'Adding…' : 'Add'}
          </button>
          {showOptional && (
            <div className="occ-account-add-extra">
              <input
                aria-label="Account label (optional)"
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                placeholder="Label (optional, e.g. Main)"
                maxLength={32}
                autoComplete="off"
              />
              <select
                aria-label="Account tag (optional)"
                value={tag}
                onChange={(event) => setTag(event.target.value)}
              >
                <option value="">No tag</option>
                {RATING_ACCOUNT_TAGS.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}
              </select>
            </div>
          )}
        </form>

        {error && <p className="occ-set-status-banner is-error" role="alert" style={{ margin: '10px 14px' }}>{error}</p>}

        {rows.length ? (
          rows.map((row) => (
            <article className={`occ-account-item ${row.provider}`} key={row.id} data-testid={`rating-account-${row.id}`}>
              <div className="occ-account-item-head">
                <div className="occ-account-item-id">
                  <span className={`account-mark ${row.provider}`} aria-hidden="true">{row.providerLabel.slice(0, 1)}</span>
                  <div className="occ-account-item-meta">
                    <strong>
                      {row.label}
                      {row.tag && <span className={`account-tag-badge ${row.tag}`}>{accountTagLabel(row.tag)}</span>}
                    </strong>
                    <span>{row.providerLabel} · @{row.username}</span>
                  </div>
                </div>
                <div className="occ-account-item-rating">
                  <strong>{row.rating === null ? '—' : `${row.rating} ${timeControlLabel(settings.timeControl)}`}</strong>
                  <StatusPill row={row} />
                </div>
              </div>

              <div className="occ-account-item-fields">
                <input
                  value={labels[row.id] ?? row.label}
                  onChange={(event) => {
                    setLabels((current) => ({ ...current, [row.id]: event.target.value }));
                    setLabelErrors((current) => ({ ...current, [row.id]: '' }));
                  }}
                  onBlur={() => saveLabel(row)}
                  onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); saveLabel(row); } }}
                  maxLength={32}
                  placeholder="Label"
                  aria-label={`Label for ${row.providerLabel} ${row.username}`}
                />
                <select
                  value={row.tag || ''}
                  onChange={(event) => updateAccountTag(row.id, event.target.value)}
                  aria-label={`Tag for ${row.providerLabel} ${row.username}`}
                >
                  <option value="">No tag</option>
                  {RATING_ACCOUNT_TAGS.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}
                </select>
              </div>
              {labelErrors[row.id] && <p className="occ-set-status-banner is-error" role="alert" style={{ margin: '0 16px 10px' }}>{labelErrors[row.id]}</p>}

              <div className="occ-account-item-toggles">
                <SettingsToggle
                  title="Primary account"
                  hint="Shown in the top bar"
                  checked={row.primary}
                  ariaLabel={`Make ${row.providerLabel} ${row.username} the primary rating account`}
                  onChange={(checked) => { if (checked) setPrimary(row.id); }}
                />
                <SettingsToggle
                  title="Include in training stats"
                  hint="DNA, accuracy, and opening recommendations"
                  checked={row.includeInStats !== false}
                  ariaLabel={`Include ${row.providerLabel} ${row.username} in training stats and recommendations`}
                  onChange={(checked) => setIncludeInStats(row.id, checked)}
                />
              </div>

              <div className="occ-account-item-actions">
                <div className="occ-account-item-actions-left">
                  <button className="secondary compact" type="button" disabled={row.state === 'syncing'} onClick={() => refresh(row.id)}>
                    <RefreshCw size={13} aria-hidden="true" />Refresh
                  </button>
                  <button className="ghost compact" type="button" onClick={() => removeAccount(row.id)}>
                    <Trash2 size={13} aria-hidden="true" />Remove
                  </button>
                </div>
                {row.profileUrl && (
                  <a className="rating-account-link" href={row.profileUrl} target="_blank" rel="noopener noreferrer">
                    Profile <ExternalLink size={12} aria-hidden="true" />
                  </a>
                )}
              </div>
            </article>
          ))
        ) : (
          <p className="occ-set-empty">No accounts connected yet. Add a public Chess.com or Lichess username above.</p>
        )}
      </SettingsGroup>
      <p className="occ-set-footnote">Read-only public usernames stored locally in this browser. No passwords or cookies used.</p>
    </>
  );
}
