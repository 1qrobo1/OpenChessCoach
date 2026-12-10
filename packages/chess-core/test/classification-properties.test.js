// Seeded property tests for move classification (packages/chess-core).
//
// Six properties, 2,000 generated cases each. Every generator is driven by a
// fixed seed derived from MASTER_SEED; Math.random is never used. When a
// property is violated the test prints the master seed, the property seed,
// the failing case index, and the exact generated input, then stops.
//
// Per the task brief this file pins current production behavior: violated
// properties are reported with a minimal failing input; production code is
// never changed from here.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  BOOK_LINES,
  CLASSIFICATION_THRESHOLDS,
  OPENING_BOOK,
  classifyMove,
  expectedScore,
  isBookMove,
  normalizeSan
} = require('../src/index.js');

const CASES = 2000;
const MASTER_SEED = 20261026;

const KNOWN_TYPES = new Set([
  'book', 'only-move', 'miss', 'brilliant', 'great', 'best',
  'excellent', 'good', 'inaccuracy', 'mistake', 'blunder'
]);

// ---------------------------------------------------------------------------
// Deterministic PRNG (mulberry32) and the property runner
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRng(seed) {
  const next = mulberry32(seed);
  return {
    next,
    int: (max) => Math.floor(next() * max),
    rangeInt: (low, high) => low + Math.floor(next() * (high - low + 1)),
    pick: (items) => items[Math.floor(next() * items.length)],
    bool: () => next() < 0.5
  };
}

