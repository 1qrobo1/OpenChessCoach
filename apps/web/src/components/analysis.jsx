import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRight, ChevronLeft, ChevronRight, Cpu, Download, Eye, EyeOff, Flag, Keyboard, List, Loader2, Pause, Play, Repeat,
  RotateCcw, Scale, ShieldCheck, SkipBack, SkipForward, Sparkles, Target, Trophy, Users, X
} from 'lucide-react';
import { MAIA_ELO_BANDS, clampElo } from '@openchesscoach/core';
import { analyzePosition, compareMaiaMoves, deepAnalyzePosition } from '../api/client.js';
import { START_FEN, pgnKey, readAISettings } from '../state/library.js';
import { gameFromReview } from '../state/game-library.js';
import { queueCoachQuestion } from '../state/coach-handoff.js';
import { AiExplainButton } from './AiExplainButton.jsx';
import { buildKeyMomentAiPrompt, isAiExplainAvailable } from './ai-explain-utils.js';
import {
  BOARD_ORIENTATION_EVENT, BOARD_ORIENTATION_KEY,
  normalizeBoardOrientation, readBoardOrientation, readInteractionPreferences,
  saveBoardOrientation, saveInteractionPreferences
} from '../state/appearance.js';
import {
  classifyBlunderFixMove, isBlunderFixAccepted, readBlunderRepeat, recordBlunderRepeat, saveBlunderRepeat
} from '../state/training.js';
import { playReviewOutcomeSound, playReviewStepSound } from '../utils/audio.js';
import { sanForUci } from '../utils/chess.js';
import { generateCoachFeedback } from '../utils/coach-feedback.js';
import { downloadAnnotatedPgn } from '../utils/export-pgn.js';
import { deriveKeyMoments } from '../utils/review-metrics.js';
import { resolveReviewOutcome } from '../utils/review-outcome.js';
import {
  analyzeTacticalThreat,
  formatTopEngineLine,
  getThreatArrowUci,
  isProgressiveDisclosureMove
} from '../utils/tactical-threat.js';
import { SWIPE_SPRING_TRANSITION, resolveTimelineSwipe } from '../utils/swipe-physics.js';
import { useGlobalBoardShortcuts } from '../utils/board-shortcuts.js';
import { Board, BoardAppearanceControl, BoardSoundControl } from './Board.jsx';
import { MoveQualityIcon, moveQualityIcon } from './MoveQualityIcon.jsx';
import { EngineStatus, useEngineHealth } from './shared.jsx';
import {
  MOVE_QUALITY_PRESENTATION, NOTABLE_BADGE_TYPES, RETRYABLE_TYPES,
  bookOpeningName, coachBubbleLine, describeEvaluationFor
} from './review-presentation.js';
import './analysis.css';

const KEY_MOMENT_SET = new Set(['brilliant', 'great', 'mistake', 'miss', 'blunder']);
const MAX_ANALYSIS_SUBCACHE = 64;

function putBoundedMap(map, key, value, maxSize = MAX_ANALYSIS_SUBCACHE) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxSize) {
    map.delete(map.keys().next().value);
  }
}

const colourName = (colour) => (colour === 'b' ? 'Black' : 'White');
const moveLabel = (record) => (record ? `${record.moveNumber}${record.color === 'w' ? '.' : '…'} ${record.san}` : '');
const retryable = (record) => Boolean(record) && RETRYABLE_TYPES.has(record.classification?.type);

function bestUci(record) {
  if (!record) return null;
  return record.classification?.bestMoveUci || record.engineBefore?.bestMoveUci || null;
}

function bestSan(record) {
  if (!record) return null;
  const uci = bestUci(record);
  const stored = record.classification?.bestMove || record.engineBefore?.bestMove;
  if (!uci) return stored || null;
  return sanForUci(record.prevFen, uci) || stored || uci;
}

function evaluationAt(record, side, perspective = 'w') {
  if (!record) return null;
  const engine = side === 'before' ? record.engineBefore : record.engineAfter;
  const cp = record.classification?.[side === 'before' ? 'beforeCp' : 'afterCp'];
  const rawCp = Number(engine?.rawCp ?? cp);
  if (!Number.isFinite(rawCp)) return null;
  return describeEvaluationFor({ ...engine, rawCp }, perspective);
}

function evalText(described) {
  return described?.label || '—';
}

function feedbackFor(record, records = [], index = -1) {
  if (!record) return generateCoachFeedback(null);
  const openingName = record.classification?.type === 'book' && Array.isArray(records) && index >= 0
    ? bookOpeningName(records, index)
    : '';
  return generateCoachFeedback(record, {
    records,
    index,
    openingName,
    bestSan: bestSan(record)
  });
}

function cleanTerminationPhrase(raw) {
  const text = String(raw || '').trim();
  const lower = text.toLowerCase();
  if (!lower || lower === 'normal') return '';
  if (/abandoned/i.test(text)) return 'abandonment';
  if (/checkmate/i.test(text)) return 'checkmate';
  if (/resign/i.test(text)) return 'resignation';
  if (/on time|time forfeit|timeout/i.test(text)) return 'time forfeit';
  if (/stalemate/i.test(text)) return 'stalemate';
  if (/repetition/i.test(text)) return 'repetition';
  if (/insufficient/i.test(text)) return 'insufficient material';
  if (/agreement/i.test(text)) return 'agreement';
  return lower.replace(/_/g, ' ');
}

function analysisMeta(game, headers, meColor) {
  const parts = [];
  if (game) {
    const verb = game.outcome === 'win' ? 'Won' : game.outcome === 'loss' ? 'Lost' : game.outcome === 'draw' ? 'Drew' : 'Ended';
    const termination = cleanTerminationPhrase(game.termination || headers.Termination);
    parts.push(termination ? `${verb} by ${termination}` : verb);
  } else if (headers.Result && headers.Result !== '*') {
    parts.push(`Result ${headers.Result}`);
  }
  const timeControl = game?.timeControlLabel || headers.TimeControl;
  if (timeControl && timeControl !== '—') parts.push(timeControl);
  const date = game?.dateLabel || headers.Date;
  if (date && date !== '????.??.??') parts.push(date);
  const opening = game?.opening || headers.Opening;
  if (opening && opening !== 'Unknown opening') parts.push(opening);
  if (meColor) parts.push(colourName(meColor));
  return parts.filter(Boolean).join(' · ') || 'Saved Stockfish review';
}

function QualityBadge({ type, className = '' }) {
  const presentation = MOVE_QUALITY_PRESENTATION[type];
  if (!presentation || !NOTABLE_BADGE_TYPES.has(type)) return null;
  return <span className={`quality-badge ${type}${className ? ` ${className}` : ''}`} role="img" aria-label={presentation.label} title={presentation.label}>
    <MoveQualityIcon type={type} size={13} strokeWidth={2.8} />
  </span>;
}

function AnalysisPlayer({ colour, headers, meColor }) {
  const name = headers[colour === 'w' ? 'White' : 'Black'] || colourName(colour);
  const rating = headers[colour === 'w' ? 'WhiteElo' : 'BlackElo'];
  const you = meColor === colour;
  return <div className={`analysis-player ${colour}${you ? ' is-you' : ''}`} data-testid={`analysis-player-${colour}`} data-you={you ? 'true' : undefined}>
    <span className={`analysis-colour-dot ${colour}`} aria-hidden="true" />
    <strong title={name}>{you ? 'You' : name}</strong>
    {rating ? <span className="analysis-player-rating">{rating}</span> : null}
  </div>;
}

const OUTCOME_CONFETTI = [
  { left: '10%', delay: '0s', duration: '2.5s', tone: 'gold', size: 6 },
  { left: '18%', delay: '0.28s', duration: '2.8s', tone: 'mint', size: 5 },
  { left: '26%', delay: '0.12s', duration: '2.3s', tone: 'teal', size: 6 },
  { left: '34%', delay: '0.45s', duration: '2.7s', tone: 'gold', size: 5 },
  { left: '43%', delay: '0.18s', duration: '2.4s', tone: 'mint', size: 6 },
  { left: '52%', delay: '0.35s', duration: '2.9s', tone: 'gold', size: 5 },
  { left: '61%', delay: '0.08s', duration: '2.5s', tone: 'teal', size: 6 },
  { left: '70%', delay: '0.4s', duration: '2.6s', tone: 'mint', size: 5 },
  { left: '79%', delay: '0.22s', duration: '2.4s', tone: 'gold', size: 6 },
  { left: '88%', delay: '0.52s', duration: '2.8s', tone: 'mint', size: 5 }
];

const ANALYSIS_SHORTCUT_ITEMS = [
  { keys: ['←', '→'], label: 'Previous / next move' },
  { keys: ['Home', 'End'], label: 'Start / final position' },
  { keys: ['Space'], label: 'Show best move (on mistakes) / play' },
  { keys: ['F'], label: 'Flip and save board side' },
  { keys: ['M'], label: 'Toggle board sound' },
  { keys: ['B'], label: 'Toggle best move arrow' },
  { keys: ['D'], label: 'Toggle Deep Analysis (Depth 20)' },
  { keys: ['N'], label: 'Jump to next mistake' },
  { keys: ['R'], label: 'Retry current mistake' },
  { keys: ['?'], label: 'Toggle shortcuts' }
];

const SACRIFICE_SHAPE_LABELS = {
  direct: 'Direct sacrifice',
  exchange: 'Exchange sacrifice',
  declined: 'Declined sacrifice',
  indirect: 'Indirect sacrifice',
  'mate-net': 'Mating sacrifice'
};

