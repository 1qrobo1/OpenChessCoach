// Pure helpers for AI-gated "Explain more with AI" prompts and availability checks.
// Enforces a strict, unambiguous divide between AI-enabled and AI-disabled modes.

/**
 * Returns true ONLY when AI is explicitly enabled and Coach Chat is turned on.
 */
export function isAiExplainAvailable(aiSettings) {
  return Boolean(aiSettings && aiSettings.enabled === true && aiSettings.features?.coachChat === true);
}

/**
 * Builds a grounded prompt for Game Insights AI deep-dive explanations.
 */
export function buildInsightsAiPrompt(review, insights, focusColor = 'w') {
  const headers = review?.headers || {};
  const sideLabel = focusColor === 'b' ? 'Black' : 'White';
  const playerName = focusColor === 'b' ? (headers.Black || 'Black') : (headers.White || 'White');
  const opponentName = focusColor === 'b' ? (headers.White || 'White') : (headers.Black || 'Black');
  const acc = focusColor === 'b'
    ? insights?.accuracyChart?.blackAccuracy
    : insights?.accuracyChart?.whiteAccuracy;
  const allPrinciples = [
    ...(insights?.principles?.opening || []),
    ...(insights?.principles?.middlegame || [])
  ];
  const weakestPrinciple = [...allPrinciples].sort((a, b) => (a.score ?? 0) - (b.score ?? 0))[0];
  const strongestPrinciple = [...allPrinciples].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];

  const parts = [
    `Give me a concise coaching deep-dive on my game as ${sideLabel} (${playerName} vs ${opponentName}).`,
    Number.isFinite(acc) ? `My overall accuracy was ${acc.toFixed(1)}% with an average win chance of ${insights?.winChance ?? 50}%.` : '',
    insights?.coachVerdict ? `Deterministic summary: "${insights.coachVerdict}"` : '',
    weakestPrinciple ? `My lowest-scoring principle was "${weakestPrinciple.label}" (score ${weakestPrinciple.score}).` : '',
    strongestPrinciple ? `My strongest principle was "${strongestPrinciple.label}" (score ${strongestPrinciple.score}).` : '',
    'Explain what concrete habits to fix next and verify any candidate moves with Stockfish.'
  ].filter(Boolean);

  return parts.join(' ');
}

/**
 * Builds a grounded prompt for a single Key Moment AI explanation.
 */
export function buildKeyMomentAiPrompt(record, review, deterministicComment = '') {
  if (!record) return 'Explain the most critical turning point in this game.';
  const moveText = `${record.moveNumber || ''}${record.color === 'w' ? '.' : '...'} ${record.san || ''}`.trim();
  const type = record.classification?.type || 'key move';
  const best = record.bestMove?.san || record.engineBefore?.bestMoveSan || '';
  const winDrop = Number(record.classification?.winDrop);
  const fen = record.prevFen || record.fen || '';
  const parts = [
    `Explain the key moment on move ${moveText} (classified as ${type}).`,
    Number.isFinite(winDrop) && winDrop > 0 ? `It shifted win chance by ${winDrop.toFixed(1)} percentage points.` : '',
    best ? `Engine preferred ${best}.` : '',
    deterministicComment ? `Deterministic note: "${deterministicComment}"` : '',
    fen ? `Position before the move (FEN): ${fen}.` : '',
    'Explain the concrete tactical and positional reasons why the played move failed or succeeded, and verify the best line with Stockfish.'
  ].filter(Boolean);

  return parts.join(' ');
}
