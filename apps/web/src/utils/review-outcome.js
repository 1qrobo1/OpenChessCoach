/**
 * Pure helper to determine the end-of-review outcome presentation (win, loss,
 * draw) from PGN headers, matched game metadata, and the reviewer's color.
 */
export function resolveReviewOutcome({ headers = {}, game = null, meColor = null, summaries = null } = {}) {
  const rawResult = String(headers?.Result || game?.result || '').trim();
  const whiteName = headers?.White || 'White';
  const blackName = headers?.Black || 'Black';
  const terminationRaw = String(game?.termination || headers?.Termination || '').trim();
  const cleanTermination = terminationRaw && terminationRaw.toLowerCase() !== 'normal'
    ? terminationRaw
    : '';

  let winnerColor = null;
  if (rawResult === '1-0') winnerColor = 'w';
  else if (rawResult === '0-1') winnerColor = 'b';
  else if (rawResult === '1/2-1/2') winnerColor = 'draw';
  else if (game?.outcome === 'draw') winnerColor = 'draw';
  else if (game?.outcome === 'win' && meColor) winnerColor = meColor;
  else if (game?.outcome === 'loss' && meColor) winnerColor = meColor === 'w' ? 'b' : 'w';

  if (!winnerColor) return null;

  let outcome = 'draw';
  let headline = 'Draw';
  if (winnerColor === 'draw') {
    outcome = 'draw';
    headline = 'Draw';
  } else if (meColor) {
    outcome = winnerColor === meColor ? 'win' : 'loss';
    headline = outcome === 'win' ? 'Victory' : 'Defeat';
  } else {
    outcome = 'win';
    headline = winnerColor === 'w' ? `${whiteName} wins` : `${blackName} wins`;
  }

  const subtitleParts = [];
  if (rawResult && rawResult !== '*') subtitleParts.push(rawResult);
  if (cleanTermination) subtitleParts.push(cleanTermination);
  else if (winnerColor === 'w') subtitleParts.push('White victorious');
  else if (winnerColor === 'b') subtitleParts.push('Black victorious');
  else subtitleParts.push('Game drawn');

  const whiteAcc = Number(summaries?.w?.accuracy);
  const blackAcc = Number(summaries?.b?.accuracy);
  const playerAcc = meColor === 'b' ? blackAcc : meColor === 'w' ? whiteAcc : (winnerColor === 'b' ? blackAcc : whiteAcc);
  const opponentAcc = meColor === 'b' ? whiteAcc : meColor === 'w' ? blackAcc : (winnerColor === 'b' ? whiteAcc : blackAcc);

  return {
    outcome,
    winnerColor,
    result: rawResult || (winnerColor === 'w' ? '1-0' : winnerColor === 'b' ? '0-1' : '1/2-1/2'),
    headline,
    subtitle: subtitleParts.join(' · '),
    playerAccuracy: Number.isFinite(playerAcc) ? Number(playerAcc.toFixed(1)) : null,
    opponentAccuracy: Number.isFinite(opponentAcc) ? Number(opponentAcc.toFixed(1)) : null
  };
}