function DeepAnalysisCard({ active, loading, progress, error, data, record, selectedLineUci, onSelectLine, onToggle }) {
  if (!active) return null;
  const reclass = data?.reclassification || null;
  const originalType = record?.classification?.type || null;
  const verifiedType = reclass?.type || null;
  const presentation = verifiedType ? MOVE_QUALITY_PRESENTATION[verifiedType] : null;
  const changed = Boolean(verifiedType && originalType && verifiedType !== originalType);
  const sacLabel = data?.sacrificeShape ? SACRIFICE_SHAPE_LABELS[data.sacrificeShape] : null;
  const lines = Array.isArray(data?.lines) ? data.lines : [];
  const runtimeLabel = data?.runtime === 'browser-worker' || progress?.runtime === 'browser-worker' ? 'WebWorker · ' : '';

  return (
    <section className="deep-analysis-card" data-testid="deep-analysis-card" aria-label="Deep Stockfish analysis">
      <div className="deep-analysis-head">
        <div className="deep-analysis-title">
          <Cpu size={14} aria-hidden="true" />
          <strong>Deep Analysis</strong>
          <span className="deep-analysis-depth">
            {loading
              ? (progress?.depth ? `${runtimeLabel}D${progress.depth}/20` : 'Searching D20…')
              : data
                ? `${runtimeLabel}D${data.depth} · ${data.multiPv} lines`
                : 'D20'}
          </span>
        </div>
        <button type="button" className="deep-analysis-close" onClick={onToggle} aria-label="Turn off Deep Analysis">
          <X size={13} aria-hidden="true" />
        </button>
      </div>

      {loading && (
        <div className="deep-analysis-status" role="status">
          <Loader2 size={14} className="gr-spin" aria-hidden="true" />
          <span>
            {progress?.depth
              ? `Running off main thread · depth ${progress.depth}/20${progress.score ? ` (${progress.score})` : ''}…`
              : 'Verifying tactical lines and classification at depth 20…'}
          </span>
        </div>
      )}

      {!loading && error && (
        <p className="deep-analysis-error" role="alert">{error}</p>
      )}

      {!loading && !error && data && (
        <>
          {reclass && (
            <div className={`deep-analysis-verdict${changed ? ' is-refined' : ''}`} data-testid="deep-analysis-verdict">
              <ShieldCheck size={14} aria-hidden="true" />
              <span>
                {changed
                  ? <>Refined at D20: <strong>{presentation?.label || verifiedType}</strong> (was {MOVE_QUALITY_PRESENTATION[originalType]?.label || originalType})</>
                  : <>Verified at D20: <strong>{presentation?.label || verifiedType}</strong></>}
                {reclass.bestMoveSan ? ` · Best ${reclass.bestMoveSan}` : ''}
              </span>
              {sacLabel && <span className="deep-analysis-sac-tag">{sacLabel}</span>}
            </div>
          )}
          <div className="deep-analysis-lines" role="list" aria-label="Top engine lines">
            {lines.map((line) => {
              const isSelected = Boolean(selectedLineUci && selectedLineUci === line.bestMoveUci);
              return (
                <button
                  key={`${line.rank}-${line.bestMoveUci}`}
                  type="button"
                  role="listitem"
                  className={`deep-analysis-line${isSelected ? ' is-selected' : ''}`}
                  data-testid="deep-analysis-line"
                  onClick={() => onSelectLine(isSelected ? null : line.bestMoveUci)}
                  title="Click to preview this line's first move arrow on the board"
                >
                  <span className="deep-line-rank">#{line.rank}</span>
                  <span className="deep-line-score">{line.score}</span>
                  <span className="deep-line-pv">
                    {line.pvSan?.length ? line.pvSan.join(' ') : (line.pv?.join(' ') || line.bestMoveUci)}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

function MaiaComparisonTab({
  elo, onChangeElo, loading, error, data, compareArrows, onToggleCompareArrows, record
}) {
  const moves = Array.isArray(data?.moves) ? data.moves : [];
  const verdict = data?.verdict || null;
  const sourceLabel = data?.source === 'lichess-human'
    ? `Lichess ${elo} bracket (${data.totalGames.toLocaleString()} games)`
    : `Maia ${elo} Elo model`;

  return (
    <div className="analysis-tab-body maia-tab" data-testid="maia-panel">
      <div className="maia-header-card">
        <div className="maia-header-top">
          <div className="maia-title-group">
            <Users size={15} aria-hidden="true" />
            <strong>Human vs Engine</strong>
            <span className="maia-source-note">{sourceLabel}</span>
          </div>
          <button
            type="button"
            className={`maia-arrow-toggle${compareArrows ? ' is-active' : ''}`}
            data-testid="maia-compare-arrows"
            aria-pressed={compareArrows}
            onClick={onToggleCompareArrows}
            disabled={!data?.topHuman?.uci}
          >
            Compare arrows
          </button>
        </div>

        <div className="maia-elo-strip" role="group" aria-label="Target human Elo band">
          {MAIA_ELO_BANDS.map((band) => (
            <button
              key={band}
              type="button"
              className={`maia-elo-btn${elo === band ? ' is-active' : ''}`}
              data-testid={`maia-elo-${band}`}
              aria-pressed={elo === band}
              onClick={() => onChangeElo(band)}
            >
              {band}
            </button>
          ))}
        </div>

        {compareArrows && data?.topHuman && (
          <div className="maia-arrow-legend">
            <span className="maia-legend-item is-engine">
              <i aria-hidden="true" /> Engine #1: <strong>{data.engineBest?.san || '—'}</strong>
            </span>
            <span className="maia-legend-item is-human">
              <i aria-hidden="true" /> Human {elo}: <strong>{data.topHuman.san}</strong>
            </span>
          </div>
        )}
      </div>

      {loading && (
        <div className="maia-status" role="status">
          <Loader2 size={15} className="gr-spin" aria-hidden="true" />
          <span>Estimating {elo} Elo human move probabilities…</span>
        </div>
      )}

      {!loading && error && <p className="deep-analysis-error" role="alert">{error}</p>}

      {!loading && !error && verdict && (
        <div className={`maia-verdict is-${verdict.tone || 'neutral'}`} data-testid="maia-verdict">
          <span className="maia-verdict-tag">{verdict.tag}</span>
          <p>{verdict.summary}</p>
        </div>
      )}

      {!loading && !error && moves.length > 0 && (
        <div className="maia-move-list" role="list" aria-label="Likely human moves">
          <div className="maia-move-list-head">
            <span>Candidate ({record ? `before ${moveLabel(record)}` : 'starting position'})</span>
            <span>Human %</span>
          </div>
          {moves.map((item) => (
            <div
              key={item.uci}
              role="listitem"
              className={`maia-move-row${item.isPlayed ? ' is-played' : ''}${item.isEngineBest ? ' is-engine' : ''}`}
              data-testid="maia-move-row"
            >
              <div className="maia-move-meta">
                <strong className="maia-move-san">{item.san}</strong>
                <div className="maia-move-tags">
                  {item.isEngineBest && <span className="maia-tag is-engine">Engine #1</span>}
                  {item.isPlayed && <span className="maia-tag is-played">Played</span>}
                  {item.engineScore && <span className="maia-tag is-score">{item.engineScore}</span>}
                </div>
                <span className="maia-move-pct">{item.probability}%</span>
              </div>
              <div className="maia-prob-track" aria-hidden="true">
                <div
                  className={`maia-prob-fill${item.isEngineBest ? ' is-engine' : ''}`}
                  style={{ width: `${Math.max(4, Math.min(100, item.probability))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function MoveCoachCard({
  record, records, selectedIndex, meColor, canRetry, nextMistakeIndex, onRetry, onExplain, onNext,
  brilliantBurstKey = 0, effectiveType = null, bestMoveRevealed = false, onToggleBestMove, aiSettings = null
}) {
  const aiEnabled = isAiExplainAvailable(aiSettings);
  const type = effectiveType || record?.classification?.type;
  const isBrilliant = type === 'brilliant';
  const isProgressive = isProgressiveDisclosureMove(record, type);
  const before = evaluationAt(record, 'before', meColor || 'w');
  const after = evaluationAt(record, 'after', meColor || 'w');
  const retryPrimary = Boolean(record) && canRetry;
  const feedback = useMemo(() => feedbackFor(record, records, selectedIndex), [record, records, selectedIndex]);
  const tacticalThreat = useMemo(
    () => (isProgressive ? analyzeTacticalThreat(record, type) : null),
    [isProgressive, record, type]
  );
  const bestMoveUciVal = bestUci(record);
  const bestMoveSanVal = bestSan(record);
  const hasBestMove = Boolean(record && bestMoveUciVal);
  const topEngineLine = useMemo(
    () => (isProgressive && bestMoveRevealed && hasBestMove ? formatTopEngineLine(record, bestMoveSanVal) : ''),
    [isProgressive, bestMoveRevealed, hasBestMove, record, bestMoveSanVal]
  );
  const displayBadge = isProgressive ? (tacticalThreat?.badge || '') : feedback.badge;
  const showMotifBadge = Boolean(displayBadge) && !(isBrilliant && /brilliant/i.test(displayBadge));
  const displayHeadline = isProgressive
    ? (tacticalThreat?.message || 'This hands your opponent a strong reply. Look at what your opponent can play.')
    : feedback.headline;
  const syzygy = record?.classification?.syzygy;
  const syzygyOverridden = Boolean(syzygy?.overridden);
  const syzygyPrevLabel = syzygy?.previousType ? (MOVE_QUALITY_PRESENTATION[syzygy.previousType]?.label || syzygy.previousType) : null;
  const wdlBefore = syzygy?.wdlBefore || syzygy?.beforeTier;
  const wdlAfter = syzygy?.wdlAfter || syzygy?.afterTier;
  const syzygyDetail = syzygyOverridden
    ? (syzygy.uniquePreserving && wdlAfter
      ? `Only move preserving ${String(wdlAfter).toUpperCase()} (7-piece tablebase)`
      : wdlBefore && wdlAfter && wdlBefore !== wdlAfter
        ? `${String(wdlBefore).toUpperCase()} → ${String(wdlAfter).toUpperCase()} (exact 7-piece tablebase)`
        : syzygy.reason || 'Verified by 7-piece Syzygy endgame tablebase')
    : '';
  return <section
    key={isBrilliant ? `brilliant-${brilliantBurstKey}` : 'standard'}
    className={`analysis-coach${isBrilliant ? ' is-brilliant' : ''}${isProgressive ? ' is-threat' : ''}${isProgressive && bestMoveRevealed ? ' is-revealed' : ''}`}
    data-testid="analysis-coach"
    data-motif={isProgressive ? (tacticalThreat?.category || 'threat') : feedback.motif}
    data-best-revealed={isProgressive ? String(Boolean(bestMoveRevealed)) : undefined}
    aria-label="Move coach"
  >
    <div className="analysis-coach-head">
      {type ? <QualityBadge type={type} className="is-large" /> : <span className="analysis-coach-dot" aria-hidden="true" />}
      <div className="analysis-coach-copy">
        <div className="analysis-coach-title-row">
          <strong>{record ? moveLabel(record) : 'Game review'}</strong>
          {isBrilliant && <span className="analysis-coach-brilliant-tag" data-testid="analysis-brilliant-tag"><Sparkles size={12} aria-hidden="true" /> Brilliant</span>}
          {showMotifBadge && (
            <span
              className={`analysis-coach-motif-tag${isProgressive && !bestMoveRevealed ? ' is-threat-tag' : ''}`}
              data-testid="analysis-motif-tag"
            >
              {displayBadge}
            </span>
          )}
          {record && <span className="analysis-coach-eval" data-testid="analysis-coach-eval">
            <span>{evalText(before)}</span><ArrowRight size={12} aria-hidden="true" /><span>{evalText(after)}</span>
          </span>}
        </div>
        <p className="analysis-coach-headline" data-testid="analysis-coach-headline">{displayHeadline}</p>
        {isProgressive && !bestMoveRevealed && tacticalThreat?.threatMoveSan && (
          <div className="coach-threat-reply" data-testid="coach-threat-reply">
            <span>Threatening reply:</span>
            <code>{tacticalThreat.threatMoveSan}</code>
          </div>
        )}
        {isProgressive && bestMoveRevealed && hasBestMove && (
          <div className="coach-top-line" data-testid="coach-top-line">
            <div className="coach-top-line-head">
              <Target size={13} aria-hidden="true" />
              <span>Best move:</span>
              <code>{bestMoveSanVal || bestMoveUciVal}</code>
            </div>
            {topEngineLine && <p className="coach-top-line-pv" data-testid="coach-top-line-pv">{topEngineLine}</p>}
          </div>
        )}
        {!isProgressive && feedback.followup && <p className="analysis-coach-followup" data-testid="analysis-coach-followup">{feedback.followup}</p>}
        {isProgressive && hasBestMove && onToggleBestMove && (
          <div className="coach-disclosure-row">
            <button
              type="button"
              className={`coach-best-pill${bestMoveRevealed ? ' is-revealed' : ''}`}
              data-testid="coach-toggle-best-move"
              aria-pressed={bestMoveRevealed}
              onClick={onToggleBestMove}
            >
              {bestMoveRevealed ? <EyeOff size={13} aria-hidden="true" /> : <Eye size={13} aria-hidden="true" />}
              <span>{bestMoveRevealed ? 'Hide Best Move' : 'Show Best Move'} <span className="coach-best-pill-key">(Space)</span></span>
            </button>
          </div>
        )}
        {syzygyOverridden && (
          <div className="syzygy-provenance" data-testid="syzygy-provenance" title={syzygyDetail}>
            <ShieldCheck size={13} aria-hidden="true" />
            <span>
              <strong>Syzygy tablebase</strong> · {syzygyDetail}
              {syzygyPrevLabel && syzygy.previousType !== type ? ` (was ${syzygyPrevLabel})` : ''}
            </span>
          </div>
        )}
      </div>
    </div>
    {(record || nextMistakeIndex !== null) && (
      <div className="analysis-coach-actions">
        {record && <button type="button" className={retryPrimary ? 'primary' : 'secondary'} data-testid="analysis-retry-move" onClick={onRetry} disabled={!canRetry} aria-label={`Retry this move, ${moveLabel(record)}`}>Retry this move</button>}
        {record && aiEnabled && <button type="button" className="secondary" data-testid="analysis-explain" onClick={onExplain} aria-label="Explain this move in the AI coach chat"><Sparkles size={13} aria-hidden="true" /> Explain with AI</button>}
        <button type="button" className={retryPrimary ? 'secondary' : 'primary'} data-testid="analysis-next-mistake" onClick={onNext} disabled={nextMistakeIndex === null} aria-label="Go to the next mistake">Next mistake</button>
      </div>
    )}
  </section>;
}

function MoveRow({ row, selectedIndex, onSelect }) {
  const cell = (entry) => {
    if (!entry) return <span className="analysis-move-empty" aria-hidden="true" />;
    const type = entry.record.classification?.type;
    const active = entry.index === selectedIndex;
    return <button type="button" className={`analysis-move${active ? ' is-active' : ''}`} data-ply={entry.index} data-testid="analysis-move" onClick={() => onSelect(entry.index)} aria-current={active ? 'true' : undefined} aria-label={`${moveLabel(entry.record)}${NOTABLE_BADGE_TYPES.has(type) ? `, ${MOVE_QUALITY_PRESENTATION[type].label}` : ''}`}>
      <span className="analysis-move-san">{entry.record.san}</span>
      <QualityBadge type={type} />
    </button>;
  };
  return <div className="analysis-move-row" role="listitem">
    <span className="analysis-move-number" aria-hidden="true">{row.number}.</span>
    {cell(row.white)}
    {cell(row.black)}
  </div>;
}

function MovesTab({
  records, rows, selectedIndex, onSelect, onRetry, onExplain, onNext, nextMistakeIndex,
  filter, setFilter, meColor, listRef, brilliantBurstKey = 0, syzygyProbing = false,
  effectiveType = null, bestMoveRevealed = false, onToggleBestMove,
  deepActive = false, deepLoading = false, deepProgress = null, deepError = '', deepData = null,
  deepLineUci = null, onSelectDeepLine, onToggleDeep, aiSettings = null
}) {
  const record = selectedIndex >= 0 ? records[selectedIndex] : null;
  const filteredRows = filter === 'mistakes'
    ? rows.filter((row) => [row.white, row.black].some((entry) => entry && RETRYABLE_TYPES.has(entry.record.classification?.type)))
    : rows;
  return <div className="analysis-tab-body">
    <MoveCoachCard
      record={record}
      records={records}
      selectedIndex={selectedIndex}
      meColor={meColor}
      canRetry={retryable(record)}
      nextMistakeIndex={nextMistakeIndex}
      onRetry={onRetry}
      onExplain={onExplain}
      onNext={onNext}
      brilliantBurstKey={brilliantBurstKey}
      effectiveType={effectiveType}
      bestMoveRevealed={bestMoveRevealed}
      onToggleBestMove={onToggleBestMove}
      aiSettings={aiSettings}
    />
    <DeepAnalysisCard
      active={deepActive}
      loading={deepLoading}
      progress={deepProgress}
      error={deepError}
      data={deepData}
      record={record}
      selectedLineUci={deepLineUci}
      onSelectLine={onSelectDeepLine}
      onToggle={onToggleDeep}
    />
    <div className="analysis-filter-row">
      <div className="analysis-segmented" role="group" aria-label="Move filter">
        <button type="button" className={filter === 'all' ? 'is-active' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All moves</button>
        <button type="button" className={filter === 'mistakes' ? 'is-active' : ''} aria-pressed={filter === 'mistakes'} onClick={() => setFilter('mistakes')}>Only mistakes</button>
      </div>
      {syzygyProbing && (
        <span className="analysis-syzygy-status" data-testid="analysis-syzygy-status" role="status" aria-live="polite">
          <Loader2 size={11} className="gr-spin" aria-hidden="true" />
          <span>Checking tablebases…</span>
        </span>
      )}
    </div>
    <div className="analysis-move-list" data-testid="analysis-move-list" ref={listRef} role="list" aria-label="Reviewed moves">
      {filteredRows.length
        ? filteredRows.map((row) => <MoveRow key={`row-${row.number}`} row={row} selectedIndex={selectedIndex} onSelect={onSelect} />)
        : <p className="analysis-empty">No mistakes in this game.</p>}
    </div>
  </div>;
}

function KeyMomentCard({ moment, ordinal, record, records, review, selected, focused, meColor, onSelect, onRetry, aiSettings = null }) {
  const type = record?.classification?.type;
  const isProgressive = isProgressiveDisclosureMove(record, type);
  const before = evaluationAt(record, 'before', meColor || 'w');
  const after = evaluationAt(record, 'after', meColor || 'w');
  const best = bestSan(record);
  const loss = Number(record?.classification?.winDrop);
  const lossLabel = Number.isFinite(loss) && loss > 0 ? `Win chance lost: ${loss.toFixed(1)} percentage points` : 'Win chance loss unavailable';
  const feedback = useMemo(() => feedbackFor(record, records, moment.index), [record, records, moment.index]);
  const tacticalThreat = useMemo(
    () => (isProgressive ? analyzeTacticalThreat(record, type) : null),
    [isProgressive, record, type]
  );
  const badge = isProgressive ? (tacticalThreat?.badge || '') : feedback.badge;
  const headline = isProgressive ? (tacticalThreat?.message || feedback.headline) : feedback.headline;
  return <div className={`analysis-key-moment${selected ? ' is-selected' : ''}${focused ? ' is-focused' : ''}`} role="listitem" data-ply={moment.index} data-testid="analysis-key-moment" aria-current={selected ? 'true' : undefined} onClick={() => onSelect(moment.index)}>
    <span className={`analysis-key-marker ${type || 'unclassified'}`} aria-hidden="true">{ordinal}</span>
    <div className="analysis-key-head">
      <strong>{moveLabel(record)}</strong>
      <QualityBadge type={type} />
      {badge && <span className={`analysis-coach-motif-tag${isProgressive ? ' is-threat-tag' : ''}`}>{badge}</span>}
      {!isProgressive && best ? <span className="analysis-key-best">Best was {best}</span> : null}
    </div>
    <p>{headline}</p>
    {!isProgressive && feedback.followup && <p className="analysis-coach-followup">{feedback.followup}</p>}
    <div className="analysis-key-evals">
      <span>{evalText(before)}</span>
      <span className={`analysis-key-loss ${type || 'unclassified'}`} role="img" aria-label={lossLabel} title={lossLabel}>
        <i style={{ width: `${Number.isFinite(loss) && loss > 0 ? Math.min(100, Math.max(2, loss)) : 0}%` }} />
      </span>
      <span>{evalText(after)}</span>
    </div>
    <div className="analysis-key-actions">
      <button type="button" className="secondary compact" tabIndex={-1} disabled={!retryable(record)} onClick={(event) => { event.stopPropagation(); onRetry(record); }} aria-label={`Retry the position at ${moveLabel(record)}`}>Retry</button>
      <button type="button" className="secondary compact" tabIndex={-1} onClick={(event) => { event.stopPropagation(); onSelect(moment.index); }} aria-label={`Show ${moveLabel(record)} on the board`}>Show on board</button>
    </div>
    <AiExplainButton
      aiSettings={aiSettings}
      prompt={buildKeyMomentAiPrompt(record, review, headline)}
      review={review}
      label="Explain more with AI"
      testId={`ai-explain-more-moment-${moment.index}`}
      compact
    />
  </div>;
}

function KeyMomentsTab({ moments, records, review, selectedIndex, meColor, filter, setFilter, onSelect, onRetry, onRetryAll, aiSettings = null }) {
  const filtered = useMemo(() => moments.filter((moment) => {
    if (filter === 'mine') return meColor && moment.color === meColor;
    if (filter === 'opponent') return meColor && moment.color !== meColor;
    return true;
  }), [moments, filter, meColor]);
  const [focusIndex, setFocusIndex] = useState(0);
  const listRef = useRef(null);
  useEffect(() => {
    setFocusIndex((current) => Math.max(0, Math.min(filtered.length - 1, current)));
  }, [filtered.length]);
  const focusCard = (index) => {
    const next = Math.max(0, Math.min(filtered.length - 1, index));
    setFocusIndex(next);
    listRef.current?.querySelector(`[data-ply="${filtered[next]?.index}"]`)?.scrollIntoView({ block: 'nearest' });
  };
  const onKeyDown = (event) => {
    if (!filtered.length) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); focusCard(focusIndex + 1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); focusCard(focusIndex - 1); }
    else if (event.key === 'Home') { event.preventDefault(); focusCard(0); }
    else if (event.key === 'End') { event.preventDefault(); focusCard(filtered.length - 1); }
    else if (event.key === 'Enter') { event.preventDefault(); onSelect(filtered[focusIndex].index); }
  };
  const retryCount = filtered.filter((moment) => retryable(records[moment.index])).length;
  return <div className="analysis-tab-body">
    <div className="analysis-key-filter">
      <div className="analysis-segmented" role="group" aria-label="Key moment filter">
        <button type="button" className={filter === 'mine' ? 'is-active' : ''} aria-pressed={filter === 'mine'} disabled={!meColor} onClick={() => setFilter('mine')}>Yours</button>
        <button type="button" className={filter === 'opponent' ? 'is-active' : ''} aria-pressed={filter === 'opponent'} disabled={!meColor} onClick={() => setFilter('opponent')}>Opponent&apos;s</button>
        <button type="button" className={filter === 'both' ? 'is-active' : ''} aria-pressed={filter === 'both'} onClick={() => setFilter('both')}>Both</button>
      </div>
      <p className="analysis-key-hint">Tap a card to jump the board there</p>
    </div>
    <div className="analysis-key-list" data-testid="analysis-key-list" ref={listRef} role="list" tabIndex={0} onKeyDown={onKeyDown} aria-label="Key moments. Use Up and Down to move between cards and Enter to show one on the board." data-loss-bar-widths={filtered.map((moment) => String(Number(records[moment.index]?.classification?.winDrop) || 0)).join(',')}>
      {filtered.length
        ? filtered.map((moment, index) => <KeyMomentCard key={moment.index} moment={moment} ordinal={index + 1} record={records[moment.index]} records={records} review={review} selected={moment.index === selectedIndex} focused={index === focusIndex} meColor={meColor} onSelect={onSelect} onRetry={onRetry} aiSettings={aiSettings} />)
        : <p className="analysis-empty">No key moments for this filter.</p>}
    </div>
    <button type="button" className="primary analysis-retry-all" data-testid="analysis-retry-all" disabled={!retryCount} onClick={onRetryAll}>
      <Target size={15} aria-hidden="true" /> Retry all {retryCount} mistake{retryCount === 1 ? '' : 's'}
    </button>
  </div>;
}

function RetryPractice({ records, startRecord, libraryItemId = null, onAttempt, onExit }) {
  const initialQueue = useMemo(() => {
    const base = records.filter(retryable);
    const startIdx = Math.max(0, base.findIndex((record) => record === startRecord || record.ply === startRecord?.ply));
    return startIdx > 0 ? [...base.slice(startIdx), ...base.slice(0, startIdx)] : base;
  }, [records, startRecord]);
  const [queue, setQueue] = useState(initialQueue);
  const [index, setIndex] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [feedbackDetail, setFeedbackDetail] = useState('');
  const [checking, setChecking] = useState(false);
  const [firstTry, setFirstTry] = useState(true);
  const [showSolution, setShowSolution] = useState(false);
  const [revision, setRevision] = useState(0);
  const [repeatCount, setRepeatCount] = useState(0);
  const startedAt = useRef(Date.now());
  const requestIdRef = useRef(0);
  const retryControllerRef = useRef(null);
  const current = queue[index];

  useEffect(() => () => {
    retryControllerRef.current?.abort();
    retryControllerRef.current = null;
  }, []);

  useEffect(() => {
    startedAt.current = Date.now();
  }, [index, revision]);

  const recordOutcome = (record, solved, solvedFirstTry) => {
    if (!record) return;
    const puzzleKey = libraryItemId !== null ? `${libraryItemId}-${record.ply}` : `review-${record.ply}`;
    if (libraryItemId !== null) {
      const updated = recordBlunderRepeat(readBlunderRepeat(), puzzleKey, solved, { firstTry: solvedFirstTry });
      saveBlunderRepeat(updated);
    }
    const seconds = Math.max(1, Math.round((Date.now() - startedAt.current) / 1000));
    onAttempt?.({ ...record, puzzleKey }, solved, seconds, 'training');
  };

  const retryMove = async (move, nextFen) => {
    if (!current || checking) return;
    const expected = bestUci(current) || '';
    const playedUci = move.lan || `${move.from}${move.to}${move.promotion || ''}`;
    const isExactBest = Boolean(
      (expected && playedUci === expected)
      || (current.classification?.bestMove && move.san === current.classification.bestMove)
    );
    if (isExactBest) {
      setFeedback('correct');
      setFeedbackDetail('You found the top engine move.');
      recordOutcome(current, true, firstTry);
      return;
    }
    if (playedUci === current.uci) {
      setFeedback('incorrect');
      setFeedbackDetail(`That repeats the game move (${current.san}). Try a stronger move.`);
      setFirstTry(false);
      recordOutcome(current, false, false);
      return;
    }
    retryControllerRef.current?.abort();
    const controller = new AbortController();
    retryControllerRef.current = controller;
    const reqId = ++requestIdRef.current;
    setChecking(true);
    setFeedback('');
    setFeedbackDetail('');
    try {
      const afterEval = await analyzePosition(nextFen, { depth: 10, signal: controller.signal, fallback: 'Stockfish could not check this retry move.' });
      if (controller.signal.aborted || reqId !== requestIdRef.current) return;
      const beforeEval = current.engineBefore?.rawCp !== undefined
        ? current.engineBefore
        : { rawCp: Number(current.classification?.beforeCp ?? 0), bestMove: bestSan(current), bestMoveUci: expected };
      const classification = classifyBlunderFixMove({ ...current, san: move.san, uci: playedUci, fen: nextFen }, beforeEval, afterEval);
      const label = MOVE_QUALITY_PRESENTATION[classification.type]?.label || classification.type;
      if (isBlunderFixAccepted(classification)) {
        setFeedback('correct');
        setFeedbackDetail(`${move.san} is rated ${label} by Stockfish.`);
        recordOutcome(current, true, firstTry);
      } else {
        setFeedback('incorrect');
        setFeedbackDetail(`${move.san} is rated ${label}. Try again or check the solution.`);
        setFirstTry(false);
        recordOutcome(current, false, false);
      }
    } catch (error) {
      if (controller.signal.aborted || error?.name === 'AbortError' || reqId !== requestIdRef.current) return;
      setFeedback('incorrect');
      setFeedbackDetail('Not the top engine move. Try again or view the solution.');
      setFirstTry(false);
      recordOutcome(current, false, false);
    } finally {
      if (retryControllerRef.current === controller) retryControllerRef.current = null;
      if (reqId === requestIdRef.current) setChecking(false);
    }
  };

  const next = () => {
    retryControllerRef.current?.abort();
    retryControllerRef.current = null;
    requestIdRef.current += 1;
    setChecking(false);
    const shouldRepeat = current && !firstTry && !queue.slice(index + 1).some((item) => item.ply === current.ply);
    const nextQueue = shouldRepeat ? [...queue, current] : queue;
    if (shouldRepeat) {
      setQueue(nextQueue);
      setRepeatCount((count) => count + 1);
    }
    if (index >= nextQueue.length - 1) { onExit(); return; }
    setIndex((value) => value + 1);
    setFeedback('');
    setFeedbackDetail('');
    setFirstTry(true);
    setShowSolution(false);
  };

  return <div className="analysis-practice" data-testid="game-report-practice">
    <div className="analysis-practice-head">
      <div><span className="eyebrow">Practice mode</span><h2>Find a better move</h2></div>
      <button type="button" className="secondary compact" onClick={onExit}><X size={15} aria-hidden="true" /> Exit practice</button>
    </div>
    {current && <p className="analysis-practice-brief">You played <strong>{current.san}</strong>. Find a better move for {colourName(current.color)}.</p>}
    {current && <p className="analysis-practice-count">Mistake {index + 1} of {queue.length}{repeatCount > 0 ? ` · ${repeatCount} queued to repeat` : ''}</p>}
    {current && <div className="analysis-practice-board"><Board key={`${index}-${revision}`} fen={current.prevFen || START_FEN} orientation={current.color === 'b' ? 'b' : 'w'} onMove={checking || feedback === 'correct' ? undefined : retryMove} /></div>}
    {current && <div className="analysis-practice-card">
      {checking && <p role="status">Checking your move with Stockfish…</p>}
      {feedback === 'correct' && <div className="success">{feedbackDetail || 'Excellent! You found a strong improvement.'}</div>}
      {feedback === 'incorrect' && <div className="error">{feedbackDetail || 'Incorrect move. Try again or view the solution.'}</div>}
      {!feedback && !checking && <p>Play your improvement on the board. Any Good, Excellent, or Best move checked by Stockfish counts; missed positions repeat at the end.</p>}
      <div className="button-row">
        {feedback === 'correct' && <button type="button" className="primary compact" onClick={next}><SkipForward size={15} /> {index >= queue.length - 1 && firstTry ? 'Finish practice' : 'Next mistake'}</button>}
        {feedback === 'incorrect' && <button type="button" className="primary compact" onClick={() => { setFeedback(''); setFeedbackDetail(''); setRevision((value) => value + 1); }}>Try again</button>}
        {feedback !== 'correct' && <button type="button" className="secondary compact" onClick={() => { setFirstTry(false); setShowSolution(true); }}>Show solution</button>}
        <button type="button" className="ghost compact" onClick={next}><SkipForward size={15} /> Skip</button>
      </div>
      {showSolution && <div className="solution">Engine suggestion: <strong>{bestSan(current) || 'Unavailable'}</strong></div>}
    </div>}
    {!current && <p className="analysis-empty">No retryable mistakes in this game.</p>}
  </div>;
}

export function AnalysisWorkspace({ review, library = [], games = [], reviewingGame = null, initialPly = -1, onBackToSummary, onAttempt, aiSettings = null }) {
  const resolvedAi = aiSettings ?? readAISettings();
  const records = review.records || [];
  const headers = review.headers || {};
  const [selectedIndex, setSelectedIndex] = useState(initialPly >= 0 ? initialPly : -1);
  const [orientation, setOrientation] = useState(() => readBoardOrientation() || 'w');
  const [asideView, setAsideView] = useState('moves');
  const [moveFilter, setMoveFilter] = useState('all');
  const [momentFilter, setMomentFilter] = useState('both');
  const [autoPlaying, setAutoPlaying] = useState(false);
  const [timelineMove, setTimelineMove] = useState(null);
  const [variationMoves, setVariationMoves] = useState([]);
  const [variationLoading, setVariationLoading] = useState(false);
  const [variationError, setVariationError] = useState('');
  const [variationEval, setVariationEval] = useState(null);
  const [bestArrow, setBestArrow] = useState(false);
  const [practice, setPractice] = useState(null);
  const [boardResetKey, setBoardResetKey] = useState(0);
  const [exportStatus, setExportStatus] = useState('');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [brilliantNonce, setBrilliantNonce] = useState(0);
  const [outcomeBannerOpen, setOutcomeBannerOpen] = useState(false);
  const [outcomeNonce, setOutcomeNonce] = useState(0);
  const [deepAnalysis, setDeepAnalysis] = useState(false);
  const [deepLoading, setDeepLoading] = useState(false);
  const [deepError, setDeepError] = useState('');
  const [deepResult, setDeepResult] = useState(null);
  const [deepLineUci, setDeepLineUci] = useState(null);
  const [maiaElo, setMaiaElo] = useState(() => {
    const raw = Number(headers.WhiteElo || headers.BlackElo || 1500);
    return clampElo(Number.isFinite(raw) ? raw : 1500);
  });
  const [maiaLoading, setMaiaLoading] = useState(false);
  const [maiaError, setMaiaError] = useState('');
  const [maiaData, setMaiaData] = useState(null);
  const [maiaCompareArrows, setMaiaCompareArrows] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [drawerDragY, setDrawerDragY] = useState(0);
  const [drawerDragging, setDrawerDragging] = useState(false);
  const deckTouchStartYRef = useRef(null);
  const sheetTouchStartYRef = useRef(null);
  const deepCacheRef = useRef(new Map());
  const maiaCacheRef = useRef(new Map());
  const variationRequestId = useRef(0);
  const variationControllerRef = useRef(null);
  const exportTimerRef = useRef(null);
  const previousIndex = useRef(initialPly >= 0 ? initialPly : -1);
  const boardRef = useRef(null);
  const moveListRef = useRef(null);
  const shortcutsControlRef = useRef(null);

  useEffect(() => () => {
    variationControllerRef.current?.abort();
    variationControllerRef.current = null;
    if (exportTimerRef.current) {
      window.clearTimeout(exportTimerRef.current);
      exportTimerRef.current = null;
    }
    deepCacheRef.current.clear();
    maiaCacheRef.current.clear();
  }, []);

  useEffect(() => {
    deepCacheRef.current.clear();
    maiaCacheRef.current.clear();
  }, [review]);

  const reviewPgn = review?.pgn || '';
  const targetPgnKey = useMemo(() => {
    if (!reviewPgn) return '';
    try { return pgnKey(reviewPgn); } catch (_error) { return ''; }
  }, [reviewPgn]);

  const libraryItem = useMemo(() => {
    if (!targetPgnKey) return null;
    return library.find((entry) => {
      try { return entry?.review?.pgn && (entry.sourceKey === targetPgnKey || pgnKey(entry.review.pgn) === targetPgnKey); } catch (_error) { return false; }
    }) || null;
  }, [library, targetPgnKey]);

  const game = useMemo(() => {
    const byPgn = games.find((item) => item?.pgn === reviewPgn)
      || (targetPgnKey ? games.find((item) => {
        try { return item?.pgn && (item.sourceKey === targetPgnKey || pgnKey(item.pgn) === targetPgnKey); } catch (_error) { return false; }
      }) : null);
    if (byPgn) return byPgn;
    if (libraryItem) {
      const parsed = gameFromReview(libraryItem);
      if (parsed) return parsed;
    }
    if (reviewingGame?.userColor) return reviewingGame;
    return null;
  }, [games, libraryItem, reviewPgn, targetPgnKey, reviewingGame]);

  const meColor = useMemo(() => {
    const username = String(game?.username || '').toLowerCase();
    if (!username) return null;
    const white = String(headers.White || '').toLowerCase();
    const black = String(headers.Black || '').toLowerCase();
    if (username === white) return 'w';
    if (username === black) return 'b';
    return null;
  }, [game, headers.White, headers.Black]);

  useEffect(() => {
    if (meColor === 'b' || meColor === 'w') {
      setOrientation(meColor);
    } else {
      const saved = readBoardOrientation();
      setOrientation(saved || 'w');
    }
  }, [meColor]);

  useEffect(() => {
    const syncOrientation = (event) => {
      const next = normalizeBoardOrientation(event?.detail ?? readBoardOrientation());
      if (next) setOrientation(next);
    };
    const syncStorage = (event) => { if (event.key === BOARD_ORIENTATION_KEY) syncOrientation(); };
    window.addEventListener(BOARD_ORIENTATION_EVENT, syncOrientation);
    window.addEventListener('storage', syncStorage);
    return () => {
      window.removeEventListener(BOARD_ORIENTATION_EVENT, syncOrientation);
      window.removeEventListener('storage', syncStorage);
    };
  }, []);

  useEffect(() => {
    if (!shortcutsOpen) return undefined;
    const onOutside = (event) => {
      if (!shortcutsControlRef.current?.contains(event.target)) setShortcutsOpen(false);
    };
    document.addEventListener('pointerdown', onOutside);
    return () => document.removeEventListener('pointerdown', onOutside);
  }, [shortcutsOpen]);

  const flipBoard = () => setOrientation((value) => saveBoardOrientation(value === 'w' ? 'b' : 'w'));
  const toggleSound = () => saveInteractionPreferences({ sounds: !readInteractionPreferences().sounds });

  const reviewOutcome = useMemo(
    () => resolveReviewOutcome({ headers, game, meColor, summaries: review.summaries }),
    [headers, game, meColor, review.summaries]
  );

  const selectedRecord = selectedIndex >= 0 ? records[selectedIndex] : null;
  const selectedFen = selectedRecord?.fen || START_FEN;
  const maiaPositionFen = selectedRecord?.prevFen || selectedFen;
  const activeDeepData = deepAnalysis && deepResult?.fen === selectedFen ? deepResult : null;
  const evalSource = activeDeepData
    ? { rawCp: activeDeepData.rawCp, score: activeDeepData.score }
    : (selectedIndex >= 0 ? selectedRecord?.engineAfter : records[0]?.engineBefore);
  const evalForMe = describeEvaluationFor(evalSource, meColor || 'w');
  const selectedType = activeDeepData?.reclassification?.type || selectedRecord?.classification?.type || null;
  const selectedUci = selectedRecord?.uci;
  const qualityPresentation = selectedType ? MOVE_QUALITY_PRESENTATION[selectedType] : null;
  const reviewFeedback = selectedRecord && qualityPresentation && selectedUci && /^[a-h][1-8][a-h][1-8]/.test(selectedUci)
    ? { from: selectedUci.slice(0, 2), to: selectedUci.slice(2, 4), type: selectedType, icon: moveQualityIcon(selectedType), ...qualityPresentation }
    : null;
  const showMaiaArrows = asideView === 'maia' && maiaCompareArrows && Boolean(maiaData?.topHuman?.uci);
  const arrowUci = showMaiaArrows
    ? (maiaData?.engineBest?.uci || bestUci(selectedRecord))
    : deepLineUci
      ? deepLineUci
      : (bestArrow && selectedRecord ? bestUci(selectedRecord) : null);
  const humanArrowUci = showMaiaArrows ? maiaData?.topHuman?.uci || null : null;
  const isProgressiveMove = isProgressiveDisclosureMove(selectedRecord, selectedType);
  const threatArrowUci = useMemo(() => getThreatArrowUci(selectedRecord, {
    effectiveType: selectedType,
    bestMoveRevealed: bestArrow,
    suppressed: showMaiaArrows || Boolean(deepLineUci) || variationMoves.length > 0
  }), [selectedRecord, selectedType, bestArrow, showMaiaArrows, deepLineUci, variationMoves.length]);
  const boardFen = (showMaiaArrows && selectedRecord?.prevFen)
    ? selectedRecord.prevFen
    : (bestArrow && arrowUci && !deepLineUci && selectedRecord?.prevFen ? selectedRecord.prevFen : selectedFen);
  const topColor = orientation === 'b' ? 'w' : 'b';
  const bottomColor = orientation === 'b' ? 'b' : 'w';

  const [deepProgress, setDeepProgress] = useState(null);

  useEffect(() => {
    setDeepLineUci(null);
    setDeepProgress(null);
    if (!deepAnalysis) {
      setDeepLoading(false);
      setDeepError('');
      return undefined;
    }
    const cacheKey = `${selectedFen}|${selectedRecord?.prevFen || ''}|${selectedRecord?.uci || ''}`;
    if (deepCacheRef.current.has(cacheKey)) {
      const cached = deepCacheRef.current.get(cacheKey);
      putBoundedMap(deepCacheRef.current, cacheKey, cached);
      setDeepResult(cached);
      setDeepLoading(false);
      setDeepError('');
      return undefined;
    }
    const controller = new AbortController();
    setDeepLoading(true);
    setDeepError('');
    const moverElo = selectedRecord?.playerElo
      || (selectedRecord?.color === 'w' ? headers?.WhiteElo : selectedRecord?.color === 'b' ? headers?.BlackElo : undefined);
    let lastDeepPublish = 0;
    deepAnalyzePosition(
      {
        fen: selectedFen,
        prevFen: selectedRecord?.prevFen,
        playedUci: selectedRecord?.uci,
        san: selectedRecord?.san,
        ply: selectedRecord?.ply,
        depth: 20,
        multiPv: 3,
        playerElo: moverElo
      },
      {
        signal: controller.signal,
        onUpdate: (update) => {
          if (controller.signal.aborted) return;
          const now = Date.now();
          if (now - lastDeepPublish < 120 && Number(update?.depth || 0) < 20) return;
          lastDeepPublish = now;
          setDeepProgress(update);
        }
      }
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        putBoundedMap(deepCacheRef.current, cacheKey, data);
        setDeepResult(data);
        setDeepProgress(null);
        setDeepLoading(false);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setDeepError(error.message || 'Deep Stockfish analysis failed.');
        setDeepProgress(null);
        setDeepLoading(false);
      });
    return () => controller.abort();
  }, [deepAnalysis, selectedFen, selectedRecord?.prevFen, selectedRecord?.uci, selectedRecord?.san, selectedRecord?.ply]);

  useEffect(() => {
    if (asideView !== 'maia') return undefined;
    const played = selectedRecord?.uci || '';
    const cacheKey = `${maiaElo}|${maiaPositionFen}|${played}`;
    if (maiaCacheRef.current.has(cacheKey)) {
      const cached = maiaCacheRef.current.get(cacheKey);
      putBoundedMap(maiaCacheRef.current, cacheKey, cached);
      setMaiaData(cached);
      setMaiaLoading(false);
      setMaiaError('');
      return undefined;
    }
    const controller = new AbortController();
    setMaiaLoading(true);
    setMaiaError('');
    const engineLines = [];
    const altSource = selectedRecord?.engineBefore?.alternatives || records[0]?.engineBefore?.alternatives || [];
    for (const alt of altSource) {
      if (alt?.bestMoveUci && Number.isFinite(Number(alt.rawCp))) {
        engineLines.push({ bestMoveUci: alt.bestMoveUci, rawCp: Number(alt.rawCp), pv: alt.pv });
      }
    }
    if (!engineLines.length && selectedRecord?.engineBefore?.bestMoveUci) {
      engineLines.push({
        bestMoveUci: selectedRecord.engineBefore.bestMoveUci,
        rawCp: Number(selectedRecord.engineBefore.rawCp || 0),
        pv: selectedRecord.engineBefore.pv
      });
    }
    compareMaiaMoves(
      { fen: maiaPositionFen, targetElo: maiaElo, engineLines, playedUci: played },
      { signal: controller.signal }
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        putBoundedMap(maiaCacheRef.current, cacheKey, data);
        setMaiaData(data);
        setMaiaLoading(false);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setMaiaError(error.message || 'Could not compute Maia comparison.');
        setMaiaLoading(false);
      });
    return () => controller.abort();
  }, [asideView, maiaElo, maiaPositionFen, selectedRecord?.uci, selectedRecord?.engineBefore, records]);

  useEffect(() => {
    const onDeepKey = (event) => {
      if (practice || event.metaKey || event.ctrlKey || event.altKey) return;
      const tag = event.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) return;
      if (event.key === 'd' || event.key === 'D') {
        event.preventDefault();
        setDeepAnalysis((v) => !v);
      }
    };
    window.addEventListener('keydown', onDeepKey);
    return () => window.removeEventListener('keydown', onDeepKey);
  }, [practice]);

  const moveRows = useMemo(() => records.reduce((rows, record, index) => {
    const row = rows[rows.length - 1];
    if (record.color === 'w' || !row || row.black || row.number !== record.moveNumber) {
      rows.push({ number: record.moveNumber, white: record.color === 'w' ? { record, index } : null, black: record.color === 'b' ? { record, index } : null });
    } else {
      row.black = { record, index };
    }
    return rows;
  }, []), [records]);

  const keyMoments = useMemo(() => deriveKeyMoments(records).sort((left, right) => left.index - right.index), [records]);
  const nextMistakeIndex = useMemo(() => records.findIndex((record, index) => index > selectedIndex && retryable(record)), [records, selectedIndex]);
  const nextMistake = nextMistakeIndex >= 0 ? nextMistakeIndex : records.findIndex((record) => retryable(record));
  const selectedOpeningName = selectedRecord && selectedType === 'book' ? bookOpeningName(records, selectedIndex) : null;
  const bubbleLine = coachBubbleLine(selectedRecord, selectedOpeningName);

  const clearVariation = ({ reset = false } = {}) => {
    variationControllerRef.current?.abort();
    variationControllerRef.current = null;
    variationRequestId.current += 1;
    setVariationMoves([]);
    setVariationLoading(false);
    setVariationError('');
    setVariationEval(null);
    if (reset) setBoardResetKey((value) => value + 1);
  };

  const selectPosition = (index) => {
    if (variationMoves.length) clearVariation({ reset: true });
    setPractice(null);
    setBestArrow(false);
    setAutoPlaying(false);
    setMobileSheetOpen(false);
    setSelectedIndex(index);
  };

  const selectKeyMoment = (index) => {
    if (variationMoves.length) clearVariation({ reset: true });
    setPractice(null);
    setAutoPlaying(false);
    setMobileSheetOpen(false);
    setBestArrow(false);
    setSelectedIndex(index);
  };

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
      const landed = selectedIndex >= 0 ? records[selectedIndex] : null;
      if (landed) {
        playReviewStepSound(landed);
        if (landed.classification?.type === 'brilliant') {
          setBrilliantNonce((value) => value + 1);
        }
      }
      const reachedFinal = records.length > 0 && selectedIndex === records.length - 1 && previous < records.length - 1;
      if (reachedFinal && reviewOutcome) {
        setOutcomeNonce((value) => value + 1);
        setOutcomeBannerOpen(true);
        playReviewOutcomeSound(reviewOutcome.outcome);
      } else if (selectedIndex < records.length - 1) {
        setOutcomeBannerOpen(false);
      }
    }
    previousIndex.current = selectedIndex;
  }, [selectedIndex, records, reviewOutcome]);

  useEffect(() => {
    if (!autoPlaying) return undefined;
    if (selectedIndex >= records.length - 1) { setAutoPlaying(false); return undefined; }
    const timer = window.setTimeout(() => {
      clearVariation();
      setSelectedIndex((value) => Math.min(records.length - 1, value + 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [autoPlaying, selectedIndex, records.length]);

  useEffect(() => {
    const list = moveListRef.current;
    if (!list) return;
    if (selectedIndex < 0) { list.scrollTop = 0; return; }
    list.querySelector(`[data-ply="${selectedIndex}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex, asideView]);

  // Keep the board itself as the only tab stop for keyboard stepping: the
  // cm-chessboard accessibility layer would otherwise add a second stop.
  useEffect(() => {
    const host = boardRef.current;
    if (!host) return undefined;
    const apply = () => {
      const svg = host.querySelector('svg.cm-chessboard');
      if (svg) {
        if (svg.getAttribute('tabindex') !== '-1') svg.setAttribute('tabindex', '-1');
        if (svg.dataset.analysisBoard !== 'true') svg.dataset.analysisBoard = 'true';
      }
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(host, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [orientation]);

  const analysisLayoutRef = useRef(null);
  useGlobalBoardShortcuts({
    containerRef: boardRef,
    controlsRef: analysisLayoutRef,
    enabled: !practice && records.length > 0,
    allowBodyFocus: true,
    onPrev: () => { setAutoPlaying(false); selectPosition(Math.max(-1, selectedIndex - 1)); },
    onNext: () => { setAutoPlaying(false); selectPosition(Math.min(records.length - 1, selectedIndex + 1)); },
    onFirst: () => { setAutoPlaying(false); selectPosition(-1); },
    onLast: () => { setAutoPlaying(false); selectPosition(records.length ? records.length - 1 : -1); },
    onTogglePlay: () => {
      if (isProgressiveMove && bestUci(selectedRecord)) {
        setAutoPlaying(false);
        setBestArrow((value) => !value);
        return;
      }
      setAutoPlaying((playing) => !playing);
      setSelectedIndex((value) => value >= records.length - 1 ? -1 : value);
    },
    onFlip: flipBoard,
    onToggleSound: toggleSound,
    onToggleBest: () => { if (selectedRecord && bestUci(selectedRecord)) setBestArrow((value) => !value); },
    onNextMistake: () => { if (nextMistake >= 0) selectPosition(nextMistake); },
    onRetry: () => { if (retryable(selectedRecord)) startPractice(selectedRecord); },
    onToggleShortcuts: () => setShortcutsOpen((open) => !open),
    onEscape: () => {
      if (shortcutsOpen) setShortcutsOpen(false);
      else if (outcomeBannerOpen) setOutcomeBannerOpen(false);
    }
  });

  const moveVariation = async (move, fen) => {
    variationControllerRef.current?.abort();
    const controller = new AbortController();
    variationControllerRef.current = controller;
    const requestId = ++variationRequestId.current;
    setVariationMoves((moves) => [...moves, move.san]);
    setVariationLoading(true); setVariationError(''); setVariationEval(null);
    try {
      const data = await analyzePosition(fen, { depth: 10, signal: controller.signal, fallback: 'Stockfish could not analyze this variation.' });
      if (!controller.signal.aborted && requestId === variationRequestId.current) setVariationEval(data);
    } catch (error) {
      if (!controller.signal.aborted && error?.name !== 'AbortError' && requestId === variationRequestId.current) {
        setVariationError(error.message || 'Stockfish could not analyze this variation.');
      }
    } finally {
      if (variationControllerRef.current === controller) variationControllerRef.current = null;
      if (requestId === variationRequestId.current) setVariationLoading(false);
    }
  };

  const explain = () => {
    queueCoachQuestion(selectedRecord
      ? `Please explain the position after ${moveLabel(selectedRecord)} (${MOVE_QUALITY_PRESENTATION[selectedType]?.label || 'played move'}). What were the key ideas and what should have been played?`
      : 'What should I focus on when reviewing this game?', { returnToReview: true });
    window.history.pushState({}, '', '/coach');
    window.dispatchEvent(new Event('popstate'));
  };

  const exportPgn = () => {
    try {
      downloadAnnotatedPgn(review);
      setExportStatus('Exported');
    } catch (_error) {
      setExportStatus('Export failed');
    }
    if (exportTimerRef.current) window.clearTimeout(exportTimerRef.current);
    exportTimerRef.current = window.setTimeout(() => {
      exportTimerRef.current = null;
      setExportStatus('');
    }, 2200);
  };

  const startPractice = (record, customRecords = null) => {
    if (!retryable(record)) return;
    setPractice({ record, records: customRecords || records, nonce: Date.now() });
  };
  const startPracticeAll = () => {
    const filteredRecords = records.filter((record) => {
      if (!retryable(record)) return false;
      if (momentFilter === 'mine' && meColor) return record.color === meColor;
      if (momentFilter === 'opponent' && meColor) return record.color !== meColor;
      return true;
    });
    if (filteredRecords.length) startPractice(filteredRecords[0], filteredRecords);
  };

  const engine = useEngineHealth();
  const meta = analysisMeta(game, headers, meColor);
  const mobileFeedback = useMemo(() => feedbackFor(selectedRecord, records, selectedIndex), [selectedRecord, records, selectedIndex]);
  const mobileThreat = useMemo(
    () => (isProgressiveMove ? analyzeTacticalThreat(selectedRecord, selectedType) : null),
    [isProgressiveMove, selectedRecord, selectedType]
  );
  const mobileEvalBefore = evaluationAt(selectedRecord, 'before', meColor || 'w');
  const mobileEvalAfter = evaluationAt(selectedRecord, 'after', meColor || 'w');
  const mobileBestSan = bestSan(selectedRecord);
  const mobileTopLine = useMemo(
    () => (isProgressiveMove && bestArrow && mobileBestSan ? formatTopEngineLine(selectedRecord, mobileBestSan) : ''),
    [isProgressiveMove, bestArrow, selectedRecord, mobileBestSan]
  );
  const mobileCanShowBest = Boolean(selectedRecord && bestUci(selectedRecord));
  const mobileMatchTitle = `${headers.White || 'White'} vs ${headers.Black || 'Black'}`;

  const handleDeckTouchStart = (event) => {
    deckTouchStartYRef.current = event.touches?.[0]?.clientY ?? null;
  };
  const handleDeckTouchEnd = (event) => {
    const startY = deckTouchStartYRef.current;
    deckTouchStartYRef.current = null;
    const endY = event.changedTouches?.[0]?.clientY;
    if (startY != null && endY != null && endY - startY < -32) {
      setMobileSheetOpen(true);
    }
  };
  const handleSheetTouchStart = (event) => {
    sheetTouchStartYRef.current = event.touches?.[0]?.clientY ?? null;
    setDrawerDragging(true);
  };
  const handleSheetTouchMove = (event) => {
    const startY = sheetTouchStartYRef.current;
    const currentY = event.touches?.[0]?.clientY;
    if (startY == null || currentY == null) return;
    setDrawerDragY(Math.max(0, currentY - startY));
  };
  const handleSheetTouchEnd = () => {
    sheetTouchStartYRef.current = null;
    setDrawerDragging(false);
    if (drawerDragY > 64) {
      setMobileSheetOpen(false);
      setPractice(null);
    }
    setDrawerDragY(0);
  };

  return <div className="review-screen analysis-screen" data-testid="analysis-screen">
    <header className="analysis-mobile-header" data-testid="analysis-mobile-header">
      {onBackToSummary ? (
        <button
          type="button"
          className="analysis-mobile-back"
          data-testid="analysis-mobile-back"
          onClick={() => { setPractice(null); clearVariation({ reset: true }); onBackToSummary(); }}
          aria-label="Back to post-game report"
        >
          <ChevronLeft size={16} aria-hidden="true" />
          <span>Report</span>
        </button>
      ) : <span className="analysis-mobile-header-spacer" aria-hidden="true" />}
      <strong className="analysis-mobile-title" title={mobileMatchTitle}>{mobileMatchTitle}</strong>
      <div className="analysis-mobile-header-actions">
        <button
          type="button"
          className={`analysis-mobile-util-btn${mobileSheetOpen ? ' is-active' : ''}`}
          data-testid="analysis-mobile-moves"
          onClick={() => setMobileSheetOpen((open) => !open)}
          aria-label="Open move list and insights"
          aria-expanded={mobileSheetOpen}
        >
          <List size={16} aria-hidden="true" />
        </button>
        <BoardAppearanceControl />
      </div>
    </header>
    <div className="analysis-layout" ref={analysisLayoutRef}>
      <section className="analysis-main" aria-label="Analysis board and moves">
        <div className="analysis-board-column">
          <div className="analysis-mobile-hud" data-testid="analysis-mobile-hud" aria-live="polite">
            {selectedRecord ? (
              <>
                <div className="analysis-mobile-hud-head">
                  {selectedType ? <QualityBadge type={selectedType} /> : <span className="analysis-coach-dot" aria-hidden="true" />}
                  <strong className="analysis-mobile-move" data-testid="analysis-mobile-move">{moveLabel(selectedRecord)}</strong>
                  {qualityPresentation?.label && <span className={`analysis-mobile-verdict is-${selectedType}`}>{qualityPresentation.label}</span>}
                  <span className="analysis-mobile-eval-shift">
                    <span>{evalText(mobileEvalBefore)}</span>
                    <ArrowRight size={11} aria-hidden="true" />
                    <span>{evalText(mobileEvalAfter)}</span>
                  </span>
                </div>
                <p className="analysis-mobile-explanation" data-testid="analysis-mobile-explanation">
                  {isProgressiveMove ? (mobileThreat?.message || mobileFeedback.headline) : mobileFeedback.headline}
                </p>
                {isProgressiveMove && bestArrow && mobileBestSan && (
                  <div className="coach-top-line" data-testid="mobile-coach-top-line">
                    <div className="coach-top-line-head">
                      <Target size={12} aria-hidden="true" />
                      <span>Best move:</span>
                      <code>{mobileBestSan}</code>
                    </div>
                    {mobileTopLine && <p className="coach-top-line-pv">{mobileTopLine}</p>}
                  </div>
                )}
              </>
            ) : (
              <div className="analysis-mobile-hud-empty" data-testid="analysis-mobile-hud-empty">
                <strong>Starting position</strong>
                <span>Tap Next to step through your game with the coach.</span>
              </div>
            )}
          </div>
          <AnalysisPlayer colour={topColor} headers={headers} meColor={meColor} />
          <div className="analysis-board-row">
            <div className="analysis-eval" data-testid="analysis-eval-block">
              <span className="analysis-eval-value" data-testid="analysis-eval-value">{evalForMe?.label || '—'}</span>
              <EvalBarForSide evaluation={evalSource} orientation={orientation} label={evalForMe} />
            </div>
            <div className="analysis-board" data-testid="analysis-board" ref={boardRef} tabIndex={0} role="group" aria-label="Analysis board. Use arrow keys to step through moves, Home or End to jump to the start or final position, Space to play, F to flip, M for sound, and ? for shortcuts." onClick={(event) => event.currentTarget.focus()}>
              <Board
                fen={boardFen}
                timelineMove={timelineMove}
                onMove={moveVariation}
                interactive
                orientation={orientation}
                reviewFeedback={bestArrow || showMaiaArrows ? null : reviewFeedback}
                brilliantBurstKey={brilliantNonce}
                bestMove={arrowUci}
                humanArrow={humanArrowUci}
                threatArrow={threatArrowUci}
                resetKey={boardResetKey}
                keyboardTabIndex={-1}
                arrowNavigation
                showAppearance={false}
              />
              {outcomeBannerOpen && reviewOutcome && (
                <div
                  key={`outcome-${outcomeNonce}`}
                  className={`review-outcome-overlay is-${reviewOutcome.outcome}`}
                  data-testid="review-outcome-banner"
                  data-outcome={reviewOutcome.outcome}
                  role="status"
                  aria-live="polite"
                  onClick={(event) => event.stopPropagation()}
                >
                  {reviewOutcome.outcome === 'win' && (
                    <div className="review-outcome-confetti" aria-hidden="true">
                      {OUTCOME_CONFETTI.map((mote, index) => (
                        <span
                          key={index}
                          className={`outcome-mote tone-${mote.tone}`}
                          style={{
                            left: mote.left,
                            '--mote-delay': mote.delay,
                            '--mote-duration': mote.duration,
                            '--mote-size': `${mote.size}px`
                          }}
                        />
                      ))}
                    </div>
                  )}
                  <div className="review-outcome-card">
                    <button
                      type="button"
                      className="review-outcome-close"
                      data-testid="review-outcome-dismiss"
                      aria-label="Dismiss result banner"
                      onClick={() => setOutcomeBannerOpen(false)}
                    ><X size={15} aria-hidden="true" /></button>
                    <div className="review-outcome-head">
                      <span className={`review-outcome-emblem is-${reviewOutcome.outcome}`} aria-hidden="true">
                        {reviewOutcome.outcome === 'win' ? <Trophy size={20} /> : reviewOutcome.outcome === 'loss' ? <Flag size={19} /> : <Scale size={19} />}
                      </span>
                      <div className="review-outcome-copy">
                        <span className="review-outcome-eyebrow">End of review</span>
                        <h3>{reviewOutcome.headline}</h3>
                        <p>{reviewOutcome.subtitle}</p>
                      </div>
                    </div>
                    {(reviewOutcome.playerAccuracy !== null || reviewOutcome.opponentAccuracy !== null) && (
                      <div className="review-outcome-metrics">
                        {reviewOutcome.playerAccuracy !== null && (
                          <div className="review-outcome-metric">
                            <span>{meColor ? 'Your accuracy' : 'Winner accuracy'}</span>
                            <strong>{reviewOutcome.playerAccuracy.toFixed(1)}%</strong>
                          </div>
                        )}
                        {reviewOutcome.opponentAccuracy !== null && (
                          <div className="review-outcome-metric">
                            <span>Opponent</span>
                            <strong>{reviewOutcome.opponentAccuracy.toFixed(1)}%</strong>
                          </div>
                        )}
                      </div>
                    )}
                    <div className="review-outcome-actions">
                      {reviewOutcome.outcome === 'loss' && nextMistake >= 0 ? (
                        <button type="button" className="primary compact" onClick={() => { setOutcomeBannerOpen(false); selectPosition(nextMistake); }}>
                          <Target size={14} aria-hidden="true" /> Review mistakes
                        </button>
                      ) : (
                        <button type="button" className="primary compact" onClick={() => { setOutcomeBannerOpen(false); selectPosition(-1); }}>
                          <RotateCcw size={14} aria-hidden="true" /> Replay game
                        </button>
                      )}
                      {onBackToSummary && (
                        <button type="button" className="secondary compact" onClick={() => { setOutcomeBannerOpen(false); setPractice(null); clearVariation({ reset: true }); onBackToSummary(); }}>
                          Summary
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
          <AnalysisPlayer colour={bottomColor} headers={headers} meColor={meColor} />
          <div className="analysis-toolbar" data-testid="analysis-toolbar" role="toolbar" aria-label="Board controls">
            <div className="analysis-toolbar-group">
              <button type="button" className="analysis-tool" data-testid="analysis-first" title="Starting position (Home)" onClick={() => selectPosition(-1)} disabled={selectedIndex <= -1} aria-label="Go to the starting position"><SkipBack size={17} /></button>
              <button type="button" className="analysis-tool" data-testid="analysis-prev" title="Previous move (←)" onClick={() => selectPosition(Math.max(-1, selectedIndex - 1))} disabled={selectedIndex <= -1} aria-label="Previous move"><ChevronLeft size={17} /></button>
              <button type="button" className={`analysis-tool${autoPlaying ? ' is-active' : ''}`} data-testid="analysis-play" title="Play / pause (Space)" onClick={() => { setAutoPlaying((playing) => !playing); setSelectedIndex((value) => value >= records.length - 1 ? -1 : value); }} aria-pressed={autoPlaying} aria-label={autoPlaying ? 'Pause move playback' : 'Play moves'}>{autoPlaying ? <Pause size={17} /> : <Play size={17} />}</button>
              <button type="button" className="analysis-tool" data-testid="analysis-next" title="Next move (→)" onClick={() => selectPosition(Math.min(records.length - 1, selectedIndex + 1))} disabled={selectedIndex >= records.length - 1} aria-label="Next move"><ChevronRight size={17} /></button>
              <button type="button" className="analysis-tool" data-testid="analysis-last" title="Final position (End)" onClick={() => selectPosition(records.length - 1)} disabled={selectedIndex >= records.length - 1} aria-label="Go to the final position"><SkipForward size={17} /></button>
            </div>
            <div className="analysis-toolbar-group">
              <button
                type="button"
                className={`analysis-tool analysis-tool-wide analysis-tool-deep${deepAnalysis ? ' is-active' : ''}`}
                data-testid="analysis-deep-toggle"
                title="Deep Analysis: run Depth-20 Stockfish MultiPV verification (D)"
                onClick={() => { setDeepAnalysis((value) => !value); if (!deepAnalysis && asideView !== 'moves') setAsideView('moves'); }}
                aria-pressed={deepAnalysis}
                aria-label="Toggle Deep Analysis"
              >
                {deepLoading ? <Loader2 size={15} className="gr-spin" aria-hidden="true" /> : <Cpu size={15} aria-hidden="true" />}
                <span>Deep Analysis</span>
              </button>
              <button type="button" className={`analysis-tool analysis-tool-wide${bestArrow ? ' is-active' : ''}`} data-testid="analysis-best" title="Best move arrow (B)" onClick={() => setBestArrow((value) => !value)} disabled={!selectedRecord || !bestUci(selectedRecord)} aria-pressed={bestArrow} aria-label="Best move arrow"><Target size={16} aria-hidden="true" /><span>Best move</span></button>
              <button type="button" className="analysis-tool" data-testid="analysis-flip" title="Flip & save board side (F)" onClick={flipBoard} aria-label="Flip board" aria-pressed={orientation === 'b'}><Repeat size={17} /></button>
              <BoardSoundControl className="analysis-tool" />
              <div className="analysis-shortcuts-control" ref={shortcutsControlRef}>
                <button
                  type="button"
                  className={`analysis-tool${shortcutsOpen ? ' is-active' : ''}`}
                  data-testid="analysis-shortcuts-toggle"
                  aria-label="Keyboard shortcuts"
                  aria-expanded={shortcutsOpen}
                  aria-haspopup="dialog"
                  title="Keyboard shortcuts (?)"
                  onClick={() => setShortcutsOpen((open) => !open)}
                ><Keyboard size={17} aria-hidden="true" /></button>
                {shortcutsOpen && (
                  <section className="analysis-shortcuts-popover" data-testid="analysis-shortcuts-popover" role="dialog" aria-label="Keyboard shortcuts">
                    <div className="analysis-shortcuts-head">
                      <strong>Keyboard shortcuts</strong>
                      <span>Press ? to toggle</span>
                    </div>
                    <dl className="analysis-shortcuts-list">
                      {ANALYSIS_SHORTCUT_ITEMS.map((item) => (
                        <div className="analysis-shortcut-row" key={item.label}>
                          <dt>{item.keys.map((key) => <kbd key={key}>{key}</kbd>)}</dt>
                          <dd>{item.label}</dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                )}
              </div>
              <BoardAppearanceControl />
            </div>
          </div>
          {variationMoves.length > 0 && <div className="analysis-variation" data-testid="analysis-variation" role="status">
            <span>Variation: <strong>{variationMoves.join(' ')}</strong></span>
            {variationLoading && <span>Analyzing…</span>}
            {variationEval && <span>Eval {variationEval.score}{variationEval.bestMove ? ` · Best ${variationEval.bestMove}` : ''}</span>}
            {variationError && <span className="analysis-variation-error">{variationError}</span>}
            <button type="button" className="secondary compact" data-testid="analysis-back-to-line" onClick={() => { clearVariation({ reset: true }); setBestArrow(false); }}>Back to game line</button>
          </div>}
          {bestArrow && <p className="analysis-best-note" data-testid="analysis-best-note" role="status">Showing the engine&apos;s best move from before {moveLabel(selectedRecord)}.</p>}
          <motion.div
            className="analysis-mobile-deck analysis-swipe-rail"
            data-testid="analysis-mobile-deck"
            drag={practice ? false : 'x'}
            dragDirectionLock
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={0.22}
            transition={SWIPE_SPRING_TRANSITION}
            onDragEnd={(_, info) => {
              if (practice) return;
              const delta = resolveTimelineSwipe({
                offsetX: info.offset.x,
                offsetY: info.offset.y,
                velocityX: info.velocity.x
              });
              if (delta !== 0) {
                const target = Math.max(-1, Math.min(records.length - 1, selectedIndex + delta));
                if (target !== selectedIndex) selectPosition(target);
              }
            }}
            onTouchStart={handleDeckTouchStart}
            onTouchEnd={handleDeckTouchEnd}
          >
            <button
              type="button"
              className="analysis-mobile-deck-handle"
              data-testid="mobile-deck-handle"
              onClick={() => setMobileSheetOpen(true)}
              aria-label="Open engine lines and moves drawer"
              aria-expanded={mobileSheetOpen}
            >
              <span className="analysis-mobile-grabber" aria-hidden="true" />
              <span className="analysis-mobile-deck-handle-label">Engine &amp; Moves</span>
            </button>
            <div className="analysis-swipe-hint" aria-hidden="true">
              <span>← Swipe to scrub timeline →</span>
            </div>
            <div className="analysis-mobile-transport" role="toolbar" aria-label="Playback controls">
              <button type="button" className="analysis-tool" data-testid="mobile-first" onClick={() => selectPosition(-1)} disabled={selectedIndex <= -1} aria-label="Go to the starting position"><SkipBack size={16} /></button>
              <button type="button" className="analysis-tool" data-testid="mobile-prev" onClick={() => selectPosition(Math.max(-1, selectedIndex - 1))} disabled={selectedIndex <= -1} aria-label="Previous move"><ChevronLeft size={16} /></button>
              <button type="button" className={`analysis-tool${autoPlaying ? ' is-active' : ''}`} data-testid="mobile-play" onClick={() => { setAutoPlaying((playing) => !playing); setSelectedIndex((value) => value >= records.length - 1 ? -1 : value); }} aria-pressed={autoPlaying} aria-label={autoPlaying ? 'Pause move playback' : 'Play moves'}>{autoPlaying ? <Pause size={16} /> : <Play size={16} />}</button>
              <button type="button" className="analysis-tool" data-testid="mobile-next" onClick={() => selectPosition(Math.min(records.length - 1, selectedIndex + 1))} disabled={selectedIndex >= records.length - 1} aria-label="Next move"><ChevronRight size={16} /></button>
              <button type="button" className="analysis-tool" data-testid="mobile-last" onClick={() => selectPosition(records.length - 1)} disabled={selectedIndex >= records.length - 1} aria-label="Go to the final position"><SkipForward size={16} /></button>
              <button type="button" className="analysis-tool" data-testid="mobile-flip" onClick={flipBoard} aria-label="Flip board" aria-pressed={orientation === 'b'}><Repeat size={16} /></button>
            </div>
            {(selectedRecord || nextMistake >= 0) && (
              <div className="analysis-mobile-engine" data-testid="analysis-mobile-engine">
                <div className="analysis-mobile-engine-best">
                  {selectedRecord ? (
                    isProgressiveMove ? (
                      bestArrow && mobileBestSan
                        ? <><span>Best</span><strong>{mobileBestSan}</strong></>
                        : <span>{mobileThreat?.badge || 'Opponent threat'}</span>
                    ) : (
                      mobileBestSan ? <><span>Best</span><strong>{mobileBestSan}</strong></> : <span>{selectedType === 'book' ? 'Book theory' : 'Played move'}</span>
                    )
                  ) : (
                    <span>{keyMoments.length ? `${keyMoments.length} key ${keyMoments.length === 1 ? 'moment' : 'moments'}` : `${records.length} plies`}</span>
                  )}
                </div>
                <div className="analysis-mobile-engine-actions">
                  {mobileCanShowBest && (
                    <button
                      type="button"
                      className={isProgressiveMove
                        ? `coach-best-pill is-mobile${bestArrow ? ' is-revealed' : ''}`
                        : `analysis-mobile-action${bestArrow ? ' is-active' : ''}`}
                      data-testid="mobile-best-toggle"
                      aria-pressed={bestArrow}
                      onClick={() => setBestArrow((value) => !value)}
                    >
                      <Target size={13} aria-hidden="true" />
                      <span>{isProgressiveMove ? (bestArrow ? 'Hide Best' : 'Show Best Move') : 'Best'}</span>
                    </button>
                  )}
                  {selectedRecord && retryable(selectedRecord) && (
                    <button
                      type="button"
                      className="analysis-mobile-action is-primary"
                      data-testid="mobile-retry"
                      onClick={() => { setMobileSheetOpen(true); startPractice(selectedRecord); }}
                    >
                      <span>Retry</span>
                    </button>
                  )}
                  {nextMistake >= 0 && (
                    <button
                      type="button"
                      className={`analysis-mobile-action${!selectedRecord || !retryable(selectedRecord) ? ' is-primary' : ''}`}
                      data-testid="mobile-next-mistake"
                      onClick={() => selectPosition(nextMistake)}
                    >
                      <span>Next mistake</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </motion.div>
        </div>
      </section>

      {(mobileSheetOpen || Boolean(practice)) && (
        <div
          className="analysis-mobile-sheet-backdrop"
          aria-hidden="true"
          onClick={() => { setMobileSheetOpen(false); setPractice(null); setDrawerDragY(0); }}
        />
      )}
      <aside
        className={`analysis-panel${mobileSheetOpen || practice ? ' is-mobile-sheet-open' : ''}${drawerDragging ? ' is-dragging' : ''}`}
        data-testid="analysis-panel"
        aria-label="Analysis details"
        style={drawerDragY > 0 ? { transform: `translateY(${drawerDragY}px)` } : undefined}
      >
        <div
          className="analysis-mobile-sheet-head"
          onTouchStart={handleSheetTouchStart}
          onTouchMove={handleSheetTouchMove}
          onTouchEnd={handleSheetTouchEnd}
        >
          <span className="analysis-mobile-sheet-grabber" aria-hidden="true" />
          <div className="analysis-mobile-sheet-head-row">
            <strong>{practice ? 'Retry mistake' : 'Engine & Moves'}</strong>
            <button
              type="button"
              className="analysis-mobile-sheet-close"
              onClick={() => { setMobileSheetOpen(false); setPractice(null); setDrawerDragY(0); }}
              aria-label="Close panel"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
        {practice
          ? <RetryPractice key={practice.nonce} records={practice.records || records} startRecord={practice.record} libraryItemId={libraryItem?.id ?? null} onAttempt={onAttempt} onExit={() => { setPractice(null); setMobileSheetOpen(false); }} />
          : <>
            <div className="analysis-panel-topbar" title={meta}>
              <div className="analysis-tabs" role="tablist" aria-label="Analysis details" onKeyDown={(event) => {
                if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
                event.preventDefault();
                event.stopPropagation();
                const order = ['moves', 'moments', 'maia'];
                const idx = order.indexOf(asideView);
                const next = order[(idx + (event.key === 'ArrowRight' ? 1 : -1) + order.length) % order.length];
                setAsideView(next);
                event.currentTarget.querySelector(`[data-tab="${next}"]`)?.focus();
              }}>
                {onBackToSummary && <button type="button" className="analysis-summary-tab" data-testid="analysis-summary-link" onClick={() => { setPractice(null); setMobileSheetOpen(false); clearVariation({ reset: true }); onBackToSummary(); }} aria-label="Back to summary"><ChevronLeft size={14} aria-hidden="true" /> Summary</button>}
                <button type="button" role="tab" id="analysis-tab-moves" data-tab="moves" aria-controls="analysis-panel-moves" aria-selected={asideView === 'moves'} tabIndex={asideView === 'moves' ? 0 : -1} className={asideView === 'moves' ? 'is-active' : ''} onClick={() => setAsideView('moves')}>Moves</button>
                <button type="button" role="tab" id="analysis-tab-moments" data-tab="moments" aria-controls="analysis-panel-moments" aria-selected={asideView === 'moments'} tabIndex={asideView === 'moments' ? 0 : -1} className={asideView === 'moments' ? 'is-active' : ''} onClick={() => setAsideView('moments')}>Key moments <span className="analysis-tab-count">· {keyMoments.length}</span></button>
                <button type="button" role="tab" id="analysis-tab-maia" data-tab="maia" data-testid="analysis-tab-maia" aria-controls="analysis-panel-maia" aria-selected={asideView === 'maia'} tabIndex={asideView === 'maia' ? 0 : -1} className={asideView === 'maia' ? 'is-active' : ''} onClick={() => setAsideView('maia')}>Maia</button>
              </div>
              <div className="analysis-panel-utils">
                {(engine.available !== true || engine.busyWorkers > 0 || engine.queueLength > 0) && <EngineStatus compact />}
                <button type="button" className="analysis-util-btn is-labeled" data-testid="analysis-export" onClick={exportPgn} title="Download PGN with coach comments and move classifications" aria-label={exportStatus ? `Export PGN: ${exportStatus}` : 'Export annotated PGN'}><Download size={13} aria-hidden="true" /><span>{exportStatus || 'PGN'}</span></button>
              </div>
            </div>
            <div className={`analysis-panel-scroll is-${asideView}`} id={`analysis-panel-${asideView}`} role="tabpanel" aria-labelledby={`analysis-tab-${asideView}`}>
              {asideView === 'moves'
                ? <MovesTab
                  records={records}
                  rows={moveRows}
                  selectedIndex={selectedIndex}
                  onSelect={selectPosition}
                  onRetry={() => startPractice(selectedRecord)}
                  onExplain={explain}
                  onNext={() => { if (nextMistake >= 0) selectPosition(nextMistake); }}
                  nextMistakeIndex={nextMistake >= 0 ? nextMistake : null}
                  filter={moveFilter}
                  setFilter={setMoveFilter}
                  meColor={meColor}
                  listRef={moveListRef}
                  brilliantBurstKey={brilliantNonce}
                  syzygyProbing={Boolean(review?.analysisSettings?.syzygy?.probing || review?.analysisSettings?.syzygy?.status === 'probing')}
                  effectiveType={selectedType}
                  bestMoveRevealed={bestArrow}
                  onToggleBestMove={() => setBestArrow((value) => !value)}
                  deepActive={deepAnalysis}
                  deepLoading={deepLoading}
                  deepProgress={deepProgress}
                  deepError={deepError}
                  deepData={activeDeepData}
                  deepLineUci={deepLineUci}
                  onSelectDeepLine={setDeepLineUci}
                  onToggleDeep={() => setDeepAnalysis((v) => !v)}
                  aiSettings={resolvedAi}
                />
                : asideView === 'maia'
                  ? <MaiaComparisonTab
                    elo={maiaElo}
                    onChangeElo={setMaiaElo}
                    loading={maiaLoading}
                    error={maiaError}
                    data={maiaData}
                    compareArrows={maiaCompareArrows}
                    onToggleCompareArrows={() => setMaiaCompareArrows((v) => !v)}
                    record={selectedRecord}
                  />
                  : <KeyMomentsTab
                    moments={keyMoments}
                    records={records}
                    review={review}
                    selectedIndex={selectedIndex}
                    meColor={meColor}
                    filter={momentFilter}
                    setFilter={setMomentFilter}
                    onSelect={selectKeyMoment}
                    onRetry={startPractice}
                    onRetryAll={startPracticeAll}
                    aiSettings={resolvedAi}
                  />}
            </div>
          </>}
      </aside>
    </div>
    <p className="sr-only" role="status">{bubbleLine}</p>
  </div>;
}

function EvalBarForSide({ evaluation, orientation, label }) {
  const rawCp = Number(evaluation?.rawCp);
  const hasEval = Number.isFinite(rawCp);
  const flipped = orientation === 'b';
  const cap = 1000;
  const whiteShare = !hasEval ? 0
    : Math.abs(rawCp) >= 9900 ? (rawCp > 0 ? 1 : 0)
      : 1 / (1 + Math.exp(-Math.max(-cap, Math.min(cap, rawCp)) / 400));
  const boundaryFromTop = flipped ? whiteShare * 100 : (1 - whiteShare) * 100;
  const ariaText = label ? `Evaluation: ${label.aria}` : 'Evaluation unavailable';
  return <div className={`eval-bar analysis-eval-bar${flipped ? ' flipped' : ''}${hasEval ? '' : ' empty'}`} data-testid="analysis-eval-bar" role="img" aria-label={ariaText} title={ariaText}>
    <div className="eval-bar-white" style={{ height: `${whiteShare * 100}%` }} />
    {hasEval && <span className="eval-bar-label" data-testid="analysis-eval-label" style={{ top: `${boundaryFromTop}%` }}>{label?.label}</span>}
  </div>;
}

