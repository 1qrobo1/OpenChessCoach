import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';

import {
  BOARD_APPEARANCE_PRESETS,
  BOARD_PIECE_SETS,
  normalizeBoardAppearance,
  normalizeBoardPieceSet
} from '../src/state/appearance.js';
import {
  queueCoachQuestion,
  takeCoachQuestion
} from '../src/state/coach-handoff.js';
import {
  START_FEN,
  findSavedReview,
  mergeReviewLibraries,
  nextReviewId,
  normalizeLibraryLimit,
  pgnKey,
  trimLibrary
} from '../src/state/library.js';
import {
  openingCardKey,
  openingIntervalLabel,
  openingPositionAt,
  lichessStudyIdFromInput,
  playOpeningMove,
  youtubeSearchUrl,
  youtubeVideoId
} from '../src/state/openings.js';
import {
  trainingCandidates,
  uniqueUnservedWoodpeckerPositions
} from '../src/state/training.js';

// W3: tests for the pure exports in src/state/*.js that had no test.
// Nothing here needs a DOM, IndexedDB, localStorage or the network.

// --- appearance ------------------------------------------------------------

test('normalizeBoardAppearance falls back to the classic preset for empty input', () => {
  assert.deepEqual(normalizeBoardAppearance(), {
    preset: 'classic',
    ...BOARD_APPEARANCE_PRESETS.classic,
    pieceSet: 'cburnett'
  });
  assert.deepEqual(normalizeBoardAppearance(null), normalizeBoardAppearance({}));
});

test('normalizeBoardAppearance keeps a known preset and ignores an unknown one', () => {
  assert.equal(normalizeBoardAppearance({ preset: 'ocean' }).preset, 'ocean');
  assert.deepEqual(normalizeBoardAppearance({ preset: 'nope' }), normalizeBoardAppearance({}));
});

test('normalizeBoardAppearance keeps a known piece set and rejects an unknown one', () => {
  assert.ok(BOARD_PIECE_SETS.celtic);
  assert.equal(normalizeBoardAppearance({ pieceSet: 'celtic' }).pieceSet, 'celtic');
  assert.equal(normalizeBoardAppearance({ preset: 'ocean', pieceSet: 'merida' }).pieceSet, 'merida');
  assert.equal(normalizeBoardAppearance({ pieceSet: 'not-a-set' }).pieceSet, 'cburnett');
  assert.equal(normalizeBoardPieceSet('kiwen-suwi'), 'kiwen-suwi');
  assert.equal(normalizeBoardPieceSet('not-a-set'), 'cburnett');
});

test('normalizeBoardAppearance clamps custom shadow and rejects invalid colors', () => {
  const custom = normalizeBoardAppearance({
    preset: 'custom',
    lightSquare: 'not-a-color',
    darkSquare: '#123456',
    pieceShadow: 9
  });
  assert.equal(custom.preset, 'custom');
  assert.equal(custom.lightSquare, BOARD_APPEARANCE_PRESETS.classic.lightSquare);
  assert.equal(custom.darkSquare, '#123456');
  assert.equal(custom.pieceShadow, 4);
  assert.equal(custom.pieceSet, 'cburnett');

  assert.equal(normalizeBoardAppearance({ preset: 'custom', pieceShadow: -3 }).pieceShadow, 0);
  assert.equal(
    normalizeBoardAppearance({ preset: 'custom', pieceShadow: 'wide' }).pieceShadow,
    BOARD_APPEARANCE_PRESETS.classic.pieceShadow
  );
});

// --- coach handoff ---------------------------------------------------------

test('queueCoachQuestion hands a trimmed question over exactly once', () => {
  assert.equal(takeCoachQuestion(), null);
  queueCoachQuestion('   Why was my 12th move bad?  ');
  assert.equal(takeCoachQuestion().trim(), 'Why was my 12th move bad?');
  assert.equal(takeCoachQuestion(), null);

  queueCoachQuestion('kept');
  queueCoachQuestion('');
  assert.equal(takeCoachQuestion(), null, 'an empty question clears the queue instead of keeping the old one');

  queueCoachQuestion(42);
  assert.equal(takeCoachQuestion(), null, 'non-strings are ignored');
});

