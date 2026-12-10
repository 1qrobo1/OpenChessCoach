import { exportLayout, importLayout } from './navigation.js';
import { normalizeSettings } from './rating.js';

export const SETTINGS_BACKUP_FORMAT = 'openchesscoach-settings';
export const SETTINGS_BACKUP_VERSION = 1;
export const SETTINGS_BACKUP_MAX_BYTES = 200_000;

function publicAccount(account) {
  return {
    provider: account.provider,
    username: account.username,
    label: account.label,
    tag: account.tag,
    includeInStats: account.includeInStats !== false
  };
}

// Account settings only: public usernames are intentional, while tokens, API
// keys, rating caches and game history never enter the backup.
export function buildSettingsBackup({ layout, accountSettings, exportedAt = Date.now() } = {}) {
  const normalizedAccounts = normalizeSettings(accountSettings);
  return {
    format: SETTINGS_BACKUP_FORMAT,
    version: SETTINGS_BACKUP_VERSION,
    exportedAt: new Date(exportedAt).toISOString(),
    navigation: JSON.parse(exportLayout(layout)),
    accounts: {
      accounts: normalizedAccounts.accounts.map(publicAccount),
      primaryId: normalizedAccounts.primaryId,
      timeControl: normalizedAccounts.timeControl,
      statsScope: normalizedAccounts.statsScope
    }
  };
}

export function exportSettingsJSON(options) {
  return JSON.stringify(buildSettingsBackup(options), null, 2);
}

export function importSettingsText(text) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'That settings file is empty.' };
  if (text.length > SETTINGS_BACKUP_MAX_BYTES) return { ok: false, error: 'That settings file is too large.' };
  let parsed;
  try { parsed = JSON.parse(text); } catch (_error) { return { ok: false, error: 'That settings file is not valid JSON.' }; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, error: 'Expected a settings object.' };
  if (parsed.format !== SETTINGS_BACKUP_FORMAT) return { ok: false, error: 'That file is not an OpenChessCoach settings backup.' };
  if (parsed.version !== SETTINGS_BACKUP_VERSION) {
    return { ok: false, error: `Unsupported settings version ${JSON.stringify(parsed.version)}. This build reads version ${SETTINGS_BACKUP_VERSION}.` };
  }

  const layoutResult = importLayout(JSON.stringify(parsed.navigation || {}));
  if (!layoutResult.ok) return { ok: false, error: `Navigation layout: ${layoutResult.error}` };

  if (!parsed.accounts || typeof parsed.accounts !== 'object' || Array.isArray(parsed.accounts)
    || !Array.isArray(parsed.accounts.accounts)) {
    return { ok: false, error: 'The settings file has no account configuration.' };
  }

  return {
    ok: true,
    layout: layoutResult.layout,
    accountSettings: normalizeSettings(parsed.accounts)
  };
}
