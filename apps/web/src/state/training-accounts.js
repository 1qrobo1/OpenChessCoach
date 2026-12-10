import { normalizeAccounts } from './rating.js';

// Training stats are account-aware, but ratings never are. These helpers only
// decide which saved games feed accuracy, blunders, openings and recommendations;
// they never combine or average the rating values on those accounts.

export function gameMatchesAccount(account, item) {
  if (!account || !item) return false;
  const rawSource = item.importSource || item.provider || '';
  const provider = rawSource === 'chesscom'
    ? 'chesscom'
    : rawSource === 'lichess'
      ? 'lichess'
      : '';
  if (!provider || provider !== account.provider) return false;
  return String(item.username || '').trim().toLowerCase() === String(account.username || '').trim().toLowerCase();
}

export function includedTrainingAccounts(settings = {}) {
  return normalizeAccounts(settings.accounts).filter((account) => account.includeInStats !== false);
}

export function trainingScopeAccount(settings = {}) {
  const accounts = includedTrainingAccounts(settings);
  if (!accounts.length || settings.statsScope === 'all') return null;
  return accounts.find((account) => account.id === settings.statsScope) || null;
}

export function trainingLibraryFor(library = [], settings = {}) {
  const games = Array.isArray(library) ? library : [];
  const accounts = normalizeAccounts(settings.accounts);
  if (!accounts.length) return games;
  const selected = trainingScopeAccount(settings);
  if (selected) return games.filter((item) => gameMatchesAccount(selected, item));
  const excluded = accounts.filter((account) => account.includeInStats === false);
  if (!excluded.length) return games;
  return games.filter((item) => !excluded.some((account) => gameMatchesAccount(account, item)));
}

export function trainingAccountSummary(library = [], settings = {}) {
  const games = Array.isArray(library) ? library : [];
  const accounts = normalizeAccounts(settings.accounts);
  const included = accounts.filter((account) => account.includeInStats !== false);
  const selected = trainingScopeAccount(settings);
  const contributing = (selected ? [selected] : included)
    .filter((account) => games.some((item) => gameMatchesAccount(account, item)));
  const unlinked = games.filter((item) => !accounts.some((account) => gameMatchesAccount(account, item))).length;
  const excludedCount = accounts.length - included.length;
  return {
    accounts: contributing,
    included,
    selected,
    count: contributing.length,
    excludedCount,
    unlinked,
    scope: selected?.id || 'all'
  };
}

// The estimate is only safe when every included chart point belongs to one
// account. A combined view must ask for a single-account scope instead of
// fitting a line through two people's ratings.
export function singleTrainingAccountForEstimate(library = [], settings = {}) {
  const summary = trainingAccountSummary(library, settings);
  if (summary.selected) return summary.selected;
  if (summary.count === 1 && summary.unlinked === 0) return summary.accounts[0];
  return null;
}

export function trainingScopeCopy(summary) {
  if (summary.selected) return `Only ${summary.selected.label}`;
  if (summary.count > 1) return `From ${summary.count} accounts${summary.unlinked ? ' + local games' : ''}`;
  if (summary.count === 1) return `From ${summary.accounts[0].label}${summary.unlinked ? ' + local games' : ''}`;
  if (!summary.included.length) return 'No accounts included';
  if (summary.unlinked) return 'From local games only';
  return 'No saved account games';
}