// --- library ---------------------------------------------------------------

test('pgnKey is stable across whitespace and newline differences', () => {
  const pgn = '1. e4 e5 2. Nf3 Nc6 *';
  assert.equal(pgnKey(pgn), pgnKey('1.  e4   e5 2. Nf3 Nc6\r\n*'));
  assert.equal(pgnKey(''), '');
  assert.equal(pgnKey(undefined), '');
});

test('pgnKey gives different keys to different move sequences', () => {
  assert.notEqual(pgnKey('1. e4 e5 *'), pgnKey('1. d4 d5 *'));
});

test('findSavedReview matches a source key or the same PGN', () => {
  const library = [{ id: 1, sourceKey: 'by-key' }, { id: 2, sourceKey: 'other', review: { pgn: '1. e4 e5 *' } }];
  assert.equal(findSavedReview(library, 'by-key')?.id, 1);
  assert.equal(findSavedReview(library, pgnKey('1. e4 e5 *'))?.id, 2);
  assert.equal(findSavedReview(library, 'missing'), undefined);
});

test('mergeReviewLibraries dedupes, keeps the first copy and sorts newest first', () => {
  const merged = mergeReviewLibraries(
    [{ id: 1, sourceKey: 'a' }, { id: 3, sourceKey: 'c' }],
    [{ id: 2, sourceKey: 'b' }, { id: 1, sourceKey: 'a', duplicate: true }]
  );
  assert.deepEqual(merged.map((item) => item.id), [3, 2, 1]);
  assert.equal(merged.find((item) => item.id === 1).duplicate, undefined);
});

test('mergeReviewLibraries preserves every review instead of silently trimming', () => {
  const many = Array.from({ length: 60 }, (_, index) => ({ id: index + 1, sourceKey: `k${index}` }));
  const merged = mergeReviewLibraries(many);
  assert.equal(merged.length, 60);
  assert.equal(merged[0].id, 60);
  assert.equal(merged[59].id, 1);

  const trimmed = trimLibrary(merged, 50);
  assert.equal(trimmed.length, 50);
  assert.equal(trimmed[49].id, 11);
  assert.equal(trimLibrary(merged, 0).length, 60);
  assert.equal(normalizeLibraryLimit(null), 100);
  assert.equal(normalizeLibraryLimit('0'), 0);
  assert.equal(normalizeLibraryLimit('75'), 75);
  assert.equal(normalizeLibraryLimit('9999'), 500);
});

test('nextReviewId stays unique when reviews finish in the same millisecond', () => {
  const first = nextReviewId([{ id: Date.now() + 10 }]);
  const second = nextReviewId([{ id: first }]);
  assert.ok(second > first);
});

// --- openings --------------------------------------------------------------

test('openingIntervalLabel singularises one hour and one day', () => {
  assert.equal(openingIntervalLabel(60 * 60 * 1000), '1 hour');
  assert.equal(openingIntervalLabel(4 * 60 * 60 * 1000), '4 hours');
  assert.equal(openingIntervalLabel(24 * 60 * 60 * 1000), '1 day');
  assert.equal(openingIntervalLabel(7 * 24 * 60 * 60 * 1000), '7 days');
});

test('openingCardKey prefers the opening id and falls back to name and variation', () => {
  assert.equal(openingCardKey({ id: 'london' }, 'w', 3), 'london:w:3');
  assert.equal(openingCardKey({ name: 'London', variation: 'Pyramid' }, 'b', 0), 'London-Pyramid:b:0');
});

test('playOpeningMove accepts a UCI move, a SAN move and a null move', () => {
  const position = new Chess();
  assert.equal(playOpeningMove(position, null), null);
  const byUci = playOpeningMove(position, { uci: 'e2e4' });
  assert.equal(byUci.san, 'e4');
  const bySan = playOpeningMove(position, { move: 'e5' });
  assert.equal(bySan.san, 'e5');
});

