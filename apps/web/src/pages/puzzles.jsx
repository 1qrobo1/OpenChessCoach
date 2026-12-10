import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  analyzePosition, fetchOfflinePuzzles, fetchPublicPuzzles, requestCoachHint,
  requestMoveExplanation, streamAnalysis
} from '../api/client.js';
import {
  readCoachConfig, readWoodpeckerPool, saveWoodpeckerPool
} from '../state/library.js';
import {
  BLUNDER_REPEAT_INTERVALS_MS, blunderRepeatIntervalLabel, blunderRepeatSummary,
  classifyBlunderFixMove, isBlunderFixAccepted, normalizePublicWoodpeckerPuzzles,
  orderBlunderRepeatCandidates, readBlunderRepeat, recordBlunderRepeat,
  saveBlunderRepeat, trainingCandidates
} from '../state/training.js';
import {
  advanceCursorAfterAnalysis, clearPuzzleCursor, puzzleCursorKey,
  readPuzzleCursor, resolveInitialPuzzleIndex, savePuzzleCursor
} from '../state/puzzle-cursor.js';
import {

} from '../data/training-presets.js';
import {
  ENDGAME_CATEGORIES, ENDGAME_TRAINER_BANK, STARTER_CONVERSION_SET
} from '../data/endgame-bank.js';
import { QUIET_MOVES_BANK } from '../data/advanced-drills-bank.js';
import { generateCoachFeedback } from '../utils/coach-feedback.js';
import { playPuzzleResultFeedback } from '../utils/audio.js';
import { expectedScoreForColor, sanForUci } from '../utils/chess.js';
import { Board } from '../components/Board.jsx';
import { MoveQualityIcon } from '../components/MoveQualityIcon.jsx';
import { MOVE_QUALITY_PRESENTATION } from '../components/review-presentation.js';
import { PuzzleSolver } from '../components/PuzzleSolver.jsx';
import { ExternalLichessLink, externalLinksVisible } from '../components/shared.jsx';
import { LICHESS_PUZZLE_LINKS } from '../data/external-links.js';
import { Check, RefreshCw, ShieldAlert, Target, Trophy, X } from 'lucide-react';
import { trainingRatingTooltip } from '../state/rating.js';
import { compactPuzzleModeLabel } from '../state/mobile-layout.js';

const WOODPECKER_CYCLES_KEY = 'openchesscoach.woodpeckerCycleTimes';

const WOODPECKER_SUBMODES = Object.freeze([
  { id: 'all', label: 'All Sprints', themes: [] },
  { id: 'quiet', label: 'Quiet Moves', themes: ['quiet', 'zugzwang', 'defensive', 'prophylaxis', 'positional', 'clearance'] },
  { id: 'mate', label: 'Mate Drill', themes: ['mate', 'backrank', 'smothered', 'arabian', 'anastasia', 'hook'] },
  { id: 'intuition', label: 'Intuition Storm', themes: ['fork', 'pin', 'skewer', 'discovered', 'sacrifice', 'hanging', 'deflection'] },
  { id: 'endgames', label: 'Endgame Trainer', themes: ['endgame', 'promotion', 'pawnendgame', 'rookendgame', 'king', 'opposition'] }
]);

function matchesWoodpeckerSubMode(puzzle, subModeId) {
  if (!subModeId || subModeId === 'all') return true;
  const spec = WOODPECKER_SUBMODES.find((entry) => entry.id === subModeId);
  if (!spec || !spec.themes.length) return true;
  const themes = (Array.isArray(puzzle?.themes) ? puzzle.themes : []).map((t) => String(t).toLowerCase());
  return spec.themes.some((needle) => themes.some((t) => t.includes(needle)));
}

function matchesEndgameCategory(puzzle, categoryId) {
  if (!categoryId || categoryId === 'all') return true;
  if (puzzle?.endgameCategory === categoryId) return true;
  const themes = (Array.isArray(puzzle?.themes) ? puzzle.themes : []).map((t) => String(t).toLowerCase());
  if (categoryId === 'pawn') return themes.some((t) => t.includes('pawn') || t.includes('opposition') || t.includes('promotion') || t.includes('zugzwang'));
  if (categoryId === 'rook') return themes.some((t) => t.includes('rook'));
  if (categoryId === 'minor') return themes.some((t) => t.includes('bishop') || t.includes('knight') || t.includes('minor'));
  if (categoryId === 'queen') return themes.some((t) => t.includes('queen'));
  return true;
}

function lichessThemeForSelection(mode, subModeId, endgameCategory) {
  if (mode === 'puzzles') return 'mix';
  if (mode !== 'woodpecker') return 'mix';
  if (subModeId === 'quiet') return 'quietMove';
  if (subModeId === 'mate') return 'mate';
  if (subModeId === 'intuition') return 'fork';
  if (subModeId === 'endgames') {
    if (endgameCategory === 'pawn') return 'pawnEndgame';
    if (endgameCategory === 'rook') return 'rookEndgame';
    if (endgameCategory === 'minor') return 'minorEndgame';
    if (endgameCategory === 'queen') return 'queenEndgame';
    return 'endgame';
  }
  return 'mix';
}

