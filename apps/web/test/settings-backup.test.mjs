import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSettingsBackup, exportSettingsJSON, importSettingsText } from '../src/state/settings-backup.js';
import { defaultLayout } from '../src/state/navigation.js';

const accountSettings = {
  accounts: [
    {
      provider: 'chesscom',
      username: 'Public_Name',
      label: 'Main account',
      tag: 'primary',
      includeInStats: true,
      token: 'must-not-export',
      profileUrl: 'https://www.chess.com/member/Public_Name'
    },
    { provider: 'lichess', username: 'second_name', label: 'Lichess', tag: 'other', includeInStats: false }
  ],
  primaryId: 'chesscom:public_name',
  timeControl: 'blitz',
  statsScope: 'all',
  apiKey: 'must-not-export'
};

test('settings backup contains navigation and public account settings only', () => {
  const backup = buildSettingsBackup({ layout: defaultLayout(), accountSettings, exportedAt: Date.UTC(2026, 10, 14) });
  assert.equal(backup.format, 'openchesscoach-settings');
  assert.equal(backup.version, 1);
  assert.equal(backup.exportedAt, '2026-11-14T00:00:00.000Z');
  assert.ok(backup.navigation.items.length > 0);
  assert.deepEqual(backup.accounts.accounts[0], {
    provider: 'chesscom',
    username: 'Public_Name',
    label: 'Main account',
    tag: 'primary',
    includeInStats: true
  });

  const serialized = exportSettingsJSON({ layout: defaultLayout(), accountSettings });
  assert.doesNotMatch(serialized, /must-not-export/);
  assert.doesNotMatch(serialized, /apiKey|profileUrl|ratingCache|"history"/);
});

test('settings import sanitizes account fields and rejects unknown providers', () => {
  const navigation = buildSettingsBackup({ layout: defaultLayout(), accountSettings }).navigation;
  const payload = {
    format: 'openchesscoach-settings',
    version: 1,
    navigation,
    accounts: {
      accounts: [
        {
          provider: 'chesscom', username: 'Imported_User', label: 'Imported',
          token: 'secret', apiKey: 'secret', history: [{ rating: 2000 }]
        },
        { provider: 'unknown', username: 'ignored' }
      ],
      primaryId: 'missing',
      timeControl: 'not-a-control'
    }
  };
  const result = importSettingsText(JSON.stringify(payload));
  assert.equal(result.ok, true);
  assert.equal(result.accountSettings.accounts.length, 1);
  assert.equal(result.accountSettings.accounts[0].id, 'chesscom:imported_user');
  assert.equal(result.accountSettings.accounts[0].label, 'Imported');
  assert.equal(result.accountSettings.primaryId, 'chesscom:imported_user');
  assert.equal(result.accountSettings.timeControl, 'rapid');
  assert.equal('token' in result.accountSettings.accounts[0], false);
  assert.equal('history' in result.accountSettings.accounts[0], false);
});

test('settings import rejects malformed files before changing state', () => {
  assert.equal(importSettingsText('').ok, false);
  assert.equal(importSettingsText('{').ok, false);
  assert.match(importSettingsText(JSON.stringify({ format: 'other' })).error, /not an OpenChessCoach/);
  assert.match(importSettingsText(JSON.stringify({ format: 'openchesscoach-settings', version: 99 })).error, /Unsupported settings version/);
  assert.match(importSettingsText(JSON.stringify({
    format: 'openchesscoach-settings', version: 1,
    navigation: { version: 1, items: [{ key: 'pin:missing-page' }] },
    accounts: { accounts: [] }
  })).error, /Navigation layout/);
});
