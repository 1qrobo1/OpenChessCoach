import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADAPTIVE_BOT_PERSONAS,
  ADAPTIVE_ELO_MAX,
  ADAPTIVE_ELO_MIN,
  clampAdaptiveElo,
  defaultAdaptiveRecord,
  depthForAdaptiveElo,
  readAdaptiveRatings,
  recordAdaptiveGameResult,
  saveAdaptiveRatings,
  stepAdaptiveInGameState
} from './sparring-adaptive.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); }
  };
}

test('ADAPTIVE_BOT_PERSONAS spans base ratings from 400 to 2000 cleanly', () => {
  assert.deepEqual(ADAPTIVE_BOT_PERSONAS.map((b) => b.id), [
    'adapt-400', 'adapt-800', 'adapt-1200', 'adapt-1600', 'adapt-2000'
  ]);
  assert.deepEqual(ADAPTIVE_BOT_PERSONAS.map((b) => b.baseElo), [400, 800, 1200, 1600, 2000]);
  assert.ok(ADAPTIVE_BOT_PERSONAS.every((b) => b.adaptive === true && b.elo === b.baseElo));
});

test('recordAdaptiveGameResult raises rating on player wins, lowers on losses, and tracks streaks', () => {
  const start = defaultAdaptiveRecord(1200);
  const win1 = recordAdaptiveGameResult(start, { outcome: 'win', plyCount: 34 });
  assert.ok(win1.delta > 0);
  assert.equal(win1.record.currentElo, 1200 + win1.delta);
  assert.equal(win1.record.wins, 1);
  assert.equal(win1.record.streak, 1);

  const win2 = recordAdaptiveGameResult(win1.record, { outcome: 'win', plyCount: 28 });
  assert.ok(win2.delta > win1.delta, 'win streak should accelerate adaptation');
  assert.equal(win2.record.streak, 2);

  const loss1 = recordAdaptiveGameResult(win2.record, { outcome: 'loss', plyCount: 40 });
  assert.ok(loss1.delta < 0);
  assert.equal(loss1.record.losses, 1);
  assert.equal(loss1.record.streak, -1);

  const draw1 = recordAdaptiveGameResult(loss1.record, { outcome: 'draw', plyCount: 52 });
  assert.equal(draw1.record.draws, 1);
  assert.equal(draw1.record.streak, 0);
});

test('adaptive ratings clamp within 400-2200 and persist via storage', () => {
  const storage = createMemoryStorage();
  const floorRecord = defaultAdaptiveRecord(400);
  const afterLoss = recordAdaptiveGameResult(floorRecord, { outcome: 'loss', plyCount: 30 });
  assert.equal(afterLoss.record.currentElo, ADAPTIVE_ELO_MIN);

  const ceilingRecord = { ...defaultAdaptiveRecord(2000), currentElo: 2190 };
  const afterWin = recordAdaptiveGameResult(ceilingRecord, { outcome: 'win', plyCount: 30 });
  assert.equal(afterWin.record.currentElo, ADAPTIVE_ELO_MAX);

  const ratings = readAdaptiveRatings(storage);
  ratings['adapt-1200'] = { ...ratings['adapt-1200'], currentElo: 1310, games: 3, wins: 2, losses: 1, streak: 1 };
  saveAdaptiveRatings(ratings, storage);

  const reloaded = readAdaptiveRatings(storage);
  assert.equal(reloaded['adapt-1200'].currentElo, 1310);
  assert.equal(reloaded['adapt-1200'].wins, 2);
  assert.equal(reloaded['adapt-400'].currentElo, 400);
});

test('stepAdaptiveInGameState steps up when player outplays bot and eases down when player struggles', () => {
  let state = { emaCp: 0, liveDelta: 0, effectiveElo: 1200, gear: 'steady' };
  // Player gains a decisive edge (botScoreCp = -350) over 3 moves
  for (let ply = 8; ply <= 12; ply += 2) {
    state = stepAdaptiveInGameState(state, { currentElo: 1200, botScoreCp: -350, ply });
  }
  assert.ok(state.liveDelta >= 45);
  assert.equal(state.gear, 'up');
  assert.ok(state.effectiveElo > 1240 && state.effectiveElo <= 1440);

  // Bot gets a huge lead (botScoreCp = +450) -> eases back to keep game playable
  let easeState = { emaCp: 0, liveDelta: 0, effectiveElo: 1200, gear: 'steady' };
  for (let ply = 8; ply <= 14; ply += 2) {
    easeState = stepAdaptiveInGameState(easeState, { currentElo: 1200, botScoreCp: 450, ply });
  }
  assert.ok(easeState.liveDelta <= -45);
  assert.equal(easeState.gear, 'down');
  assert.ok(easeState.effectiveElo < 1160 && easeState.effectiveElo >= 980);
});

test('depthForAdaptiveElo scales cleanly with effective Elo', () => {
  assert.equal(depthForAdaptiveElo(400), 6);
  assert.equal(depthForAdaptiveElo(800), 8);
  assert.equal(depthForAdaptiveElo(1200), 10);
  assert.equal(depthForAdaptiveElo(1600), 11);
  assert.equal(depthForAdaptiveElo(2000), 12);
  assert.equal(clampAdaptiveElo(9999), ADAPTIVE_ELO_MAX);
  assert.equal(clampAdaptiveElo(100), ADAPTIVE_ELO_MIN);
});
