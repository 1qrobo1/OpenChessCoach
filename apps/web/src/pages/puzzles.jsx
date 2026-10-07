import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  analyzePosition, fetchPublicPuzzles, requestCoachHint,
  requestMoveExplanation, streamAnalysis
} from '../api/client.js';
import {
  readCoachConfig, readServedWoodpeckerKeys, readWoodpeckerPool,
  saveServedWoodpeckerKeys, saveWoodpeckerPool
} from '../state/library.js';
import { normalizePublicWoodpeckerPuzzles, trainingCandidates, uniqueUnservedWoodpeckerPositions } from '../state/training.js';
import { playPuzzleResultFeedback } from '../utils/audio.js';
import { expectedScoreForColor, sanForUci } from '../utils/chess.js';
import { Board } from '../components/Board.jsx';
import { Target, Trophy } from 'lucide-react';

export function PuzzleTrainingPage({ mode, library, progress, aiSettings, onAIFeatureRequest, onOpenSettings, onAttempt, onWoodpeckerCycle, onReview }) {
  const [publicPool, setPublicPool] = useState(() => {
    const saved = readWoodpeckerPool();
    return mode === 'woodpecker' ? uniqueUnservedWoodpeckerPositions(saved, readServedWoodpeckerKeys(progress)) : saved;
  });
  const [publicPoolStatus, setPublicPoolStatus] = useState('');
  const [poolLoading, setPoolLoading] = useState(false);
  const [poolRefresh, setPoolRefresh] = useState(0);
  const requestedPoolRefresh = useRef(0);
  const servedWoodpeckerKeys = useRef(readServedWoodpeckerKeys(progress));
  const candidates = useMemo(() => {
    const positions = mode === 'puzzles' || mode === 'woodpecker'
      ? [...publicPool]
      : trainingCandidates(library, mode === 'conversion' ? 'conversion' : mode === 'shield' ? 'critical' : 'critical');
    if (mode === 'shield') {
      const choices = positions.filter((candidate) => candidate.answerUci && candidate.uci !== candidate.answerUci);
      for (let i = choices.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [choices[i], choices[j]] = [choices[j], choices[i]];
      }
      return choices;
    }
    if (mode === 'puzzles') return positions;
    return positions;
  }, [library, mode, publicPool]);
  useEffect(() => {
    if (mode !== 'puzzles' && mode !== 'woodpecker') return undefined;
    const refreshing = poolRefresh !== requestedPoolRefresh.current;
    if (publicPool.length && !refreshing) {
      setPublicPoolStatus(`Using ${publicPool.length} saved public-game positions.`);
      return undefined;
    }
    requestedPoolRefresh.current = poolRefresh;
    const controller = new AbortController();
    setPoolLoading(true);
    setPublicPoolStatus(refreshing ? 'Fetching a fresh public puzzle set…' : 'Loading public Lichess puzzles…');
    fetchPublicPuzzles(24, { signal: controller.signal })
      .then(async (data) => {
        const normalized = normalizePublicWoodpeckerPuzzles(data.puzzles);
        const positions = mode === 'woodpecker'
          ? uniqueUnservedWoodpeckerPositions(normalized, servedWoodpeckerKeys.current)
          : normalized;
        if (!positions.length) throw new Error(mode === 'woodpecker'
          ? 'Lichess returned no new puzzles that have not already been served. Try again for another random set.'
          : 'No playable positions were found in the public puzzle set');
        for (let i = positions.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          [positions[i], positions[j]] = [positions[j], positions[i]];
        }
        saveWoodpeckerPool(positions);
        setPublicPool(positions);
        setPublicPoolStatus(mode === 'woodpecker'
          ? `Loaded ${positions.length} fresh positions; previously served puzzles are skipped.`
          : `Loaded ${positions.length} public positions from Lichess games.`);
      })
      .catch((error) => {
        if (error.name !== 'AbortError') setPublicPoolStatus(publicPool.length ? `Refresh failed; using saved positions. ${error.message}` : error.message);
      })
      .finally(() => { if (!controller.signal.aborted) setPoolLoading(false); });
    return () => { controller.abort(); setPoolLoading(false); };
  }, [mode, poolRefresh]);
  const labels = { puzzles: ['Puzzles', 'Solve random tactics positions from public Lichess games.'], woodpecker: ['Woodpecker', 'Train across five fresh rounds of public-game tactics; each puzzle is served only once.'], shield: ['Blunder Shield', 'Choose a safe move. The engine checks whether a tempting alternative drops the evaluation.'], training: ['Blunder Fix', 'Replay your own critical mistakes and find the engine’s recommended improvement.'], conversion: ['Conversion Trainer', 'Practice holding onto an advantage in positions from your games.'] };
  const [index, setIndex] = useState(0);
  const [cycle, setCycle] = useState(progress.woodpeckerCycle || 1);
  const [feedback, setFeedback] = useState('');
  const [ratingGain, setRatingGain] = useState(0);
  const [hint, setHint] = useState('');
  const [hintVisible, setHintVisible] = useState(false);
  const [hintLoading, setHintLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [conversionError, setConversionError] = useState('');
  const [cycleComplete, setCycleComplete] = useState(mode === 'woodpecker' && Boolean(progress.woodpeckerComplete));
  const [analysisPosition, setAnalysisPosition] = useState(null);
  const [analysisEvaluation, setAnalysisEvaluation] = useState(null);
  const [analysisMoves, setAnalysisMoves] = useState([]);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState('');
  const [explanation, setExplanation] = useState('');
  const [explanationLoading, setExplanationLoading] = useState(false);
  const [analysisTimeline, setAnalysisTimeline] = useState(null);
  const [boardRevision, setBoardRevision] = useState(0);
  const analysisRequestId = useRef(0);
  const analysisController = useRef(null);
  const conversionRequestId = useRef(0);
  const conversionAttempt = useRef(null);
  const explanationRequestId = useRef(0);
  const startedAt = useRef(Date.now());
  const current = candidates[index];
  const currentKey = current?.puzzleKey;
  const bestMoveLabel = sanForUci(current?.prevFen, current?.answerUci) || current?.classification?.bestMove || current?.answerUci;
  const shieldFlip = useMemo(() => Math.random() < 0.5, [currentKey]);
  const shieldChoices = current ? [
    { kind: 'blunder', san: current.san },
    { kind: 'good', san: bestMoveLabel }
  ].sort((a, b) => (a.kind === 'blunder' ? Number(shieldFlip) : Number(!shieldFlip)) - (b.kind === 'blunder' ? Number(shieldFlip) : Number(!shieldFlip))) : [];
  const alreadySolved = Boolean(currentKey && progress.solved?.[currentKey]);
  const woodpeckerTimes = (progress.solveTimes || []).filter((item) => item.mode === 'woodpecker').slice(-5);
  const average = woodpeckerTimes.length ? woodpeckerTimes.reduce((sum, item) => sum + item.seconds, 0) / woodpeckerTimes.length : 0;
  const hintRequestId = useRef(0);
  useEffect(() => {
    if (mode === 'woodpecker' && currentKey && !servedWoodpeckerKeys.current.has(currentKey)) {
      servedWoodpeckerKeys.current.add(currentKey);
      saveServedWoodpeckerKeys(servedWoodpeckerKeys.current);
    }
  }, [mode, currentKey]);
  useEffect(() => {
    hintRequestId.current += 1;
    analysisRequestId.current += 1;
    analysisController.current?.abort();
    analysisController.current = null;
    explanationRequestId.current += 1;
    startedAt.current = Date.now();
    conversionRequestId.current += 1;
    conversionAttempt.current = null;
    setFeedback(''); setRatingGain(0); setHint(''); setHintVisible(false); setHintLoading(false); setChecking(false); setConversionError('');
    setAnalysisPosition(null); setAnalysisEvaluation(null); setAnalysisMoves([]); setAnalysisLoading(false); setAnalysisError('');
    setExplanation(''); setExplanationLoading(false); setAnalysisTimeline(null);
  }, [currentKey, index]);
  const requestHint = async () => {
    if (!current || hintLoading) return;
    const requestId = ++hintRequestId.current;
    setHintLoading(true);
    try {
      const coach = readCoachConfig();
      const data = await requestCoachHint({ coach, fen: current.prevFen, color: current.color });
      if (requestId !== hintRequestId.current) return;
      setHint(data.hint || 'Look for the piece with the most active options.');
      setHintVisible(true);
    } catch (error) {
      if (requestId !== hintRequestId.current) return;
      setHint(`OpenCoach is unavailable: ${error.message}`);
      setHintVisible(true);
    } finally { if (requestId === hintRequestId.current) setHintLoading(false); }
  };
  const evaluateAnalysisPosition = async (fen) => {
    analysisController.current?.abort();
    const controller = new AbortController();
    analysisController.current = controller;
    const requestId = ++analysisRequestId.current;
    setAnalysisLoading(true);
    setAnalysisError('');
    setAnalysisEvaluation(null);
    const receiveEvent = (event, data) => {
      if (requestId === analysisRequestId.current) setAnalysisEvaluation(data);
    };
    try {
      await streamAnalysis(fen, { depth: 20, signal: controller.signal, onEvent: receiveEvent });
    } catch (error) {
      if (error.name !== 'AbortError' && requestId === analysisRequestId.current) setAnalysisError(error.message);
    } finally {
      if (requestId === analysisRequestId.current) {
        setAnalysisLoading(false);
        if (analysisController.current === controller) analysisController.current = null;
      }
    }
  };
  const beginSolutionAnalysis = (fen, san, move) => {
    setAnalysisPosition({ puzzleKey: currentKey, fen });
    setAnalysisMoves([san]);
    setAnalysisEvaluation(null);
    setExplanation('');
    if (move) setAnalysisTimeline({ puzzleKey: currentKey, move: { id: `${Date.now()}-${move.from}-${move.to}`, from: move.from, to: move.to } });
    evaluateAnalysisPosition(fen);
  };
  const explainSolution = async () => {
    if (!current || explanationLoading) return;
    const requestId = ++explanationRequestId.current;
    setExplanationLoading(true);
    setExplanation('');
    try {
      const coach = readCoachConfig();
      const data = await requestMoveExplanation({ coach, fen: current.prevFen, moveUci: current.answerUci, depth: 12 });
      if (requestId === explanationRequestId.current) setExplanation(data.explanation || 'OpenCoach could not produce an explanation.');
    } catch (error) { if (requestId === explanationRequestId.current) setExplanation(`OpenCoach is unavailable: ${error.message}`); }
    finally { if (requestId === explanationRequestId.current) setExplanationLoading(false); }
  };
  const exploreMove = (move, fen) => {
    setAnalysisPosition({ puzzleKey: currentKey, fen });
    setAnalysisMoves((moves) => [...moves.slice(-11), move.san]);
    evaluateAnalysisPosition(fen);
  };
  const complete = (candidate, safe = true) => {
    const elapsed = Math.max(1, Math.round((Date.now() - startedAt.current) / 1000));
    playPuzzleResultFeedback(safe);

    setRatingGain(safe && !progress.solved?.[candidate.puzzleKey] ? 12 : 0);
    onAttempt(candidate, safe, elapsed, mode);
    setFeedback(safe ? 'correct' : 'incorrect');
    setChecking(false);
  };
  const checkConversionMove = async (attempt = conversionAttempt.current) => {
    if (!current || !attempt || attempt.puzzleKey !== currentKey || checking) return;
    const requestId = ++conversionRequestId.current;
    setChecking(true);
    setConversionError('');
    try {
      const position = new Chess(attempt.nextFen);
      const isWinningCheckmate = position.isCheckmate() && position.turn() !== current.color;
      let accepted = isWinningCheckmate;
      if (!isWinningCheckmate) {
        const data = await analyzePosition(attempt.nextFen, { depth: 18, fallback: 'Stockfish could not evaluate that move.' });
        const baselineCp = Number(current.classification?.beforeCp);
        const resultingCp = Number(data.rawCp);
        if (!Number.isFinite(baselineCp) || !Number.isFinite(resultingCp)) throw new Error('Stockfish returned an incomplete evaluation. Please try again.');
        const expectedLoss = Math.max(0, expectedScoreForColor(baselineCp, current.color) - expectedScoreForColor(resultingCp, current.color));
        accepted = expectedLoss <= 0.05;
      }
      if (requestId !== conversionRequestId.current || attempt.puzzleKey !== currentKey) return;
      conversionAttempt.current = null;
      if (accepted) {
        complete(current);
        beginSolutionAnalysis(attempt.nextFen, attempt.move.san, attempt.move);
      } else {
        playPuzzleResultFeedback(false);
        onAttempt(current, false, 0);
        setFeedback('incorrect');
      }
    } catch (error) {
      if (requestId === conversionRequestId.current && attempt.puzzleKey === currentKey) setConversionError(error.message || 'Could not check this move. Try again.');
    } finally {
      if (requestId === conversionRequestId.current) setChecking(false);
    }
  };
  const submit = (move, nextFen) => {
    if (!current || feedback || checking) return;
    if (mode === 'conversion') {
      conversionAttempt.current = { puzzleKey: currentKey, move, nextFen };
      checkConversionMove(conversionAttempt.current);
      return;
    }
    const matches = move.lan === current.answerUci || move.san === current.classification?.bestMove;
    if (matches) { complete(current); beginSolutionAnalysis(nextFen, move.san, move); return; }
    playPuzzleResultFeedback(false);
    onAttempt(current, false, 0);
    setFeedback(mode === 'shield' ? 'unsafe' : 'incorrect');
  };
  const chooseShieldMove = (kind) => {
    if (!current || feedback || checking) return;
    if (kind === 'good') {
      const position = new Chess(current.prevFen);
      const move = position.move({ from: current.answerUci.slice(0, 2), to: current.answerUci.slice(2, 4), ...(current.answerUci[4] ? { promotion: current.answerUci[4] } : {}) });
      complete(current);
      if (move) beginSolutionAnalysis(position.fen(), move.san, move);
    } else { playPuzzleResultFeedback(false); onAttempt(current, false, 0); setFeedback('unsafe'); }
  };
  const nextPosition = () => {
    if (mode === 'woodpecker' && index >= candidates.length - 1) {
      if (cycle >= 5) {
        setCycleComplete(true); onWoodpeckerCycle(5, true); return;
      }
      setCycle((value) => value + 1);
      onWoodpeckerCycle(cycle + 1, false);
      setPublicPool([]);
      setIndex(0);
      setPoolRefresh((value) => value + 1);
    } else {
      setIndex((value) => (value + 1) % candidates.length);
    }
    setFeedback(''); setHint(''); setHintVisible(false);
  };
  const restartCycle = () => {
    setIndex(0); setCycle(1); setCycleComplete(false); setFeedback(''); setHint(''); setHintVisible(false);
    if (mode === 'woodpecker') { setPublicPool([]); setPoolRefresh((value) => value + 1); }
    onWoodpeckerCycle(1, false);
  };
  const refreshPublicPositions = () => {
    setIndex(0); setFeedback(''); setHint(''); setHintVisible(false);
    if (mode === 'woodpecker') { setCycle(1); setCycleComplete(false); setPublicPool([]); onWoodpeckerCycle(1, false); }
    setPoolRefresh((value) => value + 1);
  };
  const positionLabel = current ? mode === 'puzzles' || mode === 'woodpecker' ? `Position ${index + 1}` : `${current.moveNumber}${current.color === 'w' ? '.' : '...'} ${current.san}` : '';
  const pageTitle = mode === 'puzzles' ? 'One-Move Tactics' : labels[mode]?.[0] || 'Training';
  const times = woodpeckerTimes;
  return <div className="page"><section className="hero training-hero"><div><span className="eyebrow">Training workspace · {mode === 'woodpecker' ? `Cycle ${cycle} / 5` : mode === 'puzzles' ? 'Public Lichess positions' : 'Personalized from your games'}</span><h2>{pageTitle}.</h2><p>{labels[mode][1]}</p></div>{mode === 'puzzles' ? <div className="puzzle-rating"><Trophy size={18} /><strong>{progress.rating}</strong><span>rating · {candidates.filter((candidate) => progress.solved?.[candidate.puzzleKey]).length}/{candidates.length} in this set</span><span className="public-puzzle-status" role="status">{publicPoolStatus}</span><button className="ghost compact" disabled={poolLoading} onClick={refreshPublicPositions}>{poolLoading ? 'Loading…' : 'New random set'}</button></div> : <Target size={40} />}</section>{mode === 'woodpecker' && <section className="panel woodpecker-summary"><div><strong>Average solve</strong><span>{average ? `${average.toFixed(1)}s` : '—'}</span></div><div className="solve-bars">{times.map((item, itemIndex) => <i key={`${item.at}-${itemIndex}`} style={{ height: `${Math.min(100, Math.max(18, 100 - item.seconds * 4))}%` }} title={`${item.seconds}s`} />)}</div><span>{times.map((item) => `${item.seconds}s`).join(' · ') || 'Solve times will appear here'}</span><span className="woodpecker-status" role="status">{publicPoolStatus}</span><button className="secondary compact" disabled={poolLoading} onClick={refreshPublicPositions}>{poolLoading ? 'Loading positions…' : 'Refresh public positions'}</button></section>}{current && !cycleComplete ? <section className="panel puzzle-session" key={`${current.puzzleKey}-${index}-${cycle}`}><div className="puzzle-session-head"><div><span className="eyebrow">{mode === 'puzzles' ? 'Lichess · Random tactics' : mode === 'woodpecker' ? 'Public game · Critical position' : mode === 'shield' ? `${current.color === 'w' ? 'White' : 'Black'} to play · Find the safe move` : 'Your game · Critical position'}</span><h3>{mode === 'shield' ? 'Two moves. One may be a trap.' : positionLabel}</h3></div><span className={`label ${mode === 'shield' ? '' : current.classification?.type || ''}`}>{mode === 'shield' ? 'decision' : current.classification?.type || 'tactic'}</span></div><div className="training-meta"><span>Position {index + 1} of {candidates.length}{mode === 'woodpecker' ? ` · Cycle ${cycle}/5` : ''}</span><span>From {current.source}</span></div><div className="puzzle-content"><div className={`training-board ${mode === 'shield' ? 'shield-board' : ''}`}><Board key={`${current.puzzleKey}-${index}-${boardRevision}`} fen={analysisPosition?.puzzleKey === currentKey ? analysisPosition.fen : current.prevFen} timelineMove={analysisTimeline?.puzzleKey === currentKey ? analysisTimeline.move : null} bestMove={feedback === 'correct' ? analysisEvaluation?.bestMoveUci : null} onMove={poolLoading || checking || (feedback && feedback !== 'correct') || (mode === 'shield' && feedback !== 'correct') ? undefined : feedback === 'correct' ? exploreMove : submit} /></div><aside className="puzzle-coach"><span className="eyebrow">Coach · {current.color === 'w' ? 'White' : 'Black'} to move</span><p>{feedback === 'correct' ? mode === 'conversion' ? `Good move — you kept your advantage. The engine’s top recommendation is ${bestMoveLabel}. This position came from ${current.source}.` : `Exactly. The engine’s recommended move is ${bestMoveLabel}. This position came from ${current.source}.` : feedback === 'unsafe' ? 'That choice was not the engine’s recommended move in this reviewed position. Compare the candidate moves and try again.' : feedback === 'incorrect' ? mode === 'conversion' ? 'That move gives up too much of your advantage. Find a move that keeps the position under control.' : 'That move is not the engine’s top choice. Look for forcing checks, captures, and threats before committing.' : checking ? (mode === 'conversion' ? 'Stockfish is checking whether your move keeps the advantage…' : 'Checking whether that move is safe…') : mode === 'shield' ? 'Both moves are legal. Compare the position and choose the move you trust.' : mode === 'puzzles' || mode === 'woodpecker' ? 'Find the strongest move in this public game position.' : `In ${current.source}, the review found a stronger forcing move than ${current.san}. Find it for ${current.color === 'w' ? 'White' : 'Black'}.`}</p>{mode === 'shield' && <div className="shield-choices" aria-label="Choose a move">{shieldChoices.map((choice, choiceIndex) => <button key={choice.kind} className="shield-choice" disabled={Boolean(feedback) || checking} onClick={() => chooseShieldMove(choice.kind)}>Move {choiceIndex === 0 ? 'A' : 'B'} · {choice.san}</button>)}</div>}{conversionError && mode === 'conversion' && <div className="error" role="alert">{conversionError}<div className="button-row"><button className="secondary compact" disabled={checking} onClick={() => checkConversionMove()}>{checking ? 'Checking…' : 'Retry evaluation'}</button><button className="ghost compact" onClick={() => { conversionAttempt.current = null; setConversionError(''); setBoardRevision((revision) => revision + 1); }}>Try another move</button></div></div>}{hintVisible && hint && <div className="puzzle-hint">{hint}</div>}{feedback === 'correct' && <><div className="success">{ratingGain ? `You nailed it! +${ratingGain} rating` : 'Solved again — your rating stays the same.'}</div><section className="puzzle-analysis" aria-live="polite"><div className="puzzle-analysis-head"><div><span className="eyebrow">Live Stockfish analysis</span><small>{analysisMoves.join(' · ') || 'Solution position'}</small></div><strong>{analysisLoading ? 'Analyzing…' : analysisEvaluation?.score || '—'}</strong></div><div className="analysis-evaluation-copy"><span>White evaluation · depth {analysisEvaluation?.depth || 20}</span>{analysisEvaluation?.bestMoveUci && analysisPosition?.puzzleKey === currentKey && <span>Engine suggests {sanForUci(analysisPosition.fen, analysisEvaluation.bestMoveUci)}</span>}</div>{analysisError && <div className="error" role="status">{analysisError}</div>}<p className="analysis-board-hint">The board is live. Make moves to compare each position; Stockfish re-evaluates after every move.</p><button className="secondary compact" disabled={explanationLoading} onClick={() => { if (onAIFeatureRequest('puzzleExplanations')) explainSolution(); else if (aiSettings.setupComplete) onOpenSettings(); }}>{explanationLoading ? 'OpenCoach is thinking…' : aiSettings.enabled && aiSettings.features.puzzleExplanations ? 'Ask OpenCoach why this move works' : aiSettings.setupComplete ? 'Enable explanations in Settings' : 'Set up OpenCoach'}</button>{explanation && <div className="opencoach-explanation"><strong>OpenCoach</strong><p>{explanation}</p></div>}</section></>}<div className="button-row">{!feedback && <button className="secondary compact" disabled={hintLoading || poolLoading} onClick={() => { if (hintVisible) setHintVisible(false); else if (hint) setHintVisible(true); else if (onAIFeatureRequest('puzzleHints')) requestHint(); else if (aiSettings.setupComplete) onOpenSettings(); }}>{hintLoading ? 'OpenCoach is thinking…' : hintVisible ? 'Hide clue' : aiSettings.enabled && aiSettings.features.puzzleHints ? 'Ask OpenCoach' : aiSettings.setupComplete ? 'Enable clues in Settings' : 'Set up OpenCoach'}</button>}{feedback === 'correct' && <button className="primary compact" disabled={poolLoading} onClick={nextPosition}>Next position</button>}{['incorrect', 'unsafe'].includes(feedback) && <><button className="primary compact" onClick={() => { setFeedback(''); setHint(''); setHintVisible(false); setBoardRevision((revision) => revision + 1); }}>Try again</button><button className="ghost compact" onClick={nextPosition}>Skip position</button></>}</div></aside></div><div className="puzzle-source"><span>{mode === 'shield' ? current.source : mode === 'puzzles' || mode === 'woodpecker' ? `${current.source} · ${(current.themes || []).join(' · ') || 'critical position'}` : `${current.source} · ${current.moveNumber}${current.color === 'w' ? '.' : '...'} ${current.san}`}</span><span>Engine recommendation: {feedback === 'correct' ? bestMoveLabel : 'hidden until solved'}</span></div></section> : cycleComplete ? <section className="panel training-session"><div className="success">Woodpecker run complete. You trained through five fresh rounds without repeating a puzzle.</div><button className="primary compact" onClick={restartCycle}>Start another five-cycle run</button></section> : <section className="panel training-session"><div className="empty-state"><h3>{mode === 'puzzles' || mode === 'woodpecker' ? poolLoading ? 'Loading public puzzles…' : 'Public puzzle set unavailable' : 'No personal positions yet'}</h3><p>{mode === 'puzzles' || mode === 'woodpecker' ? publicPoolStatus || (mode === 'woodpecker' ? 'Connect to the API to load fresh Lichess positions. Previously served Woodpecker puzzles are saved locally and will not be repeated.' : 'Connect to the API to load public Lichess positions. They will be cached locally for repeat practice.') : 'Review or import your games first. Critical positions from those reviews will appear here.'}</p>{mode === 'puzzles' || mode === 'woodpecker' ? <button className="primary compact" disabled={poolLoading} onClick={refreshPublicPositions}>{poolLoading ? 'Loading…' : 'Try again'}</button> : <button className="primary compact" onClick={onReview}>Open Game Review</button>}</div></section>}</div>;
}