function dedupeByPuzzleKey(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = String(item?.puzzleKey || item?.prevFen || '');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function readWoodpeckerCycleTimes() {
  try {
    const raw = JSON.parse(localStorage.getItem(WOODPECKER_CYCLES_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((item) => item && Number.isFinite(Number(item.avgSeconds))) : [];
  } catch (_error) {
    return [];
  }
}

function saveWoodpeckerCycleTimes(entries) {
  try {
    localStorage.setItem(WOODPECKER_CYCLES_KEY, JSON.stringify(entries.slice(-5)));
  } catch (_error) {
    // Ignore storage quota errors in restricted environments.
  }
}

const TACTIC_THEME_COPY = [
  { themes: ['mate', 'backrank'], text: 'This move begins a forced mate: every legal reply still leaves the king unable to escape.' },
  { themes: ['fork'], text: 'This move creates a fork, so one piece attacks two targets at once and the opponent cannot save both.' },
  { themes: ['pin', 'skewer'], text: 'This move exploits a line piece: the opponent must answer the more valuable threat before the attacked piece can recover.' },
  { themes: ['discovered', 'doublecheck'], text: 'This move uncovers a second attack, so the opponent has to answer more than one threat at the same time.' },
  { themes: ['sacrifice'], text: 'This move gives up material to force a stronger follow-up; the engine line shows what the opponent cannot stop.' },
  { themes: ['promotion'], text: 'This move pushes a pawn to promotion, turning it into a decisive new piece.' },
  { themes: ['hanging', 'trapped'], text: 'This move wins material because an opponent piece has no safe square or defender.' }
];

function solutionExplanation(themes = [], acceptedType = '') {
  const list = (Array.isArray(themes) ? themes : []).map((theme) => String(theme).toLowerCase());
  const matched = TACTIC_THEME_COPY.find((entry) => entry.themes.some((theme) => list.some((item) => item.includes(theme))));
  if (matched) return matched.text;
  if (acceptedType) return `The move classifier accepts this as ${String(acceptedType).replaceAll('-', ' ')}. The line below shows Stockfish’s preferred continuation.`;
  return 'It is the strongest move Stockfish found from this position. The line below shows the engine’s preferred continuation.';
}

function readableEngineScore(score) {
  const mate = /^#M?(-?\d+)$/.exec(String(score || ''));
  if (!mate) return score || '—';
  const distance = Number(mate[1]);
  return distance > 0 ? `Mate in ${distance}` : `Mated in ${Math.abs(distance)}`;
}

function attemptQuality(type) {
  return {
    blunder: 'That move is a blunder.',
    mistake: 'That move is a mistake.',
    inaccuracy: 'That move is an inaccuracy.',
    'second-best': 'That move is playable, but it is not the puzzle’s solution.'
  }[type] || 'That move does not solve the position.';
}

function primaryThemeLabel(themes = []) {
  const list = Array.isArray(themes) ? themes : [];
  const first = list.find((t) => t && t !== 'clubPlayer' && t !== 'middlegame' && t !== 'endgame') || list[0] || 'Tactics';
  return String(first)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
}

function tierForRating(rating) {
  const r = Number(rating);
  if (!Number.isFinite(r) || r <= 0) return 'Club Player';
  if (r < 1100) return 'Beginner';
  if (r < 1500) return 'Club Player';
  if (r < 1900) return 'Tournament';
  return 'Master';
}

function diagnoseBlunderReason(candidate) {
  if (!candidate) return '';
  if (candidate.blunderReason) return candidate.blunderReason;
  const answerSan = String(candidate.answerSan || candidate.classification?.bestMove || '').replace(/[+#?!]+$/g, '').trim();
  const playedSan = String(candidate.san || '').trim();
  const type = candidate.classification?.type || 'blunder';
  try {
    let afterFen = candidate.fen;
    if (!afterFen && candidate.prevFen && candidate.uci && candidate.uci.length >= 4) {
      const chess = new Chess(candidate.prevFen);
      const played = chess.move({
        from: candidate.uci.slice(0, 2),
        to: candidate.uci.slice(2, 4),
        ...(candidate.uci[4] ? { promotion: candidate.uci[4] } : {})
      });
      if (played) afterFen = chess.fen();
    }
    if (candidate.prevFen && afterFen) {
      const feedback = generateCoachFeedback({
        prevFen: candidate.prevFen,
        fen: afterFen,
        san: candidate.san,
        uci: candidate.uci,
        color: candidate.color,
        classification: {
          ...(candidate.classification || {}),
          type,
          // Never reveal the winning reply before the player solves the position.
          bestMove: undefined,
          bestMoveUci: undefined,
          beforeCp: candidate.classification?.beforeCp,
          afterCp: candidate.classification?.afterCp,
          winDrop: candidate.classification?.winDrop
        }
      });
      const rawHeadline = String(feedback?.headline || '').trim();
      const headline = rawHeadline
        .replace(/the engine['’]s top choice/gi, 'a sharper reply')
        .replace(/(^|[.!?]\s+)([a-z])/g, (_, sep, ch) => `${sep}${ch.toUpperCase()}`);
      const spoilsAnswer = Boolean(answerSan && answerSan.length >= 2 && headline.includes(answerSan));
      if (headline && !spoilsAnswer && !/was played\.$/i.test(headline)) return headline;
    }
  } catch (_error) {
    // Fall back to a concise tactical summary if FEN replay fails.
  }
  if (type === 'miss') {
    return playedSan
      ? `${playedSan} passed up a decisive tactical chance — find the sharper reply.`
      : 'You passed up a decisive tactical chance — find the sharper reply.';
  }
  return type === 'blunder'
    ? 'That move gave up decisive material or king safety'
    : 'That move gave your opponent a strong counter-shot';
}


export function PuzzleTrainingPage({ mode, initialSubMode = 'all', library, progress, ratingView, aiSettings, onAIFeatureRequest, onOpenSettings, onAttempt, onPuzzleComplete, onAnalysePuzzle, onWoodpeckerCycle, onReview }) {
  const ratingTitle = trainingRatingTooltip(progress);
  const [woodpeckerSubMode, setWoodpeckerSubMode] = useState(initialSubMode || 'all');
  const [endgameCategory, setEndgameCategory] = useState('all');
  useEffect(() => {
    setWoodpeckerSubMode(initialSubMode || 'all');
    if (initialSubMode !== 'endgames') setEndgameCategory('all');
  }, [initialSubMode, mode]);
  const [publicPool, setPublicPool] = useState(() => {
    const saved = readWoodpeckerPool();
    if (saved.length) return saved;
    return [];
  });
  const [puzzleSource, setPuzzleSource] = useState('offline'); // 'offline' (1,521 local Lichess DB) | 'online' (6.15M online Lichess DB)
  const [themedPools, setThemedPools] = useState({});
  const [publicPoolStatus, setPublicPoolStatus] = useState('');
  const [poolLoading, setPoolLoading] = useState(false);
  const [poolRefresh, setPoolRefresh] = useState(0);
  const requestedPoolRefresh = useRef(0);
  const [woodpeckerCycles, setWoodpeckerCycles] = useState(readWoodpeckerCycleTimes);
  const [cycleSolveTimes, setCycleSolveTimes] = useState([]);
  const [blunderRepeat, setBlunderRepeat] = useState(readBlunderRepeat);
  const blunderRepeatRef = useRef(blunderRepeat);
  blunderRepeatRef.current = blunderRepeat;
  const [repeatFilter, setRepeatFilter] = useState('due');
  const firstTryRef = useRef(true);
  useEffect(() => { saveBlunderRepeat(blunderRepeat); }, [blunderRepeat]);
  useEffect(() => { saveWoodpeckerCycleTimes(woodpeckerCycles); }, [woodpeckerCycles]);

  const activeLichessTheme = lichessThemeForSelection(mode, woodpeckerSubMode, endgameCategory);

  const personalBlunders = useMemo(() => (
    mode === 'training' ? trainingCandidates(library, 'critical', { playerOnly: true }) : []
  ), [library, mode]);
  const repeatStats = useMemo(() => (
    mode === 'training' ? blunderRepeatSummary(personalBlunders, blunderRepeat) : null
  ), [blunderRepeat, mode, personalBlunders]);

  const personalShieldPositions = useMemo(() => {
    if (mode !== 'shield') return [];
    return trainingCandidates(library, 'critical', { playerOnly: true })
      .filter((candidate) => candidate.answerUci && candidate.uci !== candidate.answerUci);
  }, [library, mode]);

  const personalConversionPositions = useMemo(() => (
    mode === 'conversion' ? trainingCandidates(library, 'conversion', { playerOnly: true }) : []
  ), [library, mode]);
  const usingStarterConversion = mode === 'conversion' && personalConversionPositions.length === 0;

  const candidates = useMemo(() => {
    if (mode === 'puzzles') {
      return [...publicPool];
    }
    if (mode === 'woodpecker') {
      const poolKey = `${puzzleSource}:${activeLichessTheme}`;
      const onlineThemed = themedPools[poolKey] || [];
      if (woodpeckerSubMode === 'endgames') {
        const curated = ENDGAME_TRAINER_BANK.filter((item) => matchesEndgameCategory(item, endgameCategory));
        const fetchedEndgames = dedupeByPuzzleKey([...onlineThemed, ...publicPool])
          .filter((item) => matchesWoodpeckerSubMode(item, 'endgames') && matchesEndgameCategory(item, endgameCategory));
        const merged = fetchedEndgames.length
          ? dedupeByPuzzleKey([...fetchedEndgames, ...curated])
          : curated;
        return merged.length ? merged : ENDGAME_TRAINER_BANK;
      }
      if (woodpeckerSubMode === 'quiet') {
        const mergedQuiet = dedupeByPuzzleKey([
          ...QUIET_MOVES_BANK,
          ...onlineThemed,
          ...publicPool.filter((item) => matchesWoodpeckerSubMode(item, 'quiet'))
        ]);
        return mergedQuiet.length ? mergedQuiet : QUIET_MOVES_BANK;
      }
      const merged = dedupeByPuzzleKey([
        ...onlineThemed,
        ...publicPool,
        ...ENDGAME_TRAINER_BANK,
        ...QUIET_MOVES_BANK
      ]);
      const filtered = merged.filter((item) => matchesWoodpeckerSubMode(item, woodpeckerSubMode));
      return filtered;
    }
    if (mode === 'training') {
      if (personalBlunders.length === 0) return [];
      return orderBlunderRepeatCandidates(personalBlunders, blunderRepeatRef.current, { filter: repeatFilter });
    }
    if (mode === 'shield') {
      return [...personalShieldPositions];
    }
    return personalConversionPositions.length ? [...personalConversionPositions] : [...STARTER_CONVERSION_SET];
  }, [
    activeLichessTheme,
    endgameCategory,
    mode,
    personalBlunders,
    personalConversionPositions,
    personalShieldPositions,
    poolRefresh,
    publicPool,
    puzzleSource,
    repeatFilter,
    themedPools,
    woodpeckerSubMode
  ]);

  useEffect(() => {
    if (mode !== 'puzzles' && mode !== 'woodpecker') return undefined;
    const refreshing = poolRefresh !== requestedPoolRefresh.current;
    const isThemedSubMode = mode === 'woodpecker' && woodpeckerSubMode !== 'all';
    const poolKey = `${puzzleSource}:${activeLichessTheme}`;
    const existingThemed = themedPools[poolKey] || [];

    if (!refreshing && isThemedSubMode && existingThemed.length > 0) {
      setPublicPoolStatus(
        puzzleSource === 'offline'
          ? `Offline Lichess Bank ready (${existingThemed.length} ${activeLichessTheme} puzzles loaded · 1,521 total).`
          : `Online 6.15M Lichess DB (${existingThemed.length} ${activeLichessTheme} puzzles loaded).`
      );
      return undefined;
    }

    // Preserve the active saved puzzle set when returning from /analysis so the
    // background-advanced puzzle appears immediately without overwriting the pool.
    if (!refreshing && !isThemedSubMode && puzzleSource === 'offline' && publicPool.length >= 2) {
      setPublicPoolStatus(`Offline Lichess Bank · ${publicPool.length} verified puzzles ready`);
      return undefined;
    }

    requestedPoolRefresh.current = poolRefresh;
    const controller = new AbortController();
    setPoolLoading(true);
    setPublicPoolStatus(
      puzzleSource === 'offline'
        ? `Loading from Offline Lichess Bank (1,521 puzzles)…`
        : `Streaming fresh ${activeLichessTheme} set from 6.15M Online DB…`
    );
    const targetCount = mode === 'woodpecker' ? 24 : 30;
    const loader = puzzleSource === 'offline'
      ? fetchOfflinePuzzles(targetCount, { theme: activeLichessTheme, signal: controller.signal })
      : fetchPublicPuzzles(targetCount, { theme: activeLichessTheme, source: 'online', refresh: true, signal: controller.signal });

    loader
      .then((data) => {
        const normalized = normalizePublicWoodpeckerPuzzles(data.puzzles);
        if (!normalized.length) throw new Error('No playable positions were returned.');
        const positions = normalized.slice(0, targetCount);
        const totalAvail = Number(data?.totalMatching || data?.catalogSize || positions.length);
        const isOfflineFallback = data?.mode === 'offline' || puzzleSource === 'offline';
        if (isThemedSubMode) {
          setThemedPools((prev) => ({ ...prev, [poolKey]: positions }));
          setPublicPoolStatus(
            isOfflineFallback
              ? `Offline Lichess Bank · ${positions.length} loaded (${totalAvail.toLocaleString()} matching)`
              : `Online 6.15M Lichess DB · ${positions.length} fresh ${activeLichessTheme} puzzles`
          );
        } else {
          saveWoodpeckerPool(positions);
          setPublicPool(positions);
          setPublicPoolStatus(
            isOfflineFallback
              ? `Offline Lichess Bank · ${positions.length} of ${totalAvail.toLocaleString()} verified puzzles`
              : `Online 6.15M Lichess DB · ${positions.length} fresh puzzles streamed`
          );
        }
      })
      .catch((error) => {
        if (error.name !== 'AbortError') {
          if (woodpeckerSubMode === 'endgames') {
            setPublicPoolStatus(`Curated Endgame Trainer ready (${ENDGAME_TRAINER_BANK.length} offline drills).`);
          } else if (!publicPool.length) {
            setPublicPool([]);
            setPublicPoolStatus('Could not load the offline Lichess puzzle bank. Check your connection and retry.');
          } else {
            setPublicPoolStatus(`Using active training set (${candidates.length} positions).`);
          }
        }
      })
      .finally(() => { if (!controller.signal.aborted) setPoolLoading(false); });
    return () => { controller.abort(); setPoolLoading(false); };
  }, [activeLichessTheme, mode, poolRefresh, puzzleSource, woodpeckerSubMode]);

  const labels = {
    puzzles: ['Puzzles', 'Solve random tactics positions from public Lichess games.'],
    woodpecker: ['Woodpecker Sprints', 'Repeat Quiet Moves, Mate Drill, Intuition Storm, and Endgame Trainer sets across 5 cycles until patterns click on sight.'],
    shield: ['Blunder Shield', 'Two moves, one of them loses on the spot — spot the trap before you touch it.'],
    training: ['Tactical Audit', 'The move that lost you the game comes back as a puzzle, and this time you get to find the right one.'],
    conversion: ['Conversion Trainer', 'Practice converting winning advantages cleanly from curated drills and your reviewed games.']
  };

  const cursorKey = puzzleCursorKey(mode, woodpeckerSubMode, endgameCategory);
  const [index, setIndex] = useState(() => resolveInitialPuzzleIndex(candidates, readPuzzleCursor(cursorKey)));
  useEffect(() => {
    const saved = readPuzzleCursor(cursorKey);
    setIndex(resolveInitialPuzzleIndex(candidates, saved));
  }, [cursorKey, mode, repeatFilter, woodpeckerSubMode, endgameCategory]);
  // Ensure that if a freshly loaded pool happens to place the previously analyzed
  // puzzle at the current index, we still advance to a new puzzle.
  useEffect(() => {
    const saved = readPuzzleCursor(cursorKey);
    if (!saved?.skipPuzzleKey || candidates.length <= 1) return;
    const currentItem = candidates[Math.min(index, candidates.length - 1)];
    if (currentItem?.puzzleKey === saved.skipPuzzleKey) {
      const resolved = resolveInitialPuzzleIndex(candidates, saved);
      if (resolved !== index) setIndex(resolved);
    }
  }, [candidates, cursorKey, index]);
  const [cycle, setCycle] = useState(progress.woodpeckerCycle || 1);
  const [feedback, setFeedback] = useState('');
  const [chosenShieldKind, setChosenShieldKind] = useState('');
  const [ratingGain, setRatingGain] = useState(0);
  const [hint, setHint] = useState('');
  const [hintVisible, setHintVisible] = useState(false);
  const [hintLoading, setHintLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [conversionError, setConversionError] = useState('');
  const [acceptedType, setAcceptedType] = useState('');
  const [attemptReview, setAttemptReview] = useState(null);
  const [moveCheckError, setMoveCheckError] = useState('');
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
  const hintController = useRef(null);
  const explanationController = useRef(null);
  const attemptController = useRef(null);
  const checkController = useRef(null);
  const conversionRequestId = useRef(0);
  const moveCheckRequestId = useRef(0);
  const conversionAttempt = useRef(null);
  const explanationRequestId = useRef(0);
  const startedAt = useRef(Date.now());
  const safeIndex = candidates.length ? Math.min(index, candidates.length - 1) : 0;
  const current = candidates[safeIndex];
  const currentKey = current?.puzzleKey;
  const currentRepeatEntry = mode === 'training' && currentKey ? blunderRepeat[currentKey] : null;
  const usesSequenceSolver = ['puzzles', 'woodpecker'].includes(mode);
  const bestMoveLabel = sanForUci(current?.prevFen, current?.answerUci) || current?.classification?.bestMove || current?.answerUci;

  // Deterministic order per puzzleKey so the two choices never jump mid-render.
  const shieldChoices = useMemo(() => {
    if (!current || mode !== 'shield') return [];
    let hash = 0;
    const keyStr = String(current.puzzleKey || '');
    for (let i = 0; i < keyStr.length; i += 1) hash = (hash * 31 + keyStr.charCodeAt(i)) % 997;
    const list = [
      { kind: 'blunder', san: current.san, uci: current.uci },
      { kind: 'good', san: bestMoveLabel, uci: current.answerUci }
    ];
    return hash % 2 === 0 ? list : [list[1], list[0]];
  }, [bestMoveLabel, current, mode]);

  const blunderDiagnosis = useMemo(() => (
    mode === 'training' && current ? diagnoseBlunderReason(current) : ''
  ), [current, mode]);

  const currentCycleAverage = useMemo(() => {
    if (cycleSolveTimes.length) {
      return cycleSolveTimes.reduce((sum, s) => sum + s, 0) / cycleSolveTimes.length;
    }
    if (woodpeckerCycles.length) {
      return Number(woodpeckerCycles[woodpeckerCycles.length - 1].avgSeconds) || 0;
    }
    const woodpeckerTimes = (progress.solveTimes || []).filter((item) => item.mode === 'woodpecker');
    if (woodpeckerTimes.length) {
      const recent = woodpeckerTimes.slice(-6);
      return recent.reduce((sum, item) => sum + Number(item.seconds || 0), 0) / recent.length;
    }
    return 0;
  }, [cycleSolveTimes, woodpeckerCycles, progress.solveTimes]);

  const hintRequestId = useRef(0);

  const abortPuzzleRequests = () => {
    analysisController.current?.abort();
    analysisController.current = null;
    hintController.current?.abort();
    hintController.current = null;
    explanationController.current?.abort();
    explanationController.current = null;
    attemptController.current?.abort();
    attemptController.current = null;
    checkController.current?.abort();
    checkController.current = null;
  };

  useEffect(() => () => {
    abortPuzzleRequests();
  }, []);

  useEffect(() => {
    hintRequestId.current += 1;
    analysisRequestId.current += 1;
    abortPuzzleRequests();
    explanationRequestId.current += 1;
    startedAt.current = Date.now();
    firstTryRef.current = true;
    conversionRequestId.current += 1;
    moveCheckRequestId.current += 1;
    conversionAttempt.current = null;
    setFeedback(''); setChosenShieldKind(''); setRatingGain(0); setAcceptedType(''); setAttemptReview(null); setMoveCheckError(''); setHint(''); setHintVisible(false); setHintLoading(false); setChecking(false); setConversionError('');
    setAnalysisPosition(null); setAnalysisEvaluation(null); setAnalysisMoves([]); setAnalysisLoading(false); setAnalysisError('');
    setExplanation(''); setExplanationLoading(false); setAnalysisTimeline(null);
  }, [currentKey, safeIndex]);

  const requestHint = async () => {
    if (!current || hintLoading) return;
    hintController.current?.abort();
    const controller = new AbortController();
    hintController.current = controller;
    const requestId = ++hintRequestId.current;
    setHintLoading(true);
    try {
      const coach = readCoachConfig();
      const data = await requestCoachHint({ coach, fen: current.prevFen, color: current.color }, { signal: controller.signal });
      if (controller.signal.aborted || requestId !== hintRequestId.current) return;
      setHint(data.hint || 'Look for the piece with the most active options.');
      setHintVisible(true);
    } catch (error) {
      if (controller.signal.aborted || error?.name === 'AbortError' || requestId !== hintRequestId.current) return;
      setHint(`OpenCoach is unavailable: ${error.message}`);
      setHintVisible(true);
    } finally {
      if (hintController.current === controller) hintController.current = null;
      if (requestId === hintRequestId.current) setHintLoading(false);
    }
  };

  const evaluateAnalysisPosition = async (fen) => {
    analysisController.current?.abort();
    const controller = new AbortController();
    analysisController.current = controller;
    const requestId = ++analysisRequestId.current;
    setAnalysisLoading(true);
    setAnalysisError('');
    setAnalysisEvaluation(null);
    let lastPublish = 0;
    const receiveEvent = (event, data) => {
      if (requestId !== analysisRequestId.current) return;
      const now = Date.now();
      if (event !== 'complete' && now - lastPublish < 120) return;
      lastPublish = now;
      setAnalysisEvaluation(data);
    };
    try {
      await streamAnalysis(fen, { depth: 18, signal: controller.signal, onEvent: receiveEvent });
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

  const noteIncorrectAttempt = async (move, nextFen, known = null) => {
    const reviewKey = currentKey;
    const reviewColor = current.color;
    const knownDrop = Number(known?.drop);
    setAttemptReview({
      puzzleKey: reviewKey,
      fen: nextFen,
      san: move.san,
      timelineMove: { id: `attempt-${Date.now()}-${move.from}-${move.to}`, from: move.from, to: move.to },
      status: known ? 'ready' : 'checking',
      type: known?.type || '',
      drop: Number.isFinite(knownDrop) ? knownDrop : 0,
      bestReplyUci: known?.bestReplyUci || '',
      bestReply: known?.bestReplyUci ? sanForUci(nextFen, known.bestReplyUci) : '',
      score: known?.score || ''
    });
    if (known) return;
    attemptController.current?.abort();
    const controller = new AbortController();
    attemptController.current = controller;
    try {
      let solutionFen = null;
      try {
        const solutionPosition = new Chess(current.prevFen);
        solutionPosition.move({ from: current.answerUci.slice(0, 2), to: current.answerUci.slice(2, 4), ...(current.answerUci[4] ? { promotion: current.answerUci[4] } : {}) });
        solutionFen = solutionPosition.fen();
      } catch (_error) { /* Compare against the wrong move alone if the solution cannot be replayed. */ }
      const [wrongEvaluation, solutionEvaluation] = await Promise.all([
        analyzePosition(nextFen, { depth: 14, signal: controller.signal, fallback: 'Stockfish could not evaluate that move.' }),
        solutionFen ? analyzePosition(solutionFen, { depth: 14, signal: controller.signal, fallback: 'Stockfish could not evaluate the solution.' }).catch(() => null) : Promise.resolve(null)
      ]);
      if (controller.signal.aborted) return;
      const wrongExpected = expectedScoreForColor(Number(wrongEvaluation.rawCp), reviewColor);
      const bestExpected = solutionEvaluation ? expectedScoreForColor(Number(solutionEvaluation.rawCp), reviewColor) : wrongExpected;
      const drop = Math.max(0, bestExpected - wrongExpected);
      const type = solutionEvaluation
        ? drop >= 0.2 ? 'blunder' : drop >= 0.08 ? 'mistake' : drop >= 0.025 ? 'inaccuracy' : 'second-best'
        : '';
      setAttemptReview((existing) => existing?.puzzleKey === reviewKey && existing.fen === nextFen ? {
        ...existing,
        status: 'ready',
        type,
        drop,
        bestReplyUci: wrongEvaluation.bestMoveUci || '',
        bestReply: sanForUci(nextFen, wrongEvaluation.bestMoveUci),
        score: wrongEvaluation.score || ''
      } : existing);
    } catch (error) {
      if (controller.signal.aborted || error?.name === 'AbortError') return;
      setAttemptReview((existing) => existing?.puzzleKey === reviewKey && existing.fen === nextFen
        ? { ...existing, status: 'ready' }
        : existing);
    } finally {
      if (attemptController.current === controller) attemptController.current = null;
    }
  };

  const explainSolution = async () => {
    if (!current || explanationLoading) return;
    explanationController.current?.abort();
    const controller = new AbortController();
    explanationController.current = controller;
    const requestId = ++explanationRequestId.current;
    setExplanationLoading(true);
    setExplanation('');
    try {
      const coach = readCoachConfig();
      const data = await requestMoveExplanation({ coach, fen: current.prevFen, moveUci: current.answerUci, depth: 12 }, { signal: controller.signal });
      if (!controller.signal.aborted && requestId === explanationRequestId.current) setExplanation(data.explanation || 'OpenCoach could not produce an explanation.');
    } catch (error) {
      if (!controller.signal.aborted && error?.name !== 'AbortError' && requestId === explanationRequestId.current) {
        setExplanation(`OpenCoach is unavailable: ${error.message}`);
      }
    } finally {
      if (explanationController.current === controller) explanationController.current = null;
      if (requestId === explanationRequestId.current) setExplanationLoading(false);
    }
  };

  const exploreMove = (move, fen) => {
    setAnalysisPosition({ puzzleKey: currentKey, fen });
    setAnalysisMoves((moves) => [...moves.slice(-11), move.san]);
    setAnalysisTimeline({ puzzleKey: currentKey, move: { id: `${Date.now()}-${move.from}-${move.to}`, from: move.from, to: move.to } });
    evaluateAnalysisPosition(fen);
  };

  const complete = (candidate, safe = true, classificationType = '') => {
    const elapsed = Math.max(1, Math.round((Date.now() - startedAt.current) / 1000));
    playPuzzleResultFeedback(safe);
    setAcceptedType(classificationType);
    setRatingGain(safe && !progress.solved?.[candidate.puzzleKey] ? 12 : 0);
    onAttempt(candidate, safe, elapsed, mode);
    if (mode === 'training') {
      const firstTry = firstTryRef.current;
      setBlunderRepeat((store) => recordBlunderRepeat(store, candidate.puzzleKey, safe, { firstTry }));
    }
    setFeedback(safe ? 'correct' : 'incorrect');
    setChecking(false);
  };

  const checkConversionMove = async (attempt = conversionAttempt.current) => {
    if (!current || !attempt || attempt.puzzleKey !== currentKey || checking) return;
    checkController.current?.abort();
    const controller = new AbortController();
    checkController.current = controller;
    const requestId = ++conversionRequestId.current;
    setChecking(true);
    setConversionError('');
    try {
      const position = new Chess(attempt.nextFen);
      const isWinningCheckmate = position.isCheckmate() && position.turn() !== current.color;
      let accepted = isWinningCheckmate;
      let afterData = null;
      if (!isWinningCheckmate) {
        let baselineCp = Number(current.classification?.beforeCp);
        if (!Number.isFinite(baselineCp)) {
          const beforeData = await analyzePosition(current.prevFen, { depth: 14, signal: controller.signal, fallback: 'Stockfish could not evaluate the starting position.' });
          baselineCp = Number(beforeData.rawCp);
        }
        afterData = await analyzePosition(attempt.nextFen, { depth: 16, signal: controller.signal, fallback: 'Stockfish could not evaluate that move.' });
        const resultingCp = Number(afterData.rawCp);
        if (!Number.isFinite(baselineCp) || !Number.isFinite(resultingCp)) throw new Error('Stockfish returned an incomplete evaluation. Please try again.');
        const expectedLoss = Math.max(0, expectedScoreForColor(baselineCp, current.color) - expectedScoreForColor(resultingCp, current.color));
        accepted = expectedLoss <= 0.05;
      }
      if (controller.signal.aborted || requestId !== conversionRequestId.current || attempt.puzzleKey !== currentKey) return;
      conversionAttempt.current = null;
      if (accepted) {
        complete(current);
        beginSolutionAnalysis(attempt.nextFen, attempt.move.san, attempt.move);
      } else {
        noteIncorrectAttempt(attempt.move, attempt.nextFen, afterData ? {
          type: 'inaccuracy',
          drop: 0.08,
          bestReplyUci: afterData.bestMoveUci,
          score: afterData.score
        } : null);
        playPuzzleResultFeedback(false);
        onAttempt(current, false, 0, mode);
        setFeedback('incorrect');
      }
    } catch (error) {
      if (!controller.signal.aborted && error?.name !== 'AbortError' && requestId === conversionRequestId.current && attempt.puzzleKey === currentKey) {
        setConversionError(error.message || 'Could not check this move. Try again.');
      }
    } finally {
      if (checkController.current === controller) checkController.current = null;
      if (requestId === conversionRequestId.current) setChecking(false);
    }
  };

  const checkBlunderFixMove = async (move, nextFen) => {
    if (!current || checking) return;
    checkController.current?.abort();
    const controller = new AbortController();
    checkController.current = controller;
    const requestId = ++moveCheckRequestId.current;
    setChecking(true);
    setMoveCheckError('');
    setAttemptReview({
      puzzleKey: currentKey,
      fen: nextFen,
      san: move.san,
      timelineMove: { id: `attempt-${Date.now()}-${move.from}-${move.to}`, from: move.from, to: move.to },
      status: 'checking',
      type: '',
      drop: 0,
      bestReplyUci: '',
      bestReply: '',
      score: ''
    });
    try {
      const position = new Chess(nextFen);
      if (position.isCheckmate() && position.turn() !== current.color) {
        complete(current, true, 'best');
        beginSolutionAnalysis(nextFen, move.san, move);
        return;
      }
      let before = {
        rawCp: Number(current.classification?.beforeCp),
        bestMove: current.classification?.bestMove,
        bestMoveUci: current.answerUci || current.classification?.bestMoveUci
      };
      if (!Number.isFinite(before.rawCp)) {
        const evaluation = await analyzePosition(current.prevFen, { depth: 16, signal: controller.signal, fallback: 'Stockfish could not evaluate the starting position.' });
        before = { ...evaluation, bestMoveUci: current.answerUci || evaluation.bestMoveUci };
      }
      const after = await analyzePosition(nextFen, { depth: 16, signal: controller.signal, fallback: 'Stockfish could not evaluate that move.' });
      const resultingCp = Number(after.rawCp);
      if (!Number.isFinite(before.rawCp) || !Number.isFinite(resultingCp)) {
        throw new Error('Stockfish returned an incomplete evaluation. Please try again.');
      }
      const record = {
        prevFen: current.prevFen,
        fen: nextFen,
        color: current.color,
        san: move.san,
        uci: move.lan || `${move.from}${move.to}${move.promotion || ''}`,
        captured: Boolean(move.captured)
      };
      const classification = classifyBlunderFixMove(record, before, after);
      if (controller.signal.aborted || requestId !== moveCheckRequestId.current) return;
      if (isBlunderFixAccepted(classification)) {
        complete(current, true, classification.type);
        beginSolutionAnalysis(nextFen, move.san, move);
      } else {
        noteIncorrectAttempt(move, nextFen, {
          type: classification.type,
          drop: Number(classification.winDrop || 0) / 100,
          bestReplyUci: after.bestMoveUci,
          score: after.score
        });
        firstTryRef.current = false;
        setBlunderRepeat((store) => recordBlunderRepeat(store, current.puzzleKey, false, { firstTry: false }));
        playPuzzleResultFeedback(false);
        onAttempt(current, false, 0, mode);
        setFeedback('incorrect');
      }
    } catch (error) {
      if (controller.signal.aborted || error?.name === 'AbortError' || requestId !== moveCheckRequestId.current) return;
      setMoveCheckError(error.message || 'Could not check that move. Please try again.');
      setAttemptReview(null);
      setFeedback('incorrect');
    } finally {
      if (checkController.current === controller) checkController.current = null;
      if (requestId === moveCheckRequestId.current) setChecking(false);
    }
  };

  const submit = (move, nextFen, retry = false) => {
    if (!current || checking || (feedback && !retry)) return;
    if (retry) {
      setFeedback('');
      setAttemptReview(null);
      setMoveCheckError('');
      setAcceptedType('');
      setHint('');
      setHintVisible(false);
    }
    if (mode === 'conversion') {
      conversionAttempt.current = { puzzleKey: currentKey, move, nextFen };
      checkConversionMove(conversionAttempt.current);
      return;
    }
    const matches = move.lan === current.answerUci || move.san === current.classification?.bestMove;
    if (mode === 'training' && !matches) {
      checkBlunderFixMove(move, nextFen);
      return;
    }
    if (matches) {
      complete(current, true, mode === 'training' ? 'best' : '');
      beginSolutionAnalysis(nextFen, move.san, move);
      return;
    }
    if (mode === 'puzzles' || mode === 'woodpecker') noteIncorrectAttempt(move, nextFen);
    playPuzzleResultFeedback(false);
    onAttempt(current, false, 0, mode);
    setFeedback(mode === 'shield' ? 'unsafe' : 'incorrect');
  };

  const retryTrainingMove = (move, nextFen) => submit(move, nextFen, true);

  const chooseShieldMove = (kind) => {
    if (!current || feedback || checking) return;
    setChosenShieldKind(kind);
    if (kind === 'good') {
      const position = new Chess(current.prevFen);
      const move = position.move({ from: current.answerUci.slice(0, 2), to: current.answerUci.slice(2, 4), ...(current.answerUci[4] ? { promotion: current.answerUci[4] } : {}) });
      complete(current);
      if (move) beginSolutionAnalysis(position.fen(), move.san, move);
    } else {
      playPuzzleResultFeedback(false);
      onAttempt(current, false, 0, mode);
      setFeedback('unsafe');
    }
  };

  const nextPosition = () => {
    if (!candidates.length) return;
    if (mode === 'woodpecker' && safeIndex >= candidates.length - 1) {
      // Record this cycle's average solve time and repeat the EXACT same set for Cycles 1–5
      const avg = cycleSolveTimes.length
        ? Number((cycleSolveTimes.reduce((sum, s) => sum + s, 0) / cycleSolveTimes.length).toFixed(1))
        : Number(currentCycleAverage.toFixed(1)) || 0;
      if (avg > 0) {
        setWoodpeckerCycles((prev) => {
          const filtered = prev.filter((item) => item.cycle !== cycle);
          return [...filtered, { cycle, avgSeconds: avg, count: candidates.length }].sort((a, b) => a.cycle - b.cycle);
        });
      }
      setCycleSolveTimes([]);
      if (cycle >= 5) {
        setCycleComplete(true);
        onWoodpeckerCycle(5, true);
        return;
      }
      const nextCycle = cycle + 1;
      setCycle(nextCycle);
      onWoodpeckerCycle(nextCycle, false);
      savePuzzleCursor(cursorKey, { index: 0, skipPuzzleKey: current?.puzzleKey || '' });
      setIndex(0);
    } else {
      const nextIdx = (safeIndex + 1) % candidates.length;
      savePuzzleCursor(cursorKey, { index: nextIdx, skipPuzzleKey: current?.puzzleKey || '' });
      setIndex(nextIdx);
    }
    setFeedback(''); setChosenShieldKind(''); setAcceptedType(''); setAttemptReview(null); setMoveCheckError(''); setHint(''); setHintVisible(false);
  };

  const handleAnalyseFromPuzzle = (record) => {
    // Simultaneously advance to the next puzzle in the background and persist the
    // cursor so returning to the puzzles page always presents a brand-new puzzle.
    const nextCursor = advanceCursorAfterAnalysis(candidates, safeIndex, record?.puzzleKey || current?.puzzleKey || '');
    savePuzzleCursor(cursorKey, nextCursor);
    nextPosition();
    const returnTarget = mode === 'woodpecker' && woodpeckerSubMode === 'endgames' ? 'endgames' : mode;
    onAnalysePuzzle?.({ ...record, returnTo: returnTarget });
  };

  const restartCycle = () => {
    clearPuzzleCursor(cursorKey);
    setIndex(0); setCycle(1); setCycleComplete(false); setCycleSolveTimes([]); setWoodpeckerCycles([]);
    setFeedback(''); setChosenShieldKind(''); setAcceptedType(''); setAttemptReview(null); setMoveCheckError(''); setHint(''); setHintVisible(false);
    onWoodpeckerCycle(1, false);
  };

  const refreshPublicPositions = () => {
    clearPuzzleCursor(cursorKey);
    setIndex(0); setFeedback(''); setChosenShieldKind(''); setAcceptedType(''); setAttemptReview(null); setMoveCheckError(''); setHint(''); setHintVisible(false);
    if (mode === 'woodpecker') {
      setCycle(1);
      setCycleComplete(false);
      setCycleSolveTimes([]);
      setWoodpeckerCycles([]);
      setPublicPool([]);
      onWoodpeckerCycle(1, false);
    }
    setPoolRefresh((value) => value + 1);
  };

  const positionLabel = current ? mode === 'puzzles' || mode === 'woodpecker' ? `Position ${safeIndex + 1}` : `${current.moveNumber}${current.color === 'w' ? '.' : '...'} ${current.san}` : '';
  const pageTitle = mode === 'puzzles'
    ? 'One-Move Tactics'
    : mode === 'woodpecker' && woodpeckerSubMode === 'mate'
      ? 'Mate Drill'
      : mode === 'woodpecker' && woodpeckerSubMode === 'quiet'
        ? 'Quiet Moves Drill'
        : labels[mode]?.[0] || 'Training';
  const activeAttempt = attemptReview?.puzzleKey === currentKey ? attemptReview : null;
  const canRetryTraining = mode === 'training' && ['incorrect', 'unsafe'].includes(feedback);
  const boardOnMove = poolLoading || checking || (mode === 'shield' && feedback !== 'correct')
    ? undefined
    : feedback === 'correct'
      ? exploreMove
      : canRetryTraining
        ? retryTrainingMove
        : feedback
          ? undefined
          : submit;

  const displayedFen = analysisPosition && analysisPosition.puzzleKey === currentKey
    ? analysisPosition.fen
    : canRetryTraining
      ? current?.prevFen
      : activeAttempt?.fen || current?.prevFen;

  const sideToMove = displayedFen ? new Chess(displayedFen).turn() : current?.color;
  const sideToMoveLabel = sideToMove === 'b' ? 'Black' : 'White';
  const displayCheckmate = (() => { try { return Boolean(displayedFen) && new Chess(displayedFen).isCheckmate(); } catch (_error) { return false; } })();
  const bestReplyLabel = feedback === 'correct' && analysisPosition && analysisPosition.puzzleKey === currentKey
    ? sanForUci(analysisPosition.fen, analysisEvaluation?.bestMoveUci)
    : '';
  const bestLine = [bestMoveLabel, bestReplyLabel].filter(Boolean).join(' ');
  const attemptSummary = activeAttempt
    ? activeAttempt.status === 'checking'
      ? `You played ${activeAttempt.san}. Stockfish is checking what that move allows…`
      : `You played ${activeAttempt.san}. ${attemptQuality(activeAttempt.type)}${activeAttempt.bestReply ? ` Opponent reply: ${activeAttempt.bestReply}${activeAttempt.score ? ` (${activeAttempt.score})` : ''}.` : ''} Try a different move.`
    : '';

  const repeatNextLabel = currentRepeatEntry
    ? blunderRepeatIntervalLabel(BLUNDER_REPEAT_INTERVALS_MS[Math.min(Number(currentRepeatEntry.box || 0), BLUNDER_REPEAT_INTERVALS_MS.length - 1)])
    : '';

  // Highlight the original mistake/blunder move squares on the Blunder Fix board before the user solves it.
  const blunderType = current?.classification?.type || 'blunder';
  const blunderMeta = MOVE_QUALITY_PRESENTATION[blunderType] || MOVE_QUALITY_PRESENTATION.blunder;
  const blunderUci = current?.uci || '';
  const blunderHighlight = useMemo(() => (
    mode === 'training' && !feedback && !activeAttempt && blunderUci.length >= 4
      ? { from: blunderUci.slice(0, 2), to: blunderUci.slice(2, 4), type: blunderType, label: blunderMeta.label }
      : undefined
  ), [mode, feedback, activeAttempt, blunderUci, blunderType, blunderMeta.label]);

  const masteryDots = Math.min(3, Math.max(0, Number(currentRepeatEntry?.box || (feedback === 'correct' ? 1 : 0))));
  const shieldCoachMessage = feedback === 'correct'
    ? current?.safeReason || `Clean read! ${bestMoveLabel} keeps your position solid, whereas ${current?.san} falls into the trap.`
    : feedback === 'unsafe'
      ? current?.trapReason || `Careful — ${current?.san} drops the evaluation. ${bestMoveLabel} was the safe move here.`
      : "Two moves, one's a trap. Which do you trust?";

  const solvedInSet = candidates.filter((candidate) => progress.solved?.[candidate.puzzleKey]).length;
  const woodpeckerSolvedInCycle = Math.min(candidates.length, cycleSolveTimes.length);
  const woodpeckerProgressPct = candidates.length
    ? Math.min(100, (woodpeckerSolvedInCycle / candidates.length) * 100)
    : 0;

  return (
    <div className={`page puzzle-page${mode === 'training' ? ' training-cockpit' : ''}`}>
      <div className="puzzle-mobile-hud" data-testid="puzzle-mobile-hud">
        <div className="puzzle-mobile-hud-left">
          <strong>{compactPuzzleModeLabel(mode)}</strong>
          <span className="puzzle-mobile-hud-meta">
            {mode === 'puzzles'
              ? `${progress.rating} Elo · ${solvedInSet}/${candidates.length}`
              : mode === 'woodpecker'
                ? `Cycle ${cycle}/5 · ${safeIndex + 1}/${candidates.length}`
                : `${safeIndex + 1} / ${Math.max(1, candidates.length)}`}
          </span>
        </div>
        {(mode === 'puzzles' || mode === 'woodpecker') && (
          <div className="puzzle-mobile-hud-actions">
            <button
              type="button"
              className={`puzzle-mobile-source${puzzleSource === 'online' ? ' is-online' : ''}`}
              data-testid="puzzle-mobile-source-toggle"
              aria-pressed={puzzleSource === 'online'}
              onClick={() => {
                setPuzzleSource((prev) => (prev === 'offline' ? 'online' : 'offline'));
                setIndex(0);
              }}
            >
              {puzzleSource === 'offline' ? 'Offline 1.5k' : 'Online 6.15M'}
            </button>
            <button
              type="button"
              className="puzzle-mobile-refresh"
              disabled={poolLoading}
              onClick={refreshPublicPositions}
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>{poolLoading ? 'Loading…' : 'New set'}</span>
            </button>
          </div>
        )}
      </div>

      <section className="hero training-hero">
        <div>
          <span className="eyebrow">
            Training workspace · {mode === 'woodpecker'
              ? `Cycle ${cycle} / 5`
              : mode === 'puzzles'
                ? 'Public Lichess positions'
                : mode === 'training'
                  ? 'Spaced blunder repetition'
                  : mode === 'shield'
                    ? 'Personalized from your games'
                    : (usingStarterConversion ? 'Curated conversion drills' : 'Personalized from your games')}
          </span>
          <h1>{pageTitle}.</h1>
          <p>{labels[mode][1]}</p>
        </div>
        {mode === 'puzzles' ? (
          <div className="puzzle-rating" title={ratingTitle}>
            <Trophy size={18} />
            <strong>{progress.rating}</strong>
            <span>Training Elo · {candidates.filter((candidate) => progress.solved?.[candidate.puzzleKey]).length}/{candidates.length} in this set</span>
            <span className="public-puzzle-status" role="status">{publicPoolStatus}</span>
            <div className="puzzle-source-toggle" role="group" aria-label="Puzzle database source" data-testid="puzzle-source-toggle">
              <button
                type="button"
                className={puzzleSource === 'offline' ? 'primary compact' : 'secondary compact'}
                aria-pressed={puzzleSource === 'offline'}
                data-testid="puzzle-source-offline"
                onClick={() => { setPuzzleSource('offline'); setIndex(0); }}
              >
                Offline DB (1,521)
              </button>
              <button
                type="button"
                className={puzzleSource === 'online' ? 'primary compact' : 'secondary compact'}
                aria-pressed={puzzleSource === 'online'}
                data-testid="puzzle-source-online"
                onClick={() => { setPuzzleSource('online'); setIndex(0); }}
              >
                Online DB (6.15M)
              </button>
              <button className="ghost compact" disabled={poolLoading} onClick={refreshPublicPositions}>{poolLoading ? 'Loading…' : 'New set'}</button>
            </div>
          </div>
        ) : mode === 'shield' ? (
          <ShieldAlert size={40} />
        ) : (
          <Target size={40} />
        )}
      </section>

      {mode === 'training' && repeatStats && repeatStats.total > 0 && (
        <section className="panel blunder-repeat-bar" data-testid="blunder-repeat-bar" aria-label="Blunder repeat schedule">
          <div className="blunder-repeat-metrics">
            <div><strong>{repeatStats.due}</strong><span>due to repeat</span></div>
            <div><strong>{repeatStats.fresh}</strong><span>{repeatStats.fresh === 1 ? 'new blunder' : 'new blunders'}</span></div>
            <div><strong>{repeatStats.missed}</strong><span>missed</span></div>
            <div><strong>{repeatStats.mastered}</strong><span>mastered</span></div>
          </div>
          <div className="button-row" role="group" aria-label="Filter blunders">
            <button type="button" className={repeatFilter === 'due' ? 'primary compact' : 'secondary compact'} aria-pressed={repeatFilter === 'due'} onClick={() => setRepeatFilter('due')}>Due &amp; new</button>
            <button type="button" className={repeatFilter === 'missed' ? 'primary compact' : 'secondary compact'} aria-pressed={repeatFilter === 'missed'} disabled={repeatStats.missed === 0} onClick={() => setRepeatFilter('missed')}>Missed ({repeatStats.missed})</button>
            <button type="button" className={repeatFilter === 'all' ? 'primary compact' : 'secondary compact'} aria-pressed={repeatFilter === 'all'} onClick={() => setRepeatFilter('all')}>All ({repeatStats.total})</button>
          </div>
        </section>
      )}

      {/* Upgraded Woodpecker Cycle Tracker (Image 6) */}
      {mode === 'woodpecker' && (
        <section className="panel woodpecker-v2" data-testid="woodpecker-summary" aria-label="Woodpecker cycle progress">
          <div className="woodpecker-v2-top">
            <div className="woodpecker-v2-kicker">
              <strong className="is-amber">{primaryThemeLabel(current?.themes)}</strong>
              <span aria-hidden="true">·</span>
              <span>{tierForRating(current?.rating)}</span>
              <span aria-hidden="true">·</span>
              <span>Position {safeIndex + 1} / {candidates.length}</span>
            </div>
            <div className="woodpecker-v2-actions">
              <div className="puzzle-source-toggle" role="group" aria-label="Puzzle database source" data-testid="woodpecker-source-toggle">
                <button
                  type="button"
                  className={puzzleSource === 'offline' ? 'primary compact' : 'secondary compact'}
                  aria-pressed={puzzleSource === 'offline'}
                  onClick={() => { setPuzzleSource('offline'); setIndex(0); }}
                >
                  Offline (1,521)
                </button>
                <button
                  type="button"
                  className={puzzleSource === 'online' ? 'primary compact' : 'secondary compact'}
                  aria-pressed={puzzleSource === 'online'}
                  onClick={() => { setPuzzleSource('online'); setIndex(0); }}
                >
                  Online (6.15M)
                </button>
              </div>
              <span className="woodpecker-cycle-badge" data-testid="woodpecker-cycle-badge">Cycle {cycle} / 5</span>
              <button type="button" className="ghost compact" disabled={poolLoading} onClick={refreshPublicPositions} title="Load a new tactic set and restart at Cycle 1">
                <RefreshCw size={13} aria-hidden="true" /> New set
              </button>
            </div>
          </div>
          <div className="woodpecker-v2-metric">
            <span className="woodpecker-v2-label">AVERAGE SOLVE</span>
            <strong className="woodpecker-v2-time" data-testid="woodpecker-avg-solve">
              {currentCycleAverage > 0 ? currentCycleAverage.toFixed(1) : '—'}
              {currentCycleAverage > 0 && <small>s</small>}
            </strong>
          </div>
          <div className="woodpecker-v2-bar" role="progressbar" aria-valuenow={Math.round(woodpeckerProgressPct)} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ width: `${woodpeckerProgressPct}%` }} />
          </div>
          <div className="woodpecker-submodes" role="group" aria-label="Woodpecker sprint taxonomy filter" data-testid="woodpecker-submodes">
            {WOODPECKER_SUBMODES.map((sub) => (
              <button
                key={sub.id}
                type="button"
                className={woodpeckerSubMode === sub.id ? 'primary compact' : 'secondary compact'}
                aria-pressed={woodpeckerSubMode === sub.id}
                onClick={() => setWoodpeckerSubMode(sub.id)}
              >
                {sub.label}
              </button>
            ))}
          </div>
          {woodpeckerSubMode === 'endgames' && (
            <div className="endgame-cat-bar" role="group" aria-label="Endgame technique category" data-testid="endgame-category-bar">
              {ENDGAME_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  data-testid={`endgame-cat-${cat.id}`}
                  className={endgameCategory === cat.id ? 'primary compact' : 'secondary compact'}
                  aria-pressed={endgameCategory === cat.id}
                  onClick={() => setEndgameCategory(cat.id)}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          )}
          <div className="woodpecker-v2-chips" aria-label="Average solve time per cycle">
            {[1, 2, 3, 4, 5].map((c) => {
              const saved = woodpeckerCycles.find((entry) => entry.cycle === c);
              const isCurrent = c === cycle;
              const liveAvg = isCurrent && cycleSolveTimes.length
                ? (cycleSolveTimes.reduce((sum, s) => sum + s, 0) / cycleSolveTimes.length).toFixed(1)
                : null;
              const label = saved ? `${saved.avgSeconds.toFixed(1)}s` : liveAvg ? `${liveAvg}s` : `Cycle ${c}`;
              return (
                <span key={c} className={`woodpecker-chip${isCurrent ? ' is-active' : ''}${saved ? ' is-done' : ''}`}>
                  {label}
                </span>
              );
            })}
            <span className="woodpecker-status" role="status">{publicPoolStatus}</span>
          </div>
        </section>
      )}

      {current && !cycleComplete ? (
        usesSequenceSolver ? (
          <PuzzleSolver
            key={`${current.puzzleKey}-${safeIndex}-${cycle}`}
            puzzle={current}
            mode={mode}
            index={safeIndex}
            total={candidates.length}
            cycle={cycle}
            ratingBefore={progress.rating}
            autoAdvanceOnSolve={mode === 'woodpecker' && woodpeckerSubMode === 'mate'}
            onResult={(solved, seconds) => {
              if (mode === 'woodpecker' && Number.isFinite(Number(seconds))) {
                setCycleSolveTimes((prev) => [...prev, Math.max(0.5, Number(seconds))]);
              }
              const firstSolve = solved && !progress.solved?.[current.puzzleKey];
              onAttempt(current, solved, seconds, mode);
              return firstSolve ? 12 : 0;
            }}
            onComplete={(record) => {
              onPuzzleComplete?.(record);
              if (mode === 'woodpecker') onWoodpeckerCycle?.(cycle, false);
            }}
            onNext={nextPosition}
            onAnalysePuzzle={handleAnalyseFromPuzzle}
          />
        ) : mode === 'shield' ? (
          /* Upgraded Blunder Shield (Image 4) */
          <section className="panel shield-v2" key={`${current.puzzleKey}-${safeIndex}`} data-testid="training-session-shield">
            <div className="shield-v2-layout">
              <div className="shield-v2-board">
                <Board
                  key={`${current.puzzleKey}-${safeIndex}-${boardRevision}`}
                  fen={displayedFen}
                  orientation={current.color === 'b' ? 'b' : 'w'}
                  timelineMove={analysisTimeline?.puzzleKey === currentKey ? analysisTimeline.move : null}
                  bestMove={feedback ? current.answerUci : null}
                  onMove={feedback === 'correct' ? exploreMove : undefined}
                />
              </div>
              <div className="shield-v2-panel">
                <div className="shield-v2-meta">
                  <span className="shield-v2-turn" data-testid="shield-side-to-move">
                    {current.color === 'b' ? 'BLACK TO PLAY' : 'WHITE TO PLAY'}
                  </span>
                  <span className="shield-v2-count">
                    Position {safeIndex + 1} / {candidates.length} · {current.source}
                  </span>
                </div>

                <div className="shield-v2-choices" role="group" aria-label="Choose the safe move">
                  {shieldChoices.map((choice) => {
                    const isPicked = chosenShieldKind === choice.kind;
                    const isGood = choice.kind === 'good';
                    const stateClass = feedback
                      ? isGood
                        ? ' is-safe'
                        : isPicked
                          ? ' is-trap'
                          : ' is-muted'
                      : '';
                    return (
                      <button
                        key={choice.kind}
                        type="button"
                        data-testid={`shield-choice-${choice.kind}`}
                        className={`shield-v2-choice${stateClass}`}
                        disabled={Boolean(feedback) || checking}
                        onClick={() => chooseShieldMove(choice.kind)}
                      >
                        <span className={`shield-v2-dot${stateClass}`} aria-hidden="true">
                          {feedback && isGood ? <Check size={14} /> : feedback && isPicked ? <X size={14} /> : null}
                        </span>
                        <strong>{choice.san}</strong>
                      </button>
                    );
                  })}
                </div>

                <div className={`shield-v2-prompt${feedback === 'correct' ? ' is-good' : feedback === 'unsafe' ? ' is-bad' : ''}`} role="status">
                  <span className="shield-v2-prompt-icon" aria-hidden="true">
                    {feedback === 'correct' ? <Check size={16} /> : feedback === 'unsafe' ? <X size={16} /> : <ShieldAlert size={16} />}
                  </span>
                  <div className="shield-v2-prompt-copy">
                    <span className="shield-v2-prompt-label">
                      {feedback === 'correct' ? 'Safe move found' : feedback === 'unsafe' ? 'Trap triggered' : 'Position check'}
                    </span>
                    <p>{shieldCoachMessage}</p>
                  </div>
                </div>

                {feedback && (
                  <div className="shield-v2-actions">
                    {feedback === 'correct' && (
                      <span className="shield-v2-gain">
                        {ratingGain ? `+${ratingGain} Training Elo` : 'Trap dodged'}
                      </span>
                    )}
                    <div className="button-row">
                      {feedback === 'unsafe' && (
                        <button
                          type="button"
                          className="secondary compact"
                          onClick={() => {
                            setFeedback('');
                            setChosenShieldKind('');
                            setBoardRevision((r) => r + 1);
                          }}
                        >
                          Try again
                        </button>
                      )}
                      <button type="button" className="primary compact" onClick={nextPosition}>
                        Next dilemma →
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>
        ) : mode === 'training' ? (
          /* Upgraded Blunder Fix (Image 5) */
          <section className="panel blunder-fix-v2" key={`${current.puzzleKey}-${safeIndex}`} data-testid="training-session-training">
            <div className="blunder-fix-v2-layout">
              <div className="blunder-fix-v2-board">
                <Board
                  key={`${current.puzzleKey}-${safeIndex}-${boardRevision}`}
                  fen={displayedFen}
                  orientation={current.color === 'b' ? 'b' : 'w'}
                  timelineMove={analysisTimeline?.puzzleKey === currentKey ? analysisTimeline.move : canRetryTraining ? null : activeAttempt?.timelineMove || null}
                  bestMove={feedback === 'correct' ? (analysisEvaluation?.bestMoveUci || current.answerUci) : null}
                  reviewFeedback={blunderHighlight}
                  onMove={boardOnMove}
                />
              </div>

              <aside className="blunder-fix-v2-card">
                <div className="blunder-fix-v2-card-top">
                  <span className="blunder-fix-v2-source">
                    {current.source} · Position {safeIndex + 1}/{candidates.length}
                  </span>
                  <div className="blunder-fix-v2-dots" aria-label={`Mastery stage ${masteryDots} of 3`}>
                    {[0, 1, 2].map((dot) => (
                      <span key={dot} className={`blunder-dot${dot < masteryDots ? ' is-filled' : ''}`} />
                    ))}
                  </div>
                </div>

                <div className="blunder-fix-v2-verdict">
                  <span className={`blunder-seal is-${blunderType}`} aria-hidden="true">
                    <MoveQualityIcon type={blunderType} size={22} />
                  </span>
                  <div className="blunder-verdict-body">
                    <span className="blunder-played-label">You played</span>
                    <div className="blunder-move-row">
                      <strong className="blunder-san-chip">{current.san}</strong>
                      <span className={`blunder-tag is-${blunderType}`}>{String(blunderMeta?.label || blunderType).toUpperCase()}</span>
                    </div>
                    <p className="blunder-reason" data-testid="blunder-fix-reason">{blunderDiagnosis}</p>
                  </div>
                </div>

                <div className="blunder-fix-v2-prompt">
                  {moveCheckError ? (
                    <div className="error" role="alert">{moveCheckError}</div>
                  ) : checking ? (
                    <p className="blunder-prompt-line">Stockfish is checking your move…</p>
                  ) : feedback === 'correct' ? (
                    <>
                      <div className="success">
                        Move accepted ({acceptedType || 'best'}). Top engine line: <strong>{bestMoveLabel}</strong>.
                        {repeatNextLabel ? ` Next review in ${repeatNextLabel}.` : ''}
                      </div>
                      <div className="solution-explainer">
                        <span className="eyebrow">Why it works</span>
                        <p>{solutionExplanation(current.themes, acceptedType)}</p>
                        <div className="solution-line">
                          <span>Best line</span>
                          <strong>{bestLine}{analysisLoading ? ' …' : ''}</strong>
                        </div>
                      </div>
                    </>
                  ) : feedback === 'incorrect' ? (
                    <p className="blunder-prompt-line is-warn">{attemptSummary || 'That move still leaves trouble. Try a stronger move on the board.'}</p>
                  ) : (
                    <p className="blunder-prompt-line">Find a better move for {current.color === 'b' ? 'Black' : 'White'}.</p>
                  )}
                </div>

                {hintVisible && hint && <div className="puzzle-hint">{hint}</div>}

                <div className="button-row blunder-fix-v2-actions">
                  {!feedback && (
                    <button
                      type="button"
                      className="secondary compact"
                      disabled={hintLoading || checking}
                      onClick={() => {
                        if (hintVisible) setHintVisible(false);
                        else if (hint) setHintVisible(true);
                        else if (onAIFeatureRequest('puzzleHints')) requestHint();
                        else {
                          setHint(`Look for ${bestMoveLabel.slice(0, 1) === bestMoveLabel.slice(0, 1).toUpperCase() ? 'a piece move' : 'a pawn move'} starting from ${current.answerUci?.slice(0, 2) || 'an active square'}.`);
                          setHintVisible(true);
                        }
                      }}
                    >
                      {hintLoading ? 'Thinking…' : hintVisible ? 'Hide clue' : 'Show clue'}
                    </button>
                  )}
                  {feedback === 'correct' && (
                    <>
                      <button type="button" className="primary compact" onClick={nextPosition}>Next blunder →</button>
                      <button
                        type="button"
                        className="ghost compact"
                        onClick={() => {
                          setFeedback('');
                          setAnalysisPosition(null);
                          setAnalysisEvaluation(null);
                          setAnalysisMoves([]);
                          setAttemptReview(null);
                          setBoardRevision((revision) => revision + 1);
                        }}
                      >
                        Repeat
                      </button>
                    </>
                  )}
                  {feedback === 'incorrect' && (
                    <>
                      <button
                        type="button"
                        className="primary compact"
                        onClick={() => {
                          setFeedback('');
                          setAttemptReview(null);
                          setMoveCheckError('');
                          setAcceptedType('');
                          setBoardRevision((revision) => revision + 1);
                        }}
                      >
                        Try again
                      </button>
                      <button type="button" className="ghost compact" onClick={nextPosition}>Repeat later</button>
                    </>
                  )}
                </div>
              </aside>
            </div>
          </section>
        ) : (
          /* Conversion Trainer */
          <section className="panel puzzle-session" key={`${current.puzzleKey}-${safeIndex}-${cycle}`} data-testid={`training-session-${mode}`}>
            <div className="puzzle-session-head">
              <div>
                <span className="eyebrow">{usingStarterConversion ? 'Curated drill · Conversion technique' : 'Your game · Critical position'}</span>
                <h3>{positionLabel}</h3>
              </div>
              <span className={`label ${current.classification?.type || ''}`}>{current.classification?.type || 'tactic'}</span>
            </div>
            <div className="training-meta">
              <span>Position {safeIndex + 1} of {candidates.length}</span>
              <span>From {current.source}</span>
            </div>
            <div className="puzzle-content">
              <div className="training-board">
                <Board
                  key={`${current.puzzleKey}-${safeIndex}-${boardRevision}`}
                  fen={displayedFen}
                  orientation={current.color === 'b' ? 'b' : 'w'}
                  timelineMove={analysisTimeline?.puzzleKey === currentKey ? analysisTimeline.move : activeAttempt?.timelineMove || null}
                  bestMove={feedback === 'correct' ? analysisEvaluation?.bestMoveUci : null}
                  onMove={boardOnMove}
                />
              </div>
              <aside className="puzzle-rail">
                <div className="puzzle-coach">
                  <span className="eyebrow">{feedback === 'correct' ? 'Coach · solution position' : `Coach · ${sideToMoveLabel} to move`}</span>
                  <p>
                    {feedback === 'correct'
                      ? `Good move — you kept your advantage. The best line starts with ${bestMoveLabel}.`
                      : feedback === 'incorrect'
                        ? attemptSummary || 'That move gives up too much of your advantage. Find a move that keeps control.'
                        : checking
                          ? 'Stockfish is checking whether your move keeps the advantage…'
                          : `In ${current.source}, keep your advantage for ${current.color === 'w' ? 'White' : 'Black'}.`}
                  </p>
                  {conversionError && (
                    <div className="error" role="alert">
                      {conversionError}
                      <div className="button-row">
                        <button className="secondary compact" disabled={checking} onClick={() => checkConversionMove()}>{checking ? 'Checking…' : 'Retry evaluation'}</button>
                        <button className="ghost compact" onClick={() => { conversionAttempt.current = null; setConversionError(''); setBoardRevision((r) => r + 1); }}>Try another move</button>
                      </div>
                    </div>
                  )}
                  {feedback === 'correct' && (
                    <section className="puzzle-analysis" aria-live="polite">
                      <div className="puzzle-analysis-head">
                        <div><span className="eyebrow">Engine check</span><small>{analysisMoves.join(' · ') || 'Solution position'}</small></div>
                        <strong>{analysisLoading ? 'Analyzing…' : displayCheckmate ? 'Checkmate' : readableEngineScore(analysisEvaluation?.score)}</strong>
                      </div>
                      {analysisError && <div className="error" role="status">{analysisError}</div>}
                    </section>
                  )}
                  {(feedback === 'correct' || feedback === 'incorrect') && (
                    <div className="button-row">
                      {feedback === 'correct' && <button className="primary compact" onClick={nextPosition}>Next position</button>}
                      {feedback === 'incorrect' && (
                        <>
                          <button className="primary compact" onClick={() => { setFeedback(''); setAttemptReview(null); setBoardRevision((r) => r + 1); }}>Try again</button>
                          <button className="ghost compact" onClick={nextPosition}>Skip position</button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </aside>
            </div>
          </section>
        )
      ) : cycleComplete ? (
        <section className="panel training-session">
          <div className="success">
            Woodpecker 5-cycle run complete! Your pattern speed across cycles: {woodpeckerCycles.map((c) => `C${c.cycle} ${c.avgSeconds.toFixed(1)}s`).join(' → ') || 'recorded'}.
          </div>
          <div className="button-row">
            <button className="primary compact" onClick={refreshPublicPositions}>Start a fresh 5-cycle set</button>
            <button className="secondary compact" onClick={restartCycle}>Repeat this set from Cycle 1</button>
          </div>
        </section>
      ) : (
        <section className="panel training-session">
          <div className="empty-state">
            <h3>{mode === 'puzzles' || mode === 'woodpecker' ? (poolLoading ? 'Loading puzzles…' : 'Puzzle set unavailable') : repeatFilter === 'missed' && mode === 'training' ? 'No missed blunders' : 'No personal positions yet'}</h3>
            <p>{repeatFilter === 'missed' && mode === 'training' ? 'You have cleared all missed blunders. Switch back to Due & new or All to keep training.' : 'Review or import your games first. Critical positions from those reviews will appear here.'}</p>
            {repeatFilter === 'missed' && mode === 'training'
              ? <button className="primary compact" onClick={() => setRepeatFilter('due')}>Show all due blunders</button>
              : <button className="primary compact" onClick={onReview}>Open Game Review</button>}
          </div>
        </section>
      )}

      {externalLinksVisible() && (
        <section className="panel resources-card puzzles-external-card" data-testid="puzzles-external-card" aria-label="More puzzles on Lichess">
          <h3>More puzzles on Lichess</h3>
          {LICHESS_PUZZLE_LINKS.map((link) => <ExternalLichessLink key={link.path} path={link.path} label={link.label} />)}
        </section>
      )}
    </div>
  );
}
