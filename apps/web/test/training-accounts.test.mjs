import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  deriveRatingView, makeAccount, normalizeAccountTag, normalizeSettings, ratingFor
} from '../src/state/rating.js';
import { accountSummary, buildPlayerGames, openingBreakdown } from '../src/state/player-account.js';
import {
  gameMatchesAccount, includedTrainingAccounts, singleTrainingAccountForEstimate,
  trainingAccountSummary, trainingLibraryFor, trainingScopeCopy
} from '../src/state/training-accounts.js';

const NOW = Date.UTC(2026, 10, 13, 12, 0, 0);

function libraryGame({ username, date, result, rating, opening, accuracy }) {
  const opponent = username === 'alpha-main' ? 'rival-one' : 'rival-two';
  return {
    id: `${username}-${date}`,
    title: `${username} game`,
    username,
    importSource: 'lichess',
    review: {
      headers: {
        White: username,
        Black: opponent,
        WhiteElo: String(rating),
        BlackElo: '1550',
        Result: result,
        Date: date,
        TimeControl: '600+0',
        Opening: opening
      },
      records: [
        { moveNumber: 5, color: 'w', san: 'Nf3', classification: { type: 'book' } },
        { moveNumber: 15, color: 'w', san: 'Re1', classification: { type: 'blunder' } }
      ],
      summaries: { w: { accuracy } }
    }
  };
}

const main = makeAccount({ provider: 'lichess', username: 'alpha-main', label: 'Main', tag: 'primary' });
const alt = makeAccount({ provider: 'lichess', username: 'beta-alt', label: 'Alt', tag: 'alt' });
const library = [
  libraryGame({ username: main.username, date: '2026.08.01', result: '1-0', rating: 1500, opening: 'Italian Game', accuracy: 80 }),
  libraryGame({ username: main.username, date: '2026.08.02', result: '1-0', rating: 1510, opening: 'Italian Game', accuracy: 82 }),
  libraryGame({ username: alt.username, date: '2026.08.03', result: '0-1', rating: 1700, opening: 'Sicilian Defense', accuracy: 40 }),
  libraryGame({ username: alt.username, date: '2026.08.04', result: '0-1', rating: 1690, opening: 'Sicilian Defense', accuracy: 42 })
];
const settings = { accounts: [main, alt], primaryId: main.id, timeControl: 'rapid', statsScope: 'all' };
const cache = {
  [main.id]: {
    provider: 'lichess', username: main.username, lastSynced: NOW - 60_000,
    ratings: { rapid: 1500 }, stats: {}, months: {},
    history: { rapid: [{ date: NOW - 10_000, rating: 1500, timeControl: 'rapid', gameId: 'm1' }] }
  },
  [alt.id]: {
    provider: 'lichess', username: alt.username, lastSynced: NOW - 60_000,
    ratings: { rapid: 1700 }, stats: {}, months: {},
    history: { rapid: [{ date: NOW - 10_000, rating: 1700, timeControl: 'rapid', gameId: 'a1' }] }
  }
};

test('account tags are optional and training inclusion defaults on', () => {
  assert.equal(normalizeAccountTag('alt'), 'alt');
  assert.equal(normalizeAccountTag('unexpected'), '');
  assert.equal(main.tag, 'primary');
  assert.equal(main.includeInStats, true);
  const untagged = makeAccount({ provider: 'chesscom', username: 'legacy-one', label: 'Legacy' });
  assert.equal(untagged.tag, '');
  assert.equal(untagged.includeInStats, true);
  const migrated = normalizeSettings({ accounts: [{ provider: 'chesscom', username: 'legacy-one', label: 'Legacy' }] });
  assert.equal(migrated.accounts[0].tag, '');
  assert.equal(migrated.accounts[0].includeInStats, true);
  assert.equal(includedTrainingAccounts({ accounts: [main, alt] }).length, 2);
});