test('openingPositionAt starts at the opening FEN and advances by ply', () => {
  const opening = { moves: [{ uci: 'e2e4' }, { uci: 'e7e5' }] };
  assert.equal(openingPositionAt(opening, 0), START_FEN);
  assert.equal(openingPositionAt(opening, 1).split(' ')[1], 'b');
  assert.equal(openingPositionAt(opening, 2).split(' ')[1], 'w');
});

test('openingPositionAt prefers a recorded fenBefore and survives an illegal line', () => {
  assert.equal(openingPositionAt({ moves: [{ fenBefore: 'recorded-fen' }] }, 0), 'recorded-fen');
  const broken = { moves: [{ uci: 'e2e5' }, { uci: 'e7e5' }] };
  assert.equal(broken.moves.length, 2);
  assert.match(openingPositionAt(broken, 2), / w /, 'an illegal move stops the replay at the start position');
});

test('lichessStudyIdFromInput accepts an id or a Lichess study URL only', () => {
  assert.equal(lichessStudyIdFromInput('abcd1234'), 'abcd1234');
  assert.equal(lichessStudyIdFromInput('https://lichess.org/study/abcd1234/chapter1'), 'abcd1234');
  assert.equal(lichessStudyIdFromInput('  abcd1234  '), 'abcd1234');
  assert.equal(lichessStudyIdFromInput('https://example.org/study/abcd1234'), '');
  assert.equal(lichessStudyIdFromInput('short'), '');
  assert.equal(lichessStudyIdFromInput(undefined), '');
});

test('youtubeVideoId extracts ids from the supported YouTube URL shapes', () => {
  assert.equal(youtubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(youtubeVideoId('https://youtu.be/dQw4w9WgXcQ?t=10'), 'dQw4w9WgXcQ');
  assert.equal(youtubeVideoId('https://www.youtube.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(youtubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(youtubeVideoId('https://vimeo.com/dQw4w9WgXcQ'), '');
  assert.equal(youtubeVideoId('not a url'), '');
});

test('youtubeSearchUrl encodes the opening name into a YouTube search', () => {
  assert.equal(
    youtubeSearchUrl('London System & friends'),
    'https://www.youtube.com/results?search_query=London%20System%20%26%20friends%20chess%20opening%20lesson'
  );
});

// --- training --------------------------------------------------------------

test('trainingCandidates filters records by mode and derives puzzle fields', () => {
  const library = [{
    id: 7,
    title: 'Test game',
    sourceKey: 'game-7',
    review: {
      records: [
        { ply: 5, color: 'w', uci: 'e2e4', classification: { type: 'blunder', bestMoveUci: 'd2d4', beforeCp: 300 } },
        { ply: 6, color: 'b', uci: 'e7e5', classification: { type: 'good' } },
        { ply: 9, color: 'w', uci: 'g1f3', classification: { type: 'mistake' } }
      ]
    }
  }];

  const critical = trainingCandidates(library);
  assert.deepEqual(critical.map((item) => item.ply), [5, 9]);
  assert.equal(critical[0].puzzleKey, '7-5');
  assert.equal(critical[0].source, 'Test game');
  assert.equal(critical[0].answerUci, 'd2d4');

  const conversion = trainingCandidates(library, 'conversion');
  assert.equal(conversion.length, 0, 'no inaccuracy/miss records with a large advantage exist');

  library[0].review.records[1].classification = { type: 'miss', beforeCp: -400 };
  const conversionWithMiss = trainingCandidates(library, 'conversion');
  assert.deepEqual(conversionWithMiss.map((item) => item.ply), [6], 'Black converts a -400 (White) advantage');
  assert.equal(conversionWithMiss[0].answerUci, undefined);
});

test('uniqueUnservedWoodpeckerPositions drops served keys and repeats', () => {
  const positions = [
    { puzzleKey: 'a' },
    { puzzleKey: 'b' },
    { puzzleKey: 'a' },
    { puzzleKey: null },
    null
  ];
  const unique = uniqueUnservedWoodpeckerPositions(positions, new Set(['b']));
  assert.deepEqual(unique.map((item) => item.puzzleKey), ['a']);
  assert.equal(uniqueUnservedWoodpeckerPositions([], new Set()).length, 0);
});
