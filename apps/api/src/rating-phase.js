const LOW_TENSION_RULE = Object.freeze({
  firstMove: 20,
  windowMoves: 8,
  maxMeanCpl: 15,
  minObservationsPerSide: 6
});

function detectLowTensionRanges(perMoveCpl, rule = LOW_TENSION_RULE) {
  const movesByColor = { w: new Map(), b: new Map() };
  for (const move of perMoveCpl) {
    if (move.isBook || !Number.isFinite(Number(move.centipawnLoss)) || !movesByColor[move.color]) continue;
    const moveNumber = Number(move.moveNumber);
    if (!Number.isInteger(moveNumber) || moveNumber < 1) continue;
    movesByColor[move.color].set(moveNumber, Number(move.centipawnLoss));
  }

  const maxMove = Math.max(0, ...Object.values(movesByColor).flatMap((moves) => [...moves.keys()]));
  const qualifyingWindows = [];
  for (let start = rule.firstMove; start <= maxMove - rule.windowMoves + 1; start += 1) {
    const sideMeans = {};
    let qualifies = true;
    for (const color of ['w', 'b']) {
      const observations = [];
      for (let moveNumber = start; moveNumber < start + rule.windowMoves; moveNumber += 1) {
        const cpl = movesByColor[color].get(moveNumber);
        if (cpl !== undefined) observations.push(cpl);
      }
      if (observations.length < rule.minObservationsPerSide) {
        qualifies = false;
        break;
      }
      sideMeans[color] = observations.reduce((sum, cpl) => sum + cpl, 0) / observations.length;
      if (sideMeans[color] > rule.maxMeanCpl) qualifies = false;
    }
    if (qualifies) qualifyingWindows.push({ start, end: start + rule.windowMoves - 1 });
  }

  const ranges = [];
  for (const window of qualifyingWindows) {
    const previous = ranges[ranges.length - 1];
    if (previous && window.start <= previous.end + 1) {
      previous.end = Math.max(previous.end, window.end);
      previous.windows += 1;
    } else {
      ranges.push({ start: window.start, end: window.end, windows: 1 });
    }
  }
  return { ranges, qualifyingWindowCount: qualifyingWindows.length };
}

function summarizePhaseCpl(perMoveCpl, rule = LOW_TENSION_RULE) {
  const { ranges, qualifyingWindowCount } = detectLowTensionRanges(perMoveCpl, rule);
  const isExcludedMove = (moveNumber) => ranges.some((range) => moveNumber >= range.start && moveNumber <= range.end);
  const players = {};
  for (const color of ['w', 'b']) {
    const moves = perMoveCpl.filter((move) => move.color === color && !move.isBook && Number.isFinite(Number(move.centipawnLoss)));
    const retained = moves.filter((move) => !isExcludedMove(Number(move.moveNumber)));
    players[color] = {
      averageCpl: retained.length
        ? Number((retained.reduce((sum, move) => sum + Number(move.centipawnLoss), 0) / retained.length).toFixed(1))
        : null,
      totalMoves: moves.length,
      retainedMoves: retained.length,
      excludedMoves: moves.length - retained.length
    };
  }
  return { ranges, qualifyingWindowCount, players };
}

module.exports = { LOW_TENSION_RULE, detectLowTensionRanges, summarizePhaseCpl };