test('included, excluded and single-account stats differ without merging ratings', () => {
  const allGames = trainingLibraryFor(library, settings);
  const mainGames = trainingLibraryFor(library, { ...settings, statsScope: main.id });
  const altGames = trainingLibraryFor(library, { ...settings, statsScope: alt.id });
  const excludedAltGames = trainingLibraryFor(library, {
    ...settings,
    accounts: [main, { ...alt, includeInStats: false }]
  });

  assert.equal(allGames.length, 4);
  assert.equal(mainGames.length, 2);
  assert.equal(altGames.length, 2);
  assert.equal(excludedAltGames.length, 2);
  assert.equal(excludedAltGames.every((item) => item.username === main.username), true);
  assert.equal(gameMatchesAccount(alt, library[2]), true);
  assert.equal(gameMatchesAccount(main, library[2]), false);

  const allStats = accountSummary(buildPlayerGames(allGames));
  const mainStats = accountSummary(buildPlayerGames(mainGames));
  const altStats = accountSummary(buildPlayerGames(altGames));
  const excludedStats = accountSummary(buildPlayerGames(excludedAltGames));
  assert.equal(allStats.score, 50);
  assert.equal(mainStats.score, 100);
  assert.equal(altStats.score, 0);
  assert.equal(excludedStats.score, 100);
  assert.notEqual(allStats.averageAccuracy, mainStats.averageAccuracy);
  assert.notEqual(allStats.averageAccuracy, altStats.averageAccuracy);
  assert.equal(excludedStats.averageAccuracy, mainStats.averageAccuracy);

  const allOpenings = openingBreakdown(buildPlayerGames(allGames));
  const mainOpenings = openingBreakdown(buildPlayerGames(mainGames));
  const altOpenings = openingBreakdown(buildPlayerGames(altGames));
  assert.equal(allOpenings.find((item) => item.name === 'Italian Game').winRate, 100);
  assert.equal(allOpenings.find((item) => item.name === 'Sicilian Defense').winRate, 0);
  assert.equal(mainOpenings[0].name, 'Italian Game');
  assert.equal(altOpenings[0].name, 'Sicilian Defense');

  const allSummary = trainingAccountSummary(library, settings);
  assert.equal(allSummary.count, 2);
  assert.equal(trainingScopeCopy(allSummary), 'From 2 accounts');
  const excludedSummary = trainingAccountSummary(library, {
    ...settings,
    accounts: [main, { ...alt, includeInStats: false }]
  });
  assert.equal(excludedSummary.count, 1);
  assert.equal(trainingScopeCopy(excludedSummary), 'From Main');
  const altSummary = trainingAccountSummary(library, { ...settings, statsScope: alt.id });
  assert.equal(altSummary.selected.id, alt.id);
  assert.equal(trainingScopeCopy(altSummary), 'Only Alt');
  assert.equal(singleTrainingAccountForEstimate(library, settings), null);
  assert.equal(singleTrainingAccountForEstimate(library, { ...settings, statsScope: alt.id }).id, alt.id);

  const primaryView = deriveRatingView({ settings, cache, now: NOW });
  const altView = deriveRatingView({ settings: { ...settings, primaryId: alt.id }, cache, now: NOW });
  assert.equal(primaryView.rating, 1500);
  assert.equal(altView.rating, 1700);
  assert.equal(ratingFor(cache[main.id], 'rapid'), 1500);
  assert.equal(ratingFor(cache[alt.id], 'rapid'), 1700);
  assert.notEqual(primaryView.rating, altView.rating);
});

test('an excluded account cannot remain the training stats scope', () => {
  const normalized = normalizeSettings({
    ...settings,
    accounts: [main, { ...alt, includeInStats: false }],
    statsScope: alt.id
  });
  assert.equal(normalized.statsScope, 'all');
  assert.equal(normalizeSettings({ ...settings, statsScope: main.id }).statsScope, main.id);
});
