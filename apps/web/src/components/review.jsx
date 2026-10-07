import { useEffect, useMemo, useRef, useState } from 'react';
import { analyzePosition, importPublicGames } from '../api/client.js';
import { START_FEN } from '../state/library.js';
import { Board } from './Board.jsx';
import {
  Activity, BarChart3, ChevronLeft, ChevronRight, FileText, RotateCcw,
  SkipForward, Target, Upload, X
} from 'lucide-react';
import { EngineStatus } from './shared.jsx';

export function ReviewPage({ pgn, setPgn, review, busy, message, onReview, onReviewBatch, batchBusy, batchStatus, onCancelBatch, onNewGame }) {
  if (review) return <ReviewWorkspace review={review} onNewGame={onNewGame} />;
  return <DraftReviewWorkspace pgn={pgn} setPgn={setPgn} busy={busy} message={message} onReview={onReview} onReviewBatch={onReviewBatch} batchBusy={batchBusy} batchStatus={batchStatus} onCancelBatch={onCancelBatch} />;
}

export function DraftReviewWorkspace({ pgn, setPgn, busy, message, onReview, onReviewBatch, batchBusy, batchStatus, onCancelBatch }) {
  const [moves, setMoves] = useState([]);
  const [boardKey, setBoardKey] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [importTab, setImportTab] = useState('pgn');
  const [importPgn, setImportPgn] = useState(pgn);
  const draftPgn = useMemo(() => {
    const text = moves.reduce((out, move, index) => move.color === 'w'
      ? `${out}${index ? ' ' : ''}${Math.floor(index / 2) + 1}. ${move.san}`
      : `${out} ${move.san}`, '').trim();
    return `[Event "Manual Game Review"]\n[Result "*"]\n\n${text}${text ? ' *' : ''}`;
  }, [moves]);
  return <div className="review-screen draft-review-screen">
    <header className="review-screen-header"><div className="review-game-title"><span className="eyebrow">Game review</span><strong>New game</strong><span>Play the main line, then run Stockfish review</span></div><div className="review-header-actions"><button className="secondary compact" onClick={() => setImportOpen(true)}><Upload size={14} /> Import PGN</button><button className="primary compact" onClick={() => onReview(draftPgn)} disabled={busy || !moves.length}><BarChart3 size={14} /> {busy ? 'Analyzing…' : 'Review game'}</button></div></header>
    {message && <div className="error draft-review-error">{message}</div>}
    <div className="review-workspace">
      <main className="review-stage"><div className="stage-toolbar"><span>Game board</span><span className="stage-hint">Moves played here become the reviewed main line</span></div><div className="stage-board"><Board key={boardKey} fen={START_FEN} onMove={(move) => setMoves((current) => [...current, move])} interactive /></div><div className="move-strip">{moves.length ? moves.map((move, index) => <span className="strip-move active" key={`${move.san}-${index}`}>{Math.floor(index / 2) + 1}{move.color === 'w' ? '.' : '...'} {move.san}</span>) : <span className="stage-hint">No moves yet</span>}</div><div className="stage-footer"><button className="ghost compact" onClick={() => { setMoves([]); setBoardKey((value) => value + 1); }} disabled={!moves.length}><RotateCcw size={14} /> Reset game</button><span>{moves.length} plies ready</span></div></main>
      <aside className="review-aside draft-review-aside"><section className="report"><div className="report-head"><div><span className="eyebrow">Review studio</span><h2>Play a game to review</h2></div></div><p className="empty-state">Make moves on the board. When the game is ready, click Review game to analyze every position with Stockfish.</p><div className="panel-title"><FileText size={16} /> Main line</div><div className="manual-move-list">{moves.length ? moves.map((move, index) => <span key={`${move.san}-${index}`}><small>{move.color === 'w' ? `${Math.floor(index / 2) + 1}.` : ''}</small>{move.san}</span>) : <span className="stage-hint">Your moves will appear here.</span>}</div></section></aside>
    </div>
    {importOpen && <div className="pgn-modal-backdrop" role="presentation" onClick={(event) => { if (!batchBusy && event.target === event.currentTarget) setImportOpen(false); }}><section className="pgn-modal import-modal" role="dialog" aria-modal="true" aria-label="Import game"><div className="pgn-modal-head"><div><span className="eyebrow">Review studio</span><h3>Import a game</h3></div><button className="ghost compact" onClick={() => setImportOpen(false)} disabled={batchBusy} aria-label="Close game importer"><X size={16} /></button></div><div className="import-tabs"><button className={importTab === 'pgn' ? 'active' : ''} onClick={() => setImportTab('pgn')} disabled={batchBusy}>Paste PGN</button><button className={importTab === 'online' ? 'active' : ''} onClick={() => setImportTab('online')} disabled={batchBusy}>Chess.com / Lichess</button></div><div hidden={importTab !== 'pgn'}><div className="import-modal-body"><textarea value={importPgn} onChange={(event) => { setImportPgn(event.target.value); setPgn(event.target.value); }} placeholder={'[Event "Casual Game"]\n\n1. e4 e5 2. Nf3 Nc6 ...'} /><button className="primary" onClick={() => onReview(importPgn)} disabled={busy || !importPgn.trim()}>{busy ? 'Analyzing…' : 'Start review'}</button>{message && <div className="error">{message}</div>}</div></div><div hidden={importTab !== 'online'}><ImportGamesPanel onUseGame={(game, metadata) => { setImportOpen(false); setPgn(game.pgn); onReview(game.pgn, metadata); }} onReviewBatch={onReviewBatch} batchBusy={batchBusy} batchStatus={batchStatus} onCancelBatch={onCancelBatch} /></div></section></div>}
  </div>;
}