// Runs 2,000 generated cases through `check`; the first violation aborts the
// property and prints everything needed to reproduce it.
function runProperty(title, seed, generate, check) {
  const rng = makeRng(seed);
  for (let index = 0; index < CASES; index += 1) {
    const input = generate(rng);
    try {
      check(input, rng, index);
    } catch (error) {
      assert.fail(
        title + ' violated at case ' + index + '/' + CASES + '. ' +
        'Reproduce with MASTER_SEED=' + MASTER_SEED + ', property seed=' + seed + '. ' +
        'Minimal failing input: ' + JSON.stringify(input) + '. ' +
        'Detail: ' + (error && error.message)
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Fixtures (board pairs mirror the crafted tests in classification.test.js)
// ---------------------------------------------------------------------------

const W_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const B_FEN = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

// White Ka1 + Nd4 vs Black Kh8 + pawns g6/h7: Nxg6 gives a knight for a pawn
// through the hxg6 recapture; 12 legal moves for the side to move.
const SAC_FEN = '7k/7p/6p1/8/3N4/8/8/K7 w - - 0 1';
const SAC_AFTER_FEN = '7k/7p/6N1/8/8/8/8/K7 b - - 0 1';
// Exact color mirror of the fixture above (Black Ka8 + Nd5 vs White Kh1 +
// pawns g3/h2): Nxg3 gives a knight for a pawn through the hxg3 recapture.
const SAC_FEN_B = 'k7/8/8/3n4/8/6P1/7P/7K b - - 0 1';
const SAC_AFTER_FEN_B = 'k7/8/8/8/8/6n1/7P/7K w - - 0 1';

const QUIET_SANS = ['a3', 'b3', 'c3', 'd3', 'h3', 'g4']; // never a book first move
const NON_BOOK_FIRST_MOVES = ['a3', 'b3', 'c3', 'd3', 'e5', 'e6', 'f4', 'g4', 'h3', 'Na3', 'Nh3'];
const FILLER_SANS = ['a6', 'h6', 'c5', 'f5', 'a4', 'g6'];
const ANNOTATIONS = ['!', '?', '?!', '!?', '+', '#!', '??'];

const THEORY_LINES = [
  ...BOOK_LINES,
  ...OPENING_BOOK.map(([, moves]) => moves.split(/\s+/))
];

// ---------------------------------------------------------------------------
// Case realization: one color-neutral spec -> concrete record + evaluations
// ---------------------------------------------------------------------------

// Applies a spec in the given mover color with exactly the perspective flips
// production expects: rawCp is White-oriented (negated for Black); score
// strings are side-to-move relative (the FEN flip in normalizeScoreToWhite
// mirrors them); board pairs are swapped so both sides see the same shape.
function realize(spec, color) {
  const whiteToMove = color === 'w';
  const input = {
    color,
    mode: spec.mode,
    moverBefore: spec.moverBefore,
    moverAfter: spec.moverAfter,
    beforeScore: spec.beforeScore,
    afterScore: spec.afterScore,
    top: spec.top,
    alternatives: spec.alternatives,
    prevFen: whiteToMove ? W_FEN : B_FEN,
    fen: whiteToMove ? B_FEN : W_FEN,
    index: spec.index === undefined ? 0 : spec.index,
    records: spec.records,
    san: spec.san === undefined ? 'a3' : spec.san,
    uci: 'a2a3',
    afterReply: undefined
  };
  if (spec.kind === 'sac') {
    input.prevFen = whiteToMove ? SAC_FEN : SAC_FEN_B;
    input.fen = whiteToMove ? SAC_AFTER_FEN : SAC_AFTER_FEN_B;
    input.uci = whiteToMove ? 'd4g6' : 'd5g3';
    input.san = whiteToMove ? 'Nxg6' : 'Nxg3';
    if (spec.afterReply === 'sac') input.afterReply = whiteToMove ? 'h7g6' : 'h2g3';
    else if (spec.afterReply === 'none') input.afterReply = '(none)';
    else if (spec.afterReply === 'garbage') input.afterReply = 'zz9';
  } else if (spec.kind === 'book') {
    input.san = spec.records[spec.index].san;
  }
  return input;
}

// Builds the record + before/after evaluation pair and classifies.
function runCase(input, classify) {
  const classifyFn = classify || classifyMove;
  const flip = input.color === 'b' ? -1 : 1;
  const evalFor = (mode, moverCp, score) => (mode === 'string'
    ? { score }
    : { rawCp: flip * moverCp });
  const before = Object.assign(
    evalFor(input.mode, input.moverBefore, input.beforeScore),
    { bestMoveUci: input.top ? input.uci : 'z9z9' },
    input.alternatives && input.alternatives.length
      ? { alternatives: input.alternatives.map((moverCp, i) => ({
          bestMoveUci: 'y' + i + 'y' + i,
          rawCp: flip * moverCp
        })) }
      : {}
  );
  const after = Object.assign(
    evalFor(input.mode, input.moverAfter, input.afterScore),
    input.afterReply === undefined ? {} : { bestMoveUci: input.afterReply }
  );
  const record = {
    color: input.color,
    uci: input.uci,
    san: input.san,
    captured: false,
    prevFen: input.prevFen,
    fen: input.fen
  };
  const records = input.records === undefined ? [record] : input.records;
  return classifyFn(record, input.index, records, before, after);
}

// ---------------------------------------------------------------------------
// Generators (color-neutral specs)
// ---------------------------------------------------------------------------

function makeAlternatives(rng, center) {
  const alternatives = [];
  const count = rng.int(4); // 0..3 MultiPV alternatives
  for (let i = 0; i < count; i += 1) alternatives.push(center + rng.rangeInt(-150, 150));
  return alternatives;
}

function generateLadderSpec(rng) {
  const moverBefore = rng.rangeInt(-1500, 10500);
  return {
    kind: 'ladder',
    mode: 'raw',
    moverBefore,
    moverAfter: rng.rangeInt(-1500, 10500),
    top: rng.bool(),
    san: rng.pick(QUIET_SANS),
    alternatives: rng.bool() ? [] : makeAlternatives(rng, moverBefore)
  };
}

// Engine rawCp mate encodings on both sides of the sign, plus the string-path
// symmetric values, at many distances (including the deep-mate range where
// the two encodings disagree; both saturate the sigmoid and the cpl clamp).
function generateMateSpec(rng) {
  const mateMagnitude = () => rng.pick([
    10000 - 100 * rng.rangeInt(0, 30),
    -(10000 + 100 * rng.rangeInt(1, 30)),
    10000 + 100 * rng.rangeInt(1, 30),
    -(10000 - 100 * rng.rangeInt(1, 30))
  ]);
  const moverBefore = mateMagnitude();
  return {
    kind: 'mate',
    mode: 'raw',
    moverBefore,
    moverAfter: mateMagnitude(),
    top: rng.bool(),
    san: rng.pick(QUIET_SANS),
    alternatives: rng.bool() ? [] : makeAlternatives(rng, moverBefore)
  };
}

// Score-string evaluations (the normalizeScoreToWhite string path). The
// returned moverCp is the mover-perspective value the string carries for the
// side to move in the position the FEN pair gives (mover is always to move).
function buildStringEval(rng) {
  const kind = rng.pick(['decimal', 'mateWin', 'mateLose', 'mateZero']);
  if (kind === 'decimal') {
    const cp = rng.rangeInt(-2000, 2000);
    return { score: (cp >= 0 ? '+' : '-') + (Math.abs(cp) / 100).toFixed(2), moverCp: cp };
  }
  if (kind === 'mateWin') {
    const distance = rng.rangeInt(1, 30);
    return { score: '#M' + distance, moverCp: 10000 - 100 * distance };
  }
  if (kind === 'mateLose') {
    const distance = rng.rangeInt(1, 30);
    return { score: 'mate -' + distance, moverCp: -(10000 - 100 * distance) };
  }
  return { score: rng.pick(['#M0', 'mate 0', '#M-0', 'mate -0']), moverCp: -10000 };
}

function generateStringSpec(rng) {
  const before = buildStringEval(rng);
  const after = buildStringEval(rng);
  return {
    kind: 'string',
    mode: 'string',
    beforeScore: before.score,
    afterScore: after.score,
    moverBefore: before.moverCp,
    moverAfter: after.moverCp,
    top: rng.bool(),
    san: rng.pick(QUIET_SANS),
    alternatives: rng.bool() ? [] : makeAlternatives(rng, before.moverCp)
  };
}

// The immediate-sacrifice fixture family: the mover plays a knight-for-pawn
// sacrifice, the after search either names the recapture reply or fails.
function generateSacSpec(rng) {
  const moverBefore = rng.rangeInt(150, 3000);
  return {
    kind: 'sac',
    mode: 'raw',
    moverBefore,
    moverAfter: rng.rangeInt(-1000, 3000),
    top: rng.next() < 0.6,
    afterReply: rng.pick(['sac', 'sac', 'none', 'garbage', 'missing']),
    san: undefined,
    alternatives: rng.bool() ? [] : makeAlternatives(rng, moverBefore)
  };
}

// Book scenarios. `positive` matches a bundled theory-line prefix inside the
// book window; `cpl-bound` breaks only the cpl rule; `ply-bound` reaches
// ply >= 10; `wrong-move` leaves theory at ply 0; `annotation` decorates the
// classified SAN with characters normalizeSan must strip.
function generateBookSpec(rng) {
  const scenario = rng.pick(['positive', 'cpl-bound', 'ply-bound', 'wrong-move', 'annotation']);
  const line = rng.pick(THEORY_LINES);
  if (scenario === 'ply-bound') {
    const records = line.map((san) => ({ san }));
    while (records.length < 12) records.push({ san: rng.pick(FILLER_SANS) });
    return {
      kind: 'book', mode: 'raw', scenario,
      records, index: rng.rangeInt(10, 11),
      moverBefore: 100, moverAfter: 100, top: false, cpl: 0, alternatives: []
    };
  }
  const prefixLength = rng.rangeInt(1, line.length);
  const records = line.slice(0, prefixLength).map((san) => ({ san }));
  const index = prefixLength - 1;
  if (scenario === 'wrong-move') {
    records[0] = { san: rng.pick(NON_BOOK_FIRST_MOVES) };
    return {
      kind: 'book', mode: 'raw', scenario,
      records, index,
      moverBefore: 100, moverAfter: 100 - rng.rangeInt(0, 60),
      top: false, cpl: null, alternatives: []
    };
  }
  const cpl = scenario === 'cpl-bound' ? rng.rangeInt(21, 60) : rng.rangeInt(0, 20);
  if (scenario === 'annotation') {
    records[index] = { san: records[index].san + rng.pick(ANNOTATIONS) };
  }
  return {
    kind: 'book', mode: 'raw', scenario,
    records, index,
    moverBefore: 100, moverAfter: 100 - cpl,
    top: false, cpl, alternatives: []
  };
}

function generateMirrorSpec(rng) {
  const kind = rng.pick(['ladder', 'ladder', 'ladder', 'book', 'sac', 'mate', 'string', 'string']);
  if (kind === 'book') return generateBookSpec(rng);
  if (kind === 'sac') return generateSacSpec(rng);
  if (kind === 'mate') return generateMateSpec(rng);
  if (kind === 'string') return generateStringSpec(rng);
  return generateLadderSpec(rng);
}

// ---------------------------------------------------------------------------
// Property 1: White/Black mirror symmetry
// ---------------------------------------------------------------------------

test('property: White and Black mirror symmetry (2000 seeded cases)', () => {
  runProperty(
    'Mirror symmetry',
    MASTER_SEED + 1,
    generateMirrorSpec,
    (spec) => {
      const white = runCase(realize(spec, 'w'));
      const black = runCase(realize(spec, 'b'));
      assert.equal(black.type, white.type, 'type must not depend on mover color');
      assert.equal(black.centipawnLoss, white.centipawnLoss, 'cpl must not depend on mover color');
      assert.ok(Math.abs(black.loss - white.loss) < 1e-12, 'loss must not depend on mover color');
      assert.ok(Math.abs(black.winDrop - white.winDrop) < 1e-10, 'winDrop must not depend on mover color');
      assert.ok(Math.abs(black.accuracy - white.accuracy) < 1e-10, 'accuracy must not depend on mover color');
      assert.equal(black.beforeCp, -white.beforeCp, 'beforeCp is White-oriented and must negate');
      assert.equal(black.afterCp, -white.afterCp, 'afterCp is White-oriented and must negate');
      assert.equal(
        black.alternativeGapCp === undefined,
        white.alternativeGapCp === undefined,
        'alternativeGapCp presence must not depend on mover color'
      );
      if (white.alternativeGapCp !== undefined) {
        assert.equal(black.alternativeGapCp, white.alternativeGapCp, 'alternative gap must not depend on mover color');
      }
    }
  );
});

// ---------------------------------------------------------------------------
// Property 2: the ladder is monotonic in centipawn loss
// ---------------------------------------------------------------------------

test('property: the ladder is monotonic in centipawn loss (2000 seeded cases)', () => {
  const T = CLASSIFICATION_THRESHOLDS;
  const RANK = new Map([
    ['excellent', 0], ['good', 1], ['inaccuracy', 2], ['mistake', 3], ['blunder', 4]
  ]);
  // This property keeps material equal, and a Blunder now additionally needs a
  // measured material loss, so the equal-material ladder tops out at Mistake.
  // Material blunders are covered directly in classification.test.js.
  const expectedLadder = (cpl) => (cpl <= T.excellentCentipawnLoss ? 'excellent'
    : cpl <= T.goodCentipawnLoss ? 'good'
    : cpl <= T.inaccuracyCentipawnLoss ? 'inaccuracy'
    : 'mistake');
  runProperty(
    'Ladder monotonicity',
    MASTER_SEED + 2,
    (rng) => {
      // Below the winningSwing floor and the miss band so the pure ladder decides.
      const before = rng.rangeInt(0, T.blunderWinningPositionCp - 1);
      let low = rng.rangeInt(0, 1000);
      let high = rng.rangeInt(0, 1000);
      if (low > high) { const swap = low; low = high; high = swap; }
      while (low === high) high = rng.rangeInt(0, 1000);
      return {
        kind: 'ladder', mode: 'raw',
        before, low, high, color: rng.bool() ? 'w' : 'b',
        san: rng.pick(QUIET_SANS), top: false, alternatives: []
      };
    },
    (spec) => {
      const classifyAt = (cpl) => runCase(realize({
        kind: 'ladder', mode: 'raw',
        moverBefore: spec.before, moverAfter: spec.before - cpl,
        top: false, san: spec.san, alternatives: []
      }, spec.color));
      const low = classifyAt(spec.low);
      const high = classifyAt(spec.high);
      assert.ok(RANK.has(low.type), 'a quiet non-top move must land on the ladder, got ' + low.type);
      assert.ok(RANK.has(high.type), 'a quiet non-top move must land on the ladder, got ' + high.type);
      assert.ok(RANK.get(low.type) <= RANK.get(high.type),
        'more centipawn loss must never improve the label (cpl ' + spec.low + ' -> ' + low.type +
        ' vs cpl ' + spec.high + ' -> ' + high.type + ')');
      assert.equal(low.type, expectedLadder(spec.low), 'exact ladder label at cpl ' + spec.low);
      assert.equal(high.type, expectedLadder(spec.high), 'exact ladder label at cpl ' + spec.high);
      assert.equal(low.centipawnLoss, spec.low, 'cpl is recorded exactly');
      assert.equal(high.centipawnLoss, spec.high, 'cpl is recorded exactly');
    }
  );
});

// ---------------------------------------------------------------------------
// Property 3: determinism (same input, same output; fresh module too)
// ---------------------------------------------------------------------------

test('property: classification is deterministic (2000 seeded cases)', () => {
  const corePath = require.resolve('../src/index.js');
  runProperty(
    'Determinism',
    MASTER_SEED + 3,
    generateMirrorSpec,
    (spec, rng, index) => {
      const input = realize(spec, 'w');
      const first = runCase(input);
      const second = runCase(input);
      assert.deepStrictEqual(second, first, 'the same input must classify identically');
      if (index % 100 === 0) {
        delete require.cache[corePath];
        const fresh = runCase(input, require(corePath).classifyMove);
        assert.deepStrictEqual(fresh, first, 'a fresh module load must classify identically');
      }
    }
  );
});

// ---------------------------------------------------------------------------
// Property 4: extreme centipawn and mate scores never yield NaN or a throw
// ---------------------------------------------------------------------------

// Values far outside any real evaluation, including the whole mate encoding
// range and integers beyond 2^32 where naive arithmetic loses sign handling.
const EXTREME_RAW_CPS = [
  1e9, -1e9, 1e15, -1e15, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER,
  10000, -10000, 9900, -10300, 2 ** 32, -(2 ** 32)
];

function generateExtremeSpec(rng) {
  if (rng.bool()) {
    return {
      kind: 'ladder', mode: 'raw',
      moverBefore: rng.pick(EXTREME_RAW_CPS),
      moverAfter: rng.pick(EXTREME_RAW_CPS),
      top: rng.bool(),
      san: rng.pick(QUIET_SANS),
      alternatives: rng.bool() ? [] : makeAlternatives(rng, 0)
    };
  }
  const mateScore = () => rng.pick([
    '#M' + rng.rangeInt(1, 60),
    'mate -' + rng.rangeInt(1, 60),
    '#M0', 'mate 0', '#M-0', 'mate -0'
  ]);
  return {
    kind: 'string', mode: 'string',
    beforeScore: mateScore(),
    afterScore: mateScore(),
    top: rng.bool(),
    san: rng.pick(QUIET_SANS),
    alternatives: rng.bool() ? [] : makeAlternatives(rng, 0)
  };
}

test('property: extreme cp and mate scores never yield NaN (2000 seeded cases)', () => {
  runProperty(
    'No NaN on extreme scores',
    MASTER_SEED + 4,
    generateExtremeSpec,
    (spec) => {
      const result = runCase(realize(spec, 'w'));
      assert.ok(KNOWN_TYPES.has(result.type), 'unknown type ' + result.type);
      for (const field of ['loss', 'winDrop', 'centipawnLoss', 'accuracy', 'beforeCp', 'afterCp']) {
        assert.ok(Number.isFinite(result[field]), field + ' must be finite, got ' + result[field]);
      }
      assert.ok(result.loss >= 0 && result.loss <= 1 + 1e-9, 'loss must stay in [0, 1], got ' + result.loss);
      assert.ok(result.winDrop >= 0 && result.winDrop <= 100 + 1e-6, 'winDrop must stay in [0, 100], got ' + result.winDrop);
      assert.ok(result.centipawnLoss >= 0 && result.centipawnLoss <= 1000, 'cpl must stay clamped, got ' + result.centipawnLoss);
      assert.ok(result.accuracy >= 0 && result.accuracy <= 100, 'accuracy must stay in [0, 100], got ' + result.accuracy);
      if (result.alternativeGapCp !== undefined) {
        assert.ok(Number.isFinite(result.alternativeGapCp), 'alternative gap must be finite, got ' + result.alternativeGapCp);
      }
    }
  );
});

// ---------------------------------------------------------------------------
// Property 5: miss and brilliant are mutually exclusive labels
// ---------------------------------------------------------------------------

// A decisive advantage was available (>= 95% win for the mover under the top
// line) and the played move was not it, collapsing the win% below 60%.
function generateMissSpec(rng) {
  return {
    kind: 'ladder', mode: 'raw',
    moverBefore: rng.rangeInt(900, 5000),
    moverAfter: rng.rangeInt(-2000, 50),
    top: false,
    san: rng.pick(QUIET_SANS),
    alternatives: []
  };
}

// The engine's top move is a knight-for-pawn sacrifice through the opponent's
// recapture that still leaves the mover clearly winning (>= 70% win).
function generateBrilliantSpec(rng) {
  const moverBefore = rng.rangeInt(350, 500);
  return {
    kind: 'sac', mode: 'raw',
    moverBefore,
    moverAfter: rng.rangeInt(300, 500),
    top: true,
    afterReply: 'sac',
    // Three MultiPV lines including the top move; gaps stay below the 100cp
    // only-move gate so the Brilliant branch is actually reached.
    alternatives: [moverBefore - 20, moverBefore - 40, moverBefore - 60]
  };
}

test('property: miss and brilliant never label the same move (2000 seeded cases)', () => {
  runProperty(
    'Miss/Brilliant exclusivity',
    MASTER_SEED + 5,
    (rng) => (rng.bool() ? generateMissSpec(rng) : generateBrilliantSpec(rng)),
    (spec) => {
      const result = runCase(realize(spec, 'w'));
      if (spec.top === false) {
        assert.equal(result.type, 'miss', 'a non-top decisive collapse must be a miss, got ' + result.type);
        assert.notEqual(result.type, 'brilliant', 'a miss must never also be brilliant');
      } else {
        assert.equal(result.type, 'brilliant', 'a winning top-move sacrifice must be brilliant, got ' + result.type);
        assert.notEqual(result.type, 'miss', 'a brilliant move must never also be a miss');
      }
      assert.notEqual(result.type, 'book', 'a miss/brilliant case must not be classified as book');
    }
  );
});

// ---------------------------------------------------------------------------
// Property 6: book classification follows the documented book rule
// ---------------------------------------------------------------------------

function matchesKnownTheory(records, index) {
  const played = records.slice(0, index + 1).map((record) => normalizeSan(record.san));
  const theory = [
    ...BOOK_LINES,
    ...OPENING_BOOK.map(([, moves]) => moves.split(/\s+/))
  ];
  return theory.some((line) => line.length >= played.length &&
    line.slice(0, played.length).every((move, moveIndex) => move === played[moveIndex]));
}

test('property: book classification follows the documented book rule (2000 seeded cases)', () => {
  const T = CLASSIFICATION_THRESHOLDS;
  runProperty(
    'Book rules',
    MASTER_SEED + 6,
    generateBookSpec,
    (spec) => {
      const input = realize(spec, 'w');
      const result = runCase(input);
      const inWindow = input.index < T.bookMaxPly;
      const cheapEnough = result.centipawnLoss <= T.bookMaxCentipawnLoss;
      const inTheory = matchesKnownTheory(input.records, input.index);
      const expectedBook = inWindow && cheapEnough && inTheory;
      assert.equal(result.type === 'book', expectedBook,
        'book must follow ply/cpl/theory rules (index ' + input.index + ', cpl ' +
        result.centipawnLoss + ', theory ' + inTheory + '), got ' + result.type);
      assert.ok(KNOWN_TYPES.has(result.type), 'unknown type ' + result.type);
      if (result.type === 'book') {
        assert.ok(result.centipawnLoss <= T.bookMaxCentipawnLoss, 'a book move must be within the cpl bound');
      }
    }
  );
});
