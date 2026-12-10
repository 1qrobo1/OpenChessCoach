import { accountTagLabel, providerById } from '../state/rating.js';
import {
  includedTrainingAccounts, trainingAccountSummary, trainingScopeCopy
} from '../state/training-accounts.js';

// Shared scope control for every view that turns saved games into training
// evidence. It does not change the rating pill or any account's synced rating.
export function TrainingAccountScope({ accountSync, library = [], compact = false }) {
  const settings = accountSync?.settings;
  if (!settings?.accounts?.length) return null;
  const included = includedTrainingAccounts(settings);
  const summary = trainingAccountSummary(library, settings);
  const copy = trainingScopeCopy(summary);
  const scope = summary.selected?.id || 'all';
  return <div className={`training-account-scope${compact ? ' is-compact' : ''}`} data-testid="training-account-scope">
    <div className="training-account-scope-copy">
      <span className="eyebrow">Training stats</span>
      <strong data-testid="training-account-summary">{copy}</strong>
      {summary.excludedCount > 0 && <small>{summary.excludedCount} account{summary.excludedCount === 1 ? '' : 's'} excluded</small>}
    </div>
    <label>Scope
      <select
        value={scope}
        onChange={(event) => accountSync?.setStatsScope?.(event.target.value)}
        disabled={!included.length}
        aria-label="Training stats account scope"
        data-testid="training-account-select"
      >
        <option value="all">All included accounts ({included.length})</option>
        {included.map((account) => {
          const tag = account.tag ? ` · ${accountTagLabel(account.tag)}` : '';
          const provider = providerById(account.provider)?.label || account.provider;
          return <option value={account.id} key={account.id}>{account.label} · {provider}{tag}</option>;
        })}
      </select>
      {summary.selected?.tag && <span className={`account-tag-badge ${summary.selected.tag}`}>{accountTagLabel(summary.selected.tag)}</span>}
    </label>
  </div>;
}