export function ReviewWorkspace({ review, onNewGame }) {
  const records = review.records || [];
  const recentMoves = records.slice(-12);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [timelineMove, setTimelineMove] = useState(null);
  const previousIndex = useRef(-1);
  const [variationEval, setVariationEval] = useState(null);
  const [variationLoading, setVariationLoading] = useState(false);
  const [variationError, setVariationError] = useState('');
  const [variationMoves, setVariationMoves] = useState([]);
  const variationRequestId = useRef(0);
  const [asideView, setAsideView] = useState('stats');
  useEffect(() => {
    const previous = previousIndex.current;
    if (previous !== selectedIndex && previous >= -1) {
      const record = selectedIndex > previous ? records[selectedIndex] : records[previous];
      if (record?.uci) {
        const [from, to] = selectedIndex > previous
          ? [record.uci.slice(0, 2), record.uci.slice(2, 4)]
          : [record.uci.slice(2, 4), record.uci.slice(0, 2)];
        setTimelineMove({ from, to, id: `${previous}-${selectedIndex}-${record.ply}` });
      }
    }
    previousIndex.current = selectedIndex;
  }, [selectedIndex, records]);
  useEffect(() => {
    const onKeyDown = (event) => {
      const target = event.target;
      if (target instanceof HTMLElement &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' ||
        event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        if (event.key === 'ArrowLeft') setSelectedIndex((value) => Math.max(-1, value - 1));
        if (event.key === 'ArrowRight') setSelectedIndex((value) => Math.min(records.length - 1, value + 1));
        if (event.key === 'ArrowUp') setSelectedIndex(-1);
        if (event.key === 'ArrowDown') setSelectedIndex(records.length ? records.length - 1 : -1);
        clearVariation();
        return;
      }
      if (event.key.toLowerCase() === 'r') {
        setSelectedIndex(-1);
        clearVariation();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [records.length]);
  const clearVariation = () => {
    variationRequestId.current += 1;
    setVariationEval(null); setVariationLoading(false); setVariationError(''); setVariationMoves([]);
  };
  const selectPosition = (index) => { clearVariation(); setSelectedIndex(index); };
  const selectedFen = selectedIndex >= 0 ? records[selectedIndex]?.fen : START_FEN;
  const moveVariation = async (move, fen) => {
    const requestId = ++variationRequestId.current;
    setVariationMoves((moves) => [...moves, move.san]);
    setVariationLoading(true); setVariationError(''); setVariationEval(null);
    try {
      const data = await analyzePosition(fen, { depth: 10, fallback: 'Stockfish could not analyze this variation.' });
      if (requestId === variationRequestId.current) setVariationEval(data);
    } catch (error) {
      if (requestId === variationRequestId.current) setVariationError(error.message || 'Stockfish could not analyze this variation.');
    } finally { if (requestId === variationRequestId.current) setVariationLoading(false); }
  };
  const step = (delta) => selectPosition(Math.max(-1, Math.min(records.length - 1, selectedIndex + delta)));
  return <div className="review-screen">
    <header className="review-screen-header"><div className="review-game-title"><span className="eyebrow">Game review</span><strong>{review.headers?.White || 'White'} <small>vs</small> {review.headers?.Black || 'Black'}</strong><span>{review.headers?.Result || 'Analyzed locally'} · Stockfish review</span></div><div className="review-header-actions"><button className="ghost compact" onClick={onNewGame}><RotateCcw size={14} /> New review</button><EngineStatus compact /></div></header>
    <div className="review-workspace">
      <main className="review-stage"><div className="stage-toolbar"><span>Analysis board</span><span className="stage-hint">Click pieces to explore variations</span></div><div className="stage-board"><Board fen={selectedFen} timelineMove={timelineMove} onMove={moveVariation} interactive /></div>{variationLoading && <div className="variation-feedback" role="status">Analyzing variation…</div>}{variationError && <div className="error variation-error" role="alert">{variationError}</div>}{variationEval && <div className="variation-eval">Variation evaluation <strong>{variationEval.score}</strong> · Engine suggestion <strong>{variationEval.bestMove || variationEval.bestMoveUci}</strong></div>}<div className="move-strip"><button className="strip-control" aria-label="Previous move" disabled={selectedIndex <= -1} onClick={() => step(-1)}><ChevronLeft size={18} /></button>{recentMoves.map((record, offset) => { const index = records.length - recentMoves.length + offset; return <button className={`strip-move ${record.classification?.type || ''} ${index === selectedIndex ? 'active' : ''}`} key={record.ply} onClick={() => selectPosition(index)}>{record.moveNumber}{record.color === 'w' ? '.' : '...'} {record.san}</button>; })}<button className="strip-control" aria-label="Next move" disabled={selectedIndex >= records.length - 1} onClick={() => step(1)}><ChevronRight size={18} /></button></div><div className="stage-footer"><span><kbd>Click</kbd> to move</span><span><kbd>R</kbd> reset board</span><span>{records.length} plies reviewed</span></div></main>
      <aside className="review-aside">
        <div className="review-aside-tabs" role="tablist" aria-label="Review details">
          <button className={asideView === 'stats' ? 'active' : ''} role="tab" aria-selected={asideView === 'stats'} onClick={() => setAsideView('stats')}><BarChart3 size={15} /> Game stats</button>
          <button className={asideView === 'pgn' ? 'active' : ''} role="tab" aria-selected={asideView === 'pgn'} onClick={() => setAsideView('pgn')}><FileText size={15} /> PGN viewer</button>
        </div>
        {asideView === 'stats'
          ? <ReviewReport review={review} selectedIndex={selectedIndex} />
          : <PgnViewer records={records} selectedIndex={selectedIndex} variationMoves={variationMoves} onSelect={selectPosition} />}
      </aside>
    </div>
  </div>;
}

export function PgnViewer({ records, selectedIndex, variationMoves, onSelect }) {
  const qualitySymbol = (type) => ({ book: 'B', best: '★', great: '★', 'only-move': '!', excellent: '✓', good: '·', inaccuracy: '!', mistake: '?!', miss: '?!', blunder: '??' }[type] || '·');
  return <section className="pgn-viewer">
    <div className="panel-title"><FileText size={16} /> PGN viewer <span className="graph-note">{records.length} plies analyzed</span></div>
    <div className="move-toolbar"><span>Navigate the reviewed game</span><div>
      <button className="ghost compact" aria-label="Previous move" disabled={selectedIndex < 0} onClick={() => onSelect(Math.max(-1, selectedIndex - 1))}><ChevronLeft size={15} /></button>
      <button className="ghost compact" aria-label="Next move" disabled={selectedIndex >= records.length - 1} onClick={() => onSelect(Math.min(records.length - 1, selectedIndex + 1))}><ChevronRight size={15} /><span>Navigate</span></button>
    </div></div>
    <div className="pgn-scroll">
      <button className={selectedIndex === -1 ? 'pgn-start active' : 'pgn-start'} onClick={() => onSelect(-1)}>Start position</button>
      <div className="move-list pgn-analysis-list">{records.map((record, index) => {
        const type = record.classification?.type || 'unclassified';
        const uncertain = record.verification?.status === 'uncertain';
        return <button className={`move-row ${index === selectedIndex ? 'move-active' : ''}`} key={record.ply} onClick={() => onSelect(index)}>
          <span>{record.moveNumber}{record.color === 'w' ? '.' : '...'}</span>
          <strong>{record.san}</strong>
          <span className={`move-quality ${type}`}><i className="move-quality-icon">{qualitySymbol(type)}</i>{type.replace(/-/g, ' ')}{uncertain && <small className="uncertain-tag" title={`${record.verification.initialType} changed to ${record.verification.confirmedType} at depth ${record.verification.depth}`}>uncertain</small>}</span>
          <span className="move-score" title={`Win-chance loss: ${Number(record.classification?.winDrop || 0).toFixed(1)} percentage points`}>
            <strong>{Number.isFinite(record.classification?.accuracy) ? `${record.classification.accuracy.toFixed(1)}%` : '—'}</strong>
            <small>Move accuracy · ΔW {Number(record.classification?.winDrop || 0).toFixed(1)}%</small>
          </span>
        </button>;
      })}</div>
      {variationMoves.length > 0 && <div className="pgn-variation"><span>Variation</span>{variationMoves.join(' ')}</div>}
    </div>
  </section>;
}

export function ReviewReport({ review, selectedIndex, onSelect }) {
  const [localPositionIndex, setLocalPositionIndex] = useState(-1);
  const positionIndex = selectedIndex === undefined ? localPositionIndex : selectedIndex;
  const setPositionIndex = onSelect || setLocalPositionIndex;
  const [retryMode, setRetryMode] = useState(false);
  const [retryIndex, setRetryIndex] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [showSolution, setShowSolution] = useState(false);
  const [retryBoardRevision, setRetryBoardRevision] = useState(0);
  const records = review.records || [];
  const retryQueue = useMemo(() => records.filter((record) => ['blunder', 'mistake', 'miss'].includes(record.classification?.type)), [records]);
  const current = retryQueue[retryIndex];
  const positionFen = retryMode ? (current?.prevFen || START_FEN) : positionIndex >= 0 ? records[positionIndex]?.fen : START_FEN;
  const beginRetry = () => { if (retryQueue.length) { setRetryMode(true); setRetryIndex(0); setFeedback(''); setShowSolution(false); } };
  const retryMove = (move) => {
    if (!current) return;
    const expected = current.bestMoveUci || '';
    if (move.lan === expected || move.san === current.classification?.bestMove) setFeedback('correct');
    else setFeedback('incorrect');
  };
  const nextRetry = () => {
    if (retryIndex >= retryQueue.length - 1) {
      setRetryMode(false);
      setFeedback('');
      setShowSolution(false);
      return;
    }
    setRetryIndex((value) => value + 1);
    setFeedback('');
    setShowSolution(false);
  };
  const exitRetry = () => { setRetryMode(false); setFeedback(''); setShowSolution(false); };

  const sideCounts = records.reduce((out, record) => { const color = record.color; const type = record.classification?.type || 'unclassified'; out[color][type] = (out[color][type] || 0) + 1; return out; }, { w: {}, b: {} });
  const selectedRecord = positionIndex >= 0 ? records[positionIndex] : null;
  const uncertainCount = records.filter((record) => record.verification?.status === 'uncertain').length;
  const players = [
    { color: 'w', name: review.headers?.White || 'White', rating: review.headers?.WhiteElo, avatar: review.headers?.WhiteUrl },
    { color: 'b', name: review.headers?.Black || 'Black', rating: review.headers?.BlackElo, avatar: review.headers?.BlackUrl }
  ];
  const ratingRows = [
    { label: 'Brilliant', type: 'brilliant', symbol: '!!' },
    { label: 'Great', type: 'great', symbol: '!' },
    { label: 'Only move', type: 'only-move', symbol: '!' },
    { label: 'Best', type: 'best', symbol: '★' },
    { label: 'Mistake', type: 'mistake', symbol: '?' },
    { label: 'Miss', type: 'miss', symbol: '×' },
    { label: 'Blunder', type: 'blunder', symbol: '??' }
  ];
  const extraRatingRows = [
    { label: 'Excellent', type: 'excellent', symbol: '✓' },
    { label: 'Good', type: 'good', symbol: '·' },
    { label: 'Inaccuracy', type: 'inaccuracy', symbol: '?!' }
  ];
  const exportReview = () => {
    const text = review.pgn || '';
    const blob = new Blob([text], { type: 'application/x-chess-pgn' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = `${review.headers?.White || 'game'}-review.pgn`; link.click();
    URL.revokeObjectURL(url);
  };

  return <section className="report">
    <div className="report-head"><div><span className="eyebrow">{retryMode ? 'Practice mode' : 'Completed review'}</span>
      <h2>{retryMode ? 'Find a better move' : `${review.headers?.White || 'White'} vs ${review.headers?.Black || 'Black'}`}</h2></div>
      <div className="report-actions">{retryMode ? <button className="secondary" onClick={exitRetry}><X size={15} /> Exit practice</button>
        : <><span className="local-save-status"><FileText size={15} /> Saved locally</span><button className="secondary compact" onClick={exportReview}><Upload size={15} /> Export PGN</button><button className="primary compact" disabled={!retryQueue.length} onClick={beginRetry}><Target size={15} /> Retry blunders</button></>}</div>
    </div>
    {retryMode && current && <div className="retry-banner"><div><strong>You played {current.san}.</strong> Find a better move for {current.color === 'w' ? 'White' : 'Black'}.</div>
      <span>Blunder {retryIndex + 1} of {retryQueue.length}</span></div>}
    {!retryMode && review.analysisSettings && <div className="analysis-provenance"><strong>{review.analysisSettings.engine} · depth {review.analysisSettings.depth} · {review.analysisSettings.threads} thread · {review.analysisSettings.hashMb} MB hash</strong><span>{review.analysisSettings.recheckedMoves} critical moves rechecked at depth {review.analysisSettings.verificationDepth}; {uncertainCount} classification{uncertainCount === 1 ? '' : 's'} changed and marked uncertain.</span></div>}
    {retryMode && current && <div className="practice-layout"><div><Board key={`${retryIndex}-${retryBoardRevision}`} fen={positionFen} onMove={retryMove} /></div>
      <div className="practice-card">
        {feedback === 'correct' && <div className="success">Excellent! You found the top engine move.</div>}
        {feedback === 'incorrect' && <div className="error">Incorrect move. Try again or view the solution.</div>}
        {!feedback && <p>Play your improvement on the board. The engine’s top move stays hidden until you ask for it.</p>}
        <div className="button-row">{feedback === 'correct' && <button className="primary compact" onClick={nextRetry}><SkipForward size={15} /> Next blunder</button>}
          {feedback === 'incorrect' && <button className="primary compact" onClick={() => { setFeedback(''); setRetryBoardRevision((revision) => revision + 1); }}>Try again</button>}
          {feedback !== 'correct' && <button className="secondary compact" onClick={() => setShowSolution(true)}>Show solution</button>}
          <button className="ghost compact" onClick={nextRetry}><SkipForward size={15} /> Skip</button></div>
        {showSolution && <div className="solution">Engine suggestion: <strong>{current.classification?.bestMove || current.bestMoveUci || 'Unavailable'}</strong></div>}
      </div></div>}
    {!retryMode && <div className="game-stats">
      <EvaluationGraph records={records} selectedIndex={positionIndex} onSelect={setPositionIndex} />
      <div className="stats-players">
        {players.map((player) => <div className={`stats-player ${player.color}`} key={player.color}>
          <div className="stats-avatar"><span>{player.name.slice(0, 1).toUpperCase()}</span>{player.avatar && <img src={player.avatar} alt="" onError={(event) => event.currentTarget.remove()} />}</div>
          <strong title={player.name}>{player.name}</strong>
          <small>{player.rating ? `${player.rating} Elo` : 'Player'}</small>
        </div>)}
      </div>
      <div className="stats-table" role="table" aria-label="Game statistics">
        <div className="stats-row accuracy-row" role="row">
          <span className="stats-label" role="rowheader">Accuracy</span>
          <strong className="stats-value" role="cell">{Number(review.summaries?.w?.accuracy ?? 0).toFixed(1)}%</strong>
          <span className="stats-row-icon" aria-hidden="true">%</span>
          <strong className="stats-value" role="cell">{Number(review.summaries?.b?.accuracy ?? 0).toFixed(1)}%</strong>
        </div>

        {ratingRows.map((row) => <div className={`stats-row rating-${row.type}`} role="row" key={row.type}>
          <span className="stats-label" role="rowheader">{row.label}</span>
          <strong className="stats-count" role="cell">{sideCounts.w[row.type] || 0}</strong>
          <span className="stats-row-icon" aria-label={row.label}>{row.symbol}</span>
          <strong className="stats-count" role="cell">{sideCounts.b[row.type] || 0}</strong>
        </div>)}
        {review.estimatedGameLevel && <div className="estimated-level-row" role="status">
          <span>Estimated level (experimental)</span>
          {review.estimatedGameLevel.available
            ? <strong title="Approximate 80% prediction range">~{review.estimatedGameLevel.rating} ({review.estimatedGameLevel.range.min}–{review.estimatedGameLevel.range.max})</strong>
            : <span>{review.estimatedGameLevel.reason}</span>}
        </div>}
      </div>
      <details className="stats-more">
        <summary>More move ratings</summary>
        <div className="stats-table">
          {extraRatingRows.map((row) => <div className={`stats-row rating-${row.type}`} role="row" key={row.type}>
            <span className="stats-label" role="rowheader">{row.label}</span>
            <strong className="stats-count" role="cell">{sideCounts.w[row.type] || 0}</strong>
            <span className="stats-row-icon" aria-label={row.label}>{row.symbol}</span>
            <strong className="stats-count" role="cell">{sideCounts.b[row.type] || 0}</strong>
          </div>)}
          <div className="stats-row rating-book" role="row"><span className="stats-label" role="rowheader">Book</span><strong className="stats-count" role="cell">{sideCounts.w.book || 0}</strong><span className="stats-row-icon" aria-label="Book">B</span><strong className="stats-count" role="cell">{sideCounts.b.book || 0}</strong></div>
        </div>
      </details>
      {selectedRecord && <div className="stats-selected-move"><span>Selected move</span><strong>{selectedRecord.moveNumber}{selectedRecord.color === 'w' ? '.' : '...'} {selectedRecord.san}</strong><span>Evaluation {selectedRecord.engineAfter?.score || '—'} · Best {selectedRecord.classification?.bestMove || selectedRecord.engineBefore?.bestMoveUci || '—'}</span>{selectedRecord.verification?.status === 'uncertain' && <small className="verification-warning">Uncertain: {selectedRecord.verification.initialType} changed to {selectedRecord.verification.confirmedType} at depth {selectedRecord.verification.depth}.</small>}</div>}
      <div className="move-toolbar stats-navigation"><span>{records.length} plies analyzed</span><div><button className="ghost compact" aria-label="Previous move" disabled={positionIndex < 0} onClick={() => setPositionIndex((value) => value - 1)}><ChevronLeft size={15} /></button><button className="ghost compact" aria-label="Next move" disabled={positionIndex >= records.length - 1} onClick={() => setPositionIndex((value) => value + 1)}><ChevronRight size={15} /><span>Navigate</span></button></div></div>
    </div>}
  </section>;
}

export function Metric({ label, value }) { return <div className="metric"><span>{label}</span><strong>{value}</strong></div>; }
export function EvaluationGraph({ records, selectedIndex, onSelect }) {
  if (!records.length) return null;
  const values = records.map((record) => Math.max(-8, Math.min(8, Number(record.engineAfter?.rawCp || record.classification?.afterCp || 0) / 100)));
  const width = 800; const height = 150; const pad = 12;
  const points = values.map((value, index) => `${pad + (index / Math.max(1, values.length - 1)) * (width - pad * 2)},${height / 2 - value / 8 * (height / 2 - pad)}`).join(' ');
  return <div className="eval-panel"><div className="panel-title"><Activity size={17} /> Evaluation graph <span className="graph-note">White perspective · capped at ±8</span></div>
    <svg className="eval-graph" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Evaluation graph">
      <line x1={pad} x2={width - pad} y1={height / 2} y2={height / 2} className="graph-zero" /><polyline points={points} className="graph-line" />
      {values.map((value, index) => <circle key={index} cx={pad + (index / Math.max(1, values.length - 1)) * (width - pad * 2)} cy={height / 2 - value / 8 * (height / 2 - pad)} r={selectedIndex === index ? 5 : 3} className={selectedIndex === index ? 'graph-point selected' : 'graph-point'} onClick={() => onSelect(index)} />)}
    </svg><div className="graph-axis"><span>Black advantage</span><span>Equal</span><span>White advantage</span></div></div>;
}

export function ImportGamesPanel({ onUseGame, onReviewBatch, batchBusy, batchStatus, onCancelBatch }) {
  const [preferences, setPreferences] = useState(() => {
    try { return { source: 'chesscom', username: '', count: '20', ...JSON.parse(localStorage.getItem('openchesscoach.import') || '{}') }; }
    catch (_error) { return { source: 'chesscom', username: '', count: '20' }; }
  });
  const { source, username, count } = preferences;
  const updatePreference = (key, value) => setPreferences((current) => ({ ...current, [key]: value }));
  const [games, setGames] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => { localStorage.setItem('openchesscoach.import', JSON.stringify(preferences)); }, [preferences]);
  const fetchGames = async () => {
    const amount = Number(count);
    if (!username.trim()) { setMessage('Enter a player username.'); return; }
    if (!Number.isInteger(amount) || amount < 1 || amount > 50) { setMessage('Choose between 1 and 50 games.'); return; }
    setBusy(true); setMessage('');
    try {
      const data = await importPublicGames(source, username.trim(), amount);
      setGames((data.games || []).map((game) => ({ ...game, importSource: source, username: username.trim() })));
      if (!data.games?.length) setMessage('No public games were returned for this player.');
    } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  };
  const summary = batchStatus && `${batchStatus.done} of ${batchStatus.total} processed · ${batchStatus.skipped} already reviewed · ${batchStatus.failed} failed`;
  return <div className="import-games-panel"><div className="import-tool"><div className="import-profile-controls"><label>Platform<select value={source} onChange={(event) => updatePreference('source', event.target.value)}><option value="chesscom">Chess.com</option><option value="lichess">Lichess</option></select></label><label>Username<input value={username} onChange={(event) => updatePreference('username', event.target.value)} placeholder="Player username" onKeyDown={(event) => { if (event.key === 'Enter') fetchGames(); }} /></label><label>Games to import<input type="number" min="1" max="50" value={count} onChange={(event) => updatePreference('count', event.target.value)} /></label><button className="primary compact" onClick={fetchGames} disabled={busy || batchBusy}>{busy ? 'Fetching…' : 'Fetch games'}</button></div>{message && <div className="error">{message}</div>}<p className="import-note">Imported games are reviewed in parallel up to your available Stockfish worker count. Reviews are saved in this browser; previously reviewed games are skipped. Chess.com searches the latest 24 monthly archives.</p></div>
    {batchStatus && <div className="batch-progress" role="status"><div><strong>{batchBusy ? `Reviewing ${batchStatus.done + (batchStatus.active || 0)} of ${batchStatus.total} · ${batchStatus.active || 0} active` : batchStatus.cancelled ? 'Batch stopped' : 'Batch complete'}</strong>{batchStatus.current && <span>{batchStatus.current}</span>}{!batchBusy && <span>{summary}</span>}</div>{batchBusy && <button className="ghost compact" onClick={onCancelBatch}>Stop after active games</button>}</div>}
    <div className="import-batch-actions">{games.length > 0 && <button className="primary compact" onClick={() => onReviewBatch(games)} disabled={batchBusy || busy}>{batchBusy ? 'Reviewing games…' : `Review all ${games.length} games`}</button>}</div>
    <div className="library-list">{games.length === 0 ? <div className="empty-state">Fetch public games, then review all of them or open one at a time.</div> : games.map((game, index) => <div className="library-row" key={game.id || game.url || index}><div><strong>{game.white || 'White'} vs {game.black || 'Black'}</strong><span>{game.result || 'Result unavailable'} · {source}</span></div><button className="secondary compact" disabled={batchBusy} onClick={() => onUseGame(game, { importSource: source, username: username.trim(), id: game.id, url: game.url })}>Review this game</button></div>)}</div></div>;
}
