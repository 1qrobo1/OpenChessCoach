import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  Activity, ArrowUpDown, BarChart2, ChevronLeft, ChevronRight, Cpu,
  Flag, Flame, RotateCcw, SkipBack, SkipForward, Undo2
} from 'lucide-react';
import { requestBotMove } from '../api/client.js';
import { START_FEN } from '../state/library.js';
import {
  BOARD_ORIENTATION_EVENT, BOARD_ORIENTATION_KEY,
  normalizeBoardOrientation, readBoardOrientation, readInteractionPreferences,
  saveBoardOrientation, saveInteractionPreferences
} from '../state/appearance.js';
import {
  ADAPTIVE_BOT_PERSONAS,
  BOT_PERSONAS,
  buildDeterministicBotChat
} from '../state/sparring-chat.js';
import {
  defaultAdaptiveRecord,
  readAdaptiveRatings,
  recordAdaptiveGameResult,
  saveAdaptiveRatings,
  stepAdaptiveInGameState
} from '../state/sparring-adaptive.js';
import {
  PIECE_SYMBOLS, buildSparringPgn, computeMaterialBalance,
  computeTakebackState, resolvePlayerColor
} from '../state/sparring-game.js';
import { Board, BoardAppearanceControl, BoardSoundControl } from '../components/Board.jsx';
import { useGlobalBoardShortcuts } from '../utils/board-shortcuts.js';
import './sparring.css';

export { BOT_PERSONAS, ADAPTIVE_BOT_PERSONAS };

function BotAvatar({ id, size = 44 }) {
  const isAdaptive = typeof id === 'string' && id.startsWith('adapt-');
  const pieces = {
    kid: (
      <>
        <circle cx="32" cy="22" r="7.5" fill="var(--occ-mint)" />
        <path d="M23 32 C23 28 41 28 41 32 L38 43 L26 43 Z" fill="var(--occ-mint)" fillOpacity="0.88" />
        <rect x="20" y="45" width="24" height="5" rx="2.5" fill="var(--occ-text)" fillOpacity="0.9" />
      </>
    ),
    looter: (
      <>
        <path
          d="M21 48 L21 43 L26 39 L24 31 L19 29 L21 22 L28 16 L35 16 L41 20 L44 27 L41 34 L36 33 L39 39 L44 43 L44 48 Z"
          fill="var(--occ-mint)"
          fillOpacity="0.92"
        />
        <circle cx="29" cy="23" r="1.8" fill="var(--occ-bg)" />
        <rect x="19" y="47" width="26" height="4" rx="2" fill="var(--occ-text)" fillOpacity="0.85" />
      </>
    ),
    fan: (
      <>
        <circle cx="32" cy="14" r="3" fill="var(--occ-mint)" />
        <path d="M32 18 C24 22 22 30 25 39 L39 39 C42 30 40 22 32 18 Z" fill="var(--occ-mint)" fillOpacity="0.92" />
        <line x1="27" y1="24" x2="36" y2="33" stroke="var(--occ-bg)" strokeWidth="2.4" strokeLinecap="round" />
        <rect x="20" y="42" width="24" height="4" rx="2" fill="var(--occ-text)" fillOpacity="0.82" />
        <rect x="18" y="47" width="28" height="4" rx="2" fill="var(--occ-text)" fillOpacity="0.9" />
      </>
    ),
    captain: (
      <>
        <path d="M20 17 H25 V22 H29 V17 H35 V22 H39 V17 H44 V26 L40 29 V41 H24 V29 L20 26 Z" fill="var(--occ-mint)" fillOpacity="0.94" />
        <rect x="20" y="43" width="24" height="4" rx="2" fill="var(--occ-text)" fillOpacity="0.85" />
        <rect x="18" y="48" width="28" height="3.5" rx="1.75" fill="var(--occ-text)" fillOpacity="0.92" />
      </>
    ),
    ghost: (
      <>
        <path d="M32 12 V21 M27.5 16.5 H36.5" stroke="var(--occ-mint)" strokeWidth="3" strokeLinecap="round" />
        <path d="M19 25 L25 39 H39 L45 25 L37 30 L32 22 L27 30 Z" fill="var(--occ-mint)" fillOpacity="0.95" />
        <rect x="21" y="41" width="22" height="4" rx="2" fill="var(--occ-text)" fillOpacity="0.85" />
        <rect x="18" y="46.5" width="28" height="4" rx="2" fill="var(--occ-text)" fillOpacity="0.95" />
      </>
    ),
    'adapt-400': (
      <>
        <path d="M35 14 L21 34 H31 L29 50 L43 30 H33 Z" fill="#38bdf8" />
      </>
    ),
    'adapt-800': (
      <>
        <circle cx="32" cy="32" r="14" fill="none" stroke="#38bdf8" strokeWidth="3" />
        <path d="M32 16 L36 28 L48 32 L36 36 L32 48 L28 36 L16 32 L28 28 Z" fill="#38bdf8" fillOpacity="0.9" />
      </>
    ),
    'adapt-1200': (
      <>
        <path d="M15 36 L23 36 L28 20 L35 44 L40 28 L49 28" fill="none" stroke="#38bdf8" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="49" cy="28" r="3" fill="var(--occ-text)" />
      </>
    ),
    'adapt-1600': (
      <>
        <path d="M32 14 L46 21 V33 C46 42 39 48 32 51 C25 48 18 42 18 33 V21 Z" fill="#38bdf8" fillOpacity="0.88" />
        <path d="M25 32 L30 37 L40 26" fill="none" stroke="var(--occ-bg)" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),
    'adapt-2000': (
      <>
        <path d="M17 44 L23 22 L32 31 L41 22 L47 44 Z" fill="#38bdf8" fillOpacity="0.94" />
        <circle cx="32" cy="17" r="3.2" fill="var(--occ-text)" />
        <rect x="18" y="46.5" width="28" height="3.8" rx="1.9" fill="var(--occ-text)" fillOpacity="0.9" />
      </>
    )
  };
  return (
    <svg className="bot-avatar-svg" viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
      <rect x="2" y="2" width="60" height="60" rx="14" fill="var(--occ-tile-2)" stroke="var(--occ-line-strong)" strokeWidth="1.5" />
      <rect
        x="6"
        y="6"
        width="52"
        height="52"
        rx="10"
        fill={isAdaptive ? 'rgba(56, 189, 248, 0.14)' : 'var(--occ-mint-tint)'}
      />
      {pieces[id] || pieces.ghost}
    </svg>
  );
}

function PlayerStrip({ isBot, persona, displayElo, sideColor, captured, advantage, isTurn, isThinking }) {
  const capturedColor = sideColor === 'w' ? 'b' : 'w';
  const glyphs = captured.map((type) => PIECE_SYMBOLS[capturedColor][type]).join('');

  return (
    <div className={`sp-player-strip${isTurn ? ' is-turn' : ''}`}>
      <div className="sp-player-id">
        {isBot
          ? <BotAvatar id={persona.id} size={26} />
          : <span className={`sp-color-chip ${sideColor === 'w' ? 'is-white' : 'is-black'}`} aria-hidden="true" />}
        <span className="sp-player-name">{isBot ? persona.name : 'You'}</span>
        <span className="sp-player-meta">
          {isBot ? `${displayElo} Elo` : (sideColor === 'w' ? 'White' : 'Black')}
        </span>
      </div>
      <div className="sp-material">
        {glyphs && <span className="sp-captured-glyphs" aria-label="Captured pieces">{glyphs}</span>}
        {advantage > 0 && <span className="sp-material-lead">+{advantage}</span>}
        {isThinking && <span className="sp-turn-tag">Thinking…</span>}
        {!isThinking && isTurn && !isBot && <span className="sp-turn-tag">Your turn</span>}
      </div>
    </div>
  );
}

export function SparringPage({ onReviewGame, onAnalyzeGame } = {}) {
  const [fen, setFen] = useState(START_FEN);
  const [history, setHistory] = useState([]);
  const [viewIndex, setViewIndex] = useState(null);
  const [sideChoice, setSideChoice] = useState('w'); // 'w' | 'random' | 'b'
  const [playerColor, setPlayerColor] = useState('w');
  const [orientation, setOrientation] = useState('w');
  const [rosterMode, setRosterMode] = useState('fixed'); // 'fixed' | 'adaptive'
  const [persona, setPersona] = useState(BOT_PERSONAS[1]);
  const [adaptiveRatings, setAdaptiveRatings] = useState(readAdaptiveRatings);
  const [adaptiveLive, setAdaptiveLive] = useState({ emaCp: 0, liveDelta: 0, effectiveElo: 1200, gear: 'steady' });
  const [lastAdaptiveUpdate, setLastAdaptiveUpdate] = useState(null);
  const [thinking, setThinking] = useState(false);
  const [message, setMessage] = useState('');
  const [talk, setTalk] = useState([]);
  const [tilt, setTilt] = useState(0);
  const [timelineMove, setTimelineMove] = useState(null);
  const [failedBotFen, setFailedBotFen] = useState(null);
  const [resignedBy, setResignedBy] = useState(null);
  const [boardResetKey, setBoardResetKey] = useState(0);

  const boardRef = useRef(null);
  const controlsRef = useRef(null);
  const botControllerRef = useRef(null);
  const focusRafRef = useRef(null);
  const sessionTokenRef = useRef(0);
  const randomSeedRef = useRef(1);
  const adaptiveLiveRef = useRef(adaptiveLive);
  const adaptiveRatingsRef = useRef(adaptiveRatings);
  const matchRecordedRef = useRef(false);

  adaptiveLiveRef.current = adaptiveLive;
  adaptiveRatingsRef.current = adaptiveRatings;

  useEffect(() => () => {
    botControllerRef.current?.abort();
    botControllerRef.current = null;
    if (focusRafRef.current) {
      window.cancelAnimationFrame(focusRafRef.current);
      focusRafRef.current = null;
    }
  }, []);

  const isAdaptivePersona = Boolean(persona?.adaptive);
  const activeAdaptiveRecord = isAdaptivePersona
    ? (adaptiveRatings[persona.id] || defaultAdaptiveRecord(persona.baseElo))
    : null;

  const liveIndex = history.length - 1;
  const activeIndex = viewIndex === null ? liveIndex : Math.max(-1, Math.min(liveIndex, viewIndex));
  const viewingHistory = viewIndex !== null && activeIndex < liveIndex;
  const activeEntry = activeIndex >= 0 ? history[activeIndex] : null;
  const displayedFen = viewingHistory ? (activeEntry?.fen || START_FEN) : fen;
  const displayedTimeline = viewingHistory
    ? (activeEntry?.from && activeEntry?.to ? { id: `hist-${activeIndex}-${activeEntry.from}-${activeEntry.to}`, from: activeEntry.from, to: activeEntry.to } : null)
    : timelineMove;

  const position = useMemo(() => new Chess(fen), [fen]);
  const material = useMemo(() => computeMaterialBalance(displayedFen), [displayedFen]);
  const botColor = playerColor === 'w' ? 'b' : 'w';
  const isCheckmate = position.isCheckmate();
  const isDraw = position.isDraw();
  const gameOver = Boolean(resignedBy) || position.isGameOver();
  const activeDisplayElo = isAdaptivePersona
    ? (!gameOver && history.length > 0 ? adaptiveLive.effectiveElo : activeAdaptiveRecord.currentElo)
    : persona.elo;

  const jumpTo = (nextIndex) => {
    const clamped = Math.max(-1, Math.min(liveIndex, nextIndex));
    setViewIndex(clamped >= liveIndex ? null : clamped);
    if (focusRafRef.current) window.cancelAnimationFrame(focusRafRef.current);
    focusRafRef.current = window.requestAnimationFrame(() => {
      focusRafRef.current = null;
      boardRef.current?.focus();
    });
  };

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

  const flipBoard = () => setOrientation((value) => saveBoardOrientation(value === 'w' ? 'b' : 'w'));
  const toggleSound = () => saveInteractionPreferences({ sounds: !readInteractionPreferences().sounds });

  useGlobalBoardShortcuts({
    containerRef: boardRef,
    controlsRef,
    enabled: true,
    onPrev: () => { if (history.length) setViewIndex((current) => Math.max(-1, (current === null ? liveIndex : current) - 1)); },
    onNext: () => {
      if (!history.length) return;
      setViewIndex((current) => {
        const next = Math.min(liveIndex, (current === null ? liveIndex : current) + 1);
        return next >= liveIndex ? null : next;
      });
    },
    onFirst: () => { if (history.length) setViewIndex(-1); },
    onLast: () => { if (history.length) setViewIndex(null); },
    onFlip: flipBoard,
    onToggleSound: toggleSound
  });

  const finalizeAdaptiveMatch = useCallback((activePersona, outcome, plyCount) => {
    if (!activePersona?.adaptive || matchRecordedRef.current) return;
    matchRecordedRef.current = true;
    const currentMap = adaptiveRatingsRef.current;
    const prevRecord = currentMap[activePersona.id] || defaultAdaptiveRecord(activePersona.baseElo);
    const { record: nextRecord, delta } = recordAdaptiveGameResult(prevRecord, { outcome, plyCount });
    const nextMap = { ...currentMap, [activePersona.id]: nextRecord };
    saveAdaptiveRatings(nextMap);
    setAdaptiveRatings(nextMap);
    const settledLive = { emaCp: 0, liveDelta: 0, effectiveElo: nextRecord.currentElo, gear: 'steady' };
    adaptiveLiveRef.current = settledLive;
    setAdaptiveLive(settledLive);
    setLastAdaptiveUpdate({
      botId: activePersona.id,
      previousElo: prevRecord.currentElo,
      nextElo: nextRecord.currentElo,
      delta
    });
  }, []);

  const applyBotResponse = useCallback((data, activePersona, activeBotColor, nextPly, currentTilt) => {
    const botScore = Number(data.rawCp || 0) * (activeBotColor === 'w' ? 1 : -1);
    const nextTilt = botScore < -250 ? Math.min(5, currentTilt + 1) : Math.max(0, currentTilt - 1);
    setTilt(nextTilt);

    let nextAdaptiveGear = 'steady';
    if (activePersona?.adaptive) {
      const baseRecord = adaptiveRatingsRef.current[activePersona.id] || defaultAdaptiveRecord(activePersona.baseElo);
      const nextLive = stepAdaptiveInGameState(adaptiveLiveRef.current, {
        currentElo: baseRecord.currentElo,
        botScoreCp: botScore,
        ply: nextPly
      });
      adaptiveLiveRef.current = nextLive;
      setAdaptiveLive(nextLive);
      nextAdaptiveGear = nextLive.gear;
    }

    setTimelineMove(data.move?.from && data.move?.to ? { id: `bot-${nextPly}-${data.move.uci}`, from: data.move.from, to: data.move.to } : null);
    setFen(data.fen);
    setHistory((items) => [...items, {
      fen: data.fen,
      from: data.move?.from,
      to: data.move?.to,
      promotion: data.move?.promotion,
      color: activeBotColor
    }]);

    const afterBot = new Chess(data.fen);
    if (afterBot.isGameOver()) {
      if (afterBot.isCheckmate()) {
        finalizeAdaptiveMatch(activePersona, 'loss', nextPly);
      } else if (afterBot.isDraw()) {
        finalizeAdaptiveMatch(activePersona, 'draw', nextPly);
      }
    }

    const chatEntry = buildDeterministicBotChat({
      persona: activePersona,
      move: data.move,
      ply: nextPly,
      tilt: nextTilt,
      adaptiveGear: nextAdaptiveGear,
      gameOver: afterBot.isGameOver(),
      isCheckmate: afterBot.isCheckmate(),
      isDraw: afterBot.isDraw(),
      playerDeliveredMate: false
    });
    setTalk((items) => [...items.slice(-5), {
      id: `chat-${activePersona.id}-${nextPly}`,
      ply: nextPly,
      text: chatEntry.text,
      tilted: chatEntry.tilted
    }]);
  }, [finalizeAdaptiveMatch]);

  const triggerBotMove = useCallback(async ({ targetFen, activePersona, activeBotColor, nextPly, currentTilt, token, targetElo }) => {
    botControllerRef.current?.abort();
    const controller = new AbortController();
    botControllerRef.current = controller;
    setThinking(true);
    setMessage('');
    try {
      const data = await requestBotMove({
        fen: targetFen,
        personaId: activePersona.id,
        tilt: currentTilt,
        ...(activePersona.adaptive && Number.isFinite(targetElo) ? { targetElo } : {})
      }, { signal: controller.signal });
      if (controller.signal.aborted || sessionTokenRef.current !== token) return;
      applyBotResponse(data, activePersona, activeBotColor, nextPly, currentTilt);
      setFailedBotFen(null);
    } catch (error) {
      if (controller.signal.aborted || error?.name === 'AbortError' || sessionTokenRef.current !== token) return;
      setFailedBotFen(targetFen);
      setMessage(`Could not fetch ${activePersona.name}'s reply: ${error.message}`);
    } finally {
      if (botControllerRef.current === controller) botControllerRef.current = null;
      if (sessionTokenRef.current === token) setThinking(false);
    }
  }, [applyBotResponse]);

  const startMatch = useCallback((nextPersona, nextChoice) => {
    botControllerRef.current?.abort();
    botControllerRef.current = null;
    const token = sessionTokenRef.current + 1;
    sessionTokenRef.current = token;
    matchRecordedRef.current = false;
    const resolvedSide = resolvePlayerColor(nextChoice, randomSeedRef.current);
    if (nextChoice === 'random') randomSeedRef.current += 1;

    const initialAdaptiveElo = nextPersona?.adaptive
      ? (adaptiveRatingsRef.current[nextPersona.id]?.currentElo ?? nextPersona.baseElo)
      : nextPersona.elo;
    const initialLive = {
      emaCp: 0,
      liveDelta: 0,
      effectiveElo: initialAdaptiveElo,
      gear: 'steady'
    };
    adaptiveLiveRef.current = initialLive;

    setPersona(nextPersona);
    setRosterMode(nextPersona?.adaptive ? 'adaptive' : 'fixed');
    setSideChoice(nextChoice);
    setPlayerColor(resolvedSide);
    setOrientation(saveBoardOrientation(resolvedSide));
    setFen(START_FEN);
    setHistory([]);
    setViewIndex(null);
    setTimelineMove(null);
    setFailedBotFen(null);
    setResignedBy(null);
    setMessage('');
    setTalk([]);
    setTilt(0);
    setAdaptiveLive(initialLive);
    setLastAdaptiveUpdate(null);
    setThinking(false);
    setBoardResetKey((k) => k + 1);

    if (resolvedSide === 'b') {
      triggerBotMove({
        targetFen: START_FEN,
        activePersona: nextPersona,
        activeBotColor: 'w',
        nextPly: 1,
        currentTilt: 0,
        token,
        targetElo: initialAdaptiveElo
      });
    }
  }, [triggerBotMove]);

  const switchRosterMode = (nextMode) => {
    if (nextMode === rosterMode || thinking) return;
    setRosterMode(nextMode);
    if (history.length === 0) {
      const defaultBot = nextMode === 'adaptive' ? ADAPTIVE_BOT_PERSONAS[2] : BOT_PERSONAS[1];
      startMatch(defaultBot, sideChoice);
    }
  };

  const resetAdaptiveBot = () => {
    if (!persona?.adaptive || thinking) return;
    const resetRecord = defaultAdaptiveRecord(persona.baseElo);
    const nextMap = { ...adaptiveRatingsRef.current, [persona.id]: resetRecord };
    saveAdaptiveRatings(nextMap);
    setAdaptiveRatings(nextMap);
    const resetLive = { emaCp: 0, liveDelta: 0, effectiveElo: persona.baseElo, gear: 'steady' };
    adaptiveLiveRef.current = resetLive;
    setAdaptiveLive(resetLive);
    setLastAdaptiveUpdate(null);
  };

  const play = async (move, nextFen) => {
    if (gameOver || thinking || viewingHistory) return;
    if (move.color !== playerColor) return;
    const token = sessionTokenRef.current;
    const playerPly = history.length + 1;
    setViewIndex(null);
    setFen(nextFen);
    setHistory((items) => [...items, {
      fen: nextFen,
      from: move.from,
      to: move.to,
      promotion: move.promotion,
      color: move.color
    }]);
    setTimelineMove(move?.from && move?.to ? { id: `ply-${playerPly}-${move.from}-${move.to}`, from: move.from, to: move.to } : null);
    setMessage('');

    const botPosition = new Chess(nextFen);
    if (botPosition.isGameOver()) {
      if (botPosition.isCheckmate()) {
        finalizeAdaptiveMatch(persona, 'win', playerPly);
      } else if (botPosition.isDraw()) {
        finalizeAdaptiveMatch(persona, 'draw', playerPly);
      }
      const chatEntry = buildDeterministicBotChat({
        persona,
        move,
        ply: playerPly,
        tilt,
        gameOver: true,
        isCheckmate: botPosition.isCheckmate(),
        isDraw: botPosition.isDraw(),
        playerDeliveredMate: botPosition.isCheckmate()
      });
      setTalk((items) => [...items.slice(-5), {
        id: `chat-${persona.id}-${playerPly}-end`,
        ply: playerPly,
        text: chatEntry.text,
        tilted: chatEntry.tilted
      }]);
      return;
    }

    const requestElo = persona.adaptive
      ? adaptiveLiveRef.current.effectiveElo
      : persona.elo;

    await triggerBotMove({
      targetFen: nextFen,
      activePersona: persona,
      activeBotColor: botPosition.turn(),
      nextPly: playerPly + 1,
      currentTilt: tilt,
      token,
      targetElo: requestElo
    });
  };

  const retryBotMove = () => {
    if (!failedBotFen || thinking) return;
    const token = sessionTokenRef.current;
    const botPosition = new Chess(failedBotFen);
    triggerBotMove({
      targetFen: failedBotFen,
      activePersona: persona,
      activeBotColor: botPosition.turn(),
      nextPly: history.length + 1,
      currentTilt: tilt,
      token,
      targetElo: persona.adaptive ? adaptiveLiveRef.current.effectiveElo : persona.elo
    });
  };

  const takeback = () => {
    if (thinking) return;
    const next = computeTakebackState({ history, talk, playerColor });
    if (!next.canTakeback) return;
    botControllerRef.current?.abort();
    botControllerRef.current = null;
    sessionTokenRef.current += 1;
    setHistory(next.history);
    setFen(next.fen);
    setTimelineMove(next.timelineMove);
    setTalk(next.talk);
    setViewIndex(null);
    setFailedBotFen(null);
    setResignedBy(null);
    setMessage('');
    setTilt((value) => Math.max(0, value - 1));
    if (persona.adaptive && next.history.length === 0) {
      const baseCurrent = adaptiveRatingsRef.current[persona.id]?.currentElo ?? persona.baseElo;
      const resetLive = { emaCp: 0, liveDelta: 0, effectiveElo: baseCurrent, gear: 'steady' };
      adaptiveLiveRef.current = resetLive;
      setAdaptiveLive(resetLive);
    }
  };

  const resign = () => {
    if (thinking || gameOver || history.length === 0) return;
    botControllerRef.current?.abort();
    botControllerRef.current = null;
    sessionTokenRef.current += 1;
    setResignedBy(playerColor);
    setFailedBotFen(null);
    setMessage('');
    finalizeAdaptiveMatch(persona, 'loss', history.length);
    const chatEntry = buildDeterministicBotChat({
      persona,
      ply: history.length,
      tilt,
      playerResigned: true
    });
    setTalk((items) => [...items.slice(-5), {
      id: `chat-${persona.id}-${history.length}-resign`,
      ply: history.length,
      text: chatEntry.text,
      tilted: false
    }]);
  };

  const effectivePersonaForPgn = useMemo(() => ({
    ...persona,
    elo: activeDisplayElo
  }), [persona, activeDisplayElo]);

  const handleReviewGame = () => {
    if (!onReviewGame || history.length === 0) return;
    const pgn = buildSparringPgn({ history, playerColor, persona: effectivePersonaForPgn, resignedBy });
    onReviewGame(pgn, {
      white: playerColor === 'w' ? 'You' : persona.name,
      black: playerColor === 'b' ? 'You' : persona.name
    });
  };

  const handleAnalyzeGame = () => {
    if (!onAnalyzeGame || history.length === 0) return;
    const pgn = buildSparringPgn({ history, playerColor, persona: effectivePersonaForPgn, resignedBy });
    onAnalyzeGame({
      pgn,
      orientation: playerColor,
      title: `Sparring vs ${persona.name}`
    });
  };

  const canTakeback = !thinking && history.some((entry) => entry.color === playerColor);
  const canResign = !thinking && !gameOver && history.length > 0;
  const latestVoice = talk.length > 0 ? talk[talk.length - 1] : { text: persona.tagline, tilted: false };
  const previousVoices = talk.length > 1 ? talk.slice(-3, -1) : [];

  const winnerIsPlayer = isCheckmate && position.turn() !== playerColor;
  const outcomeTitle = resignedBy
    ? `You resigned · ${persona.name} wins`
    : isCheckmate
      ? (winnerIsPlayer ? `Checkmate · You beat ${persona.name}` : `Checkmate · ${persona.name} wins`)
      : isDraw
        ? 'Game drawn'
        : '';

  const boardStatusLabel = viewingHistory
    ? 'Viewing earlier position'
    : thinking
      ? `${persona.name} is thinking…`
      : resignedBy
        ? 'Resigned'
        : isCheckmate
          ? 'Checkmate'
          : isDraw
            ? 'Draw'
            : history.length === 0
              ? 'Your move'
              : 'Your turn';

  const topIsBot = orientation === playerColor;
  const topSideColor = topIsBot ? botColor : playerColor;
  const bottomSideColor = topIsBot ? playerColor : botColor;
  const currentTurn = position.turn();

  const stripProps = (isBot, color) => ({
    isBot,
    persona,
    displayElo: activeDisplayElo,
    sideColor: color,
    captured: color === 'w' ? material.capturedByWhite : material.capturedByBlack,
    advantage: color === 'w' ? material.whiteAdvantage : material.blackAdvantage,
    isTurn: !gameOver && !viewingHistory && currentTurn === color,
    isThinking: isBot && thinking
  });

  const visibleRoster = rosterMode === 'adaptive' ? ADAPTIVE_BOT_PERSONAS : BOT_PERSONAS;
  const adaptiveGearLabel = adaptiveLive.gear === 'up'
    ? 'Stepping up'
    : adaptiveLive.gear === 'down'
      ? 'Giving room'
      : 'Matched';

  return (
    <div className="sp-screen" data-testid="sparring-page">
      <div className="sp-roster-shell">
        <div className="sp-roster-head">
          <div className="sp-seg sp-mode-switch" role="group" aria-label="Bot category">
            <button
              type="button"
              data-testid="sparring-mode-fixed"
              className={rosterMode === 'fixed' ? 'is-active' : ''}
              aria-pressed={rosterMode === 'fixed'}
              disabled={thinking}
              onClick={() => switchRosterMode('fixed')}
            >
              Fixed Maia
            </button>
            <button
              type="button"
              data-testid="sparring-mode-adaptive"
              className={rosterMode === 'adaptive' ? 'is-active' : ''}
              aria-pressed={rosterMode === 'adaptive'}
              disabled={thinking}
              onClick={() => switchRosterMode('adaptive')}
            >
              Adaptive (400–2000)
            </button>
          </div>
          <span className="sp-roster-note">
            {rosterMode === 'adaptive'
              ? 'Scales strength move by move and across matches from each base rating.'
              : 'Steady Maia human play at each fixed rating band.'}
          </span>
        </div>

        <section className="sp-roster" aria-label={rosterMode === 'adaptive' ? 'Choose an adaptive sparring bot' : 'Choose a Maia sparring bot'}>
          {visibleRoster.map((bot) => {
            const isActive = persona.id === bot.id;
            const botElo = bot.adaptive
              ? (adaptiveRatings[bot.id]?.currentElo ?? bot.baseElo)
              : bot.elo;
            return (
              <button
                type="button"
                className={`sp-bot-pill${isActive ? ' is-active' : ''}${bot.adaptive ? ' is-adaptive' : ''}`}
                key={bot.id}
                data-testid={`bot-card-${bot.id}`}
                aria-pressed={isActive}
                onClick={() => startMatch(bot, sideChoice)}
                disabled={thinking}
              >
                <BotAvatar id={bot.id} size={34} />
                <span className="sp-bot-pill-copy">
                  <strong>{bot.name}</strong>
                  <span>{bot.adaptive ? `Base ${bot.baseElo}` : bot.subtitle}</span>
                </span>
                <span className="sp-bot-pill-elo">{botElo}</span>
              </button>
            );
          })}
        </section>
      </div>

      <div className="sp-workspace">
        <div className="sp-board-col">
          <PlayerStrip {...stripProps(topIsBot, topSideColor)} />

          <div
            ref={boardRef}
            className="sp-board-host"
            data-testid="sparring-board-focus"
            tabIndex={0}
            role="group"
            aria-label="Sparring board. Click or drag pieces to play, or use Left and Right arrow keys to step through positions."
            onClick={(event) => event.currentTarget.focus()}
          >
            <Board
              fen={displayedFen}
              orientation={orientation}
              resetKey={boardResetKey}
              timelineMove={displayedTimeline}
              showFooter={false}
              arrowNavigation
              keyboardTabIndex={-1}
              onMove={thinking || gameOver || failedBotFen || viewingHistory || currentTurn !== playerColor ? undefined : play}
            />
          </div>

          <PlayerStrip {...stripProps(!topIsBot, bottomSideColor)} />

          <div className="sp-toolbar" ref={controlsRef} role="group" aria-label="Sparring board controls">
            <p className="sp-status-text" data-testid="sparring-status">
              {boardStatusLabel}
            </p>
            <div className="sp-toolbar-nav">
              <button type="button" className="sp-icon-btn" aria-label="Go to the starting position" disabled={!history.length || activeIndex <= -1} onClick={() => jumpTo(-1)}><SkipBack size={15} /></button>
              <button type="button" className="sp-icon-btn" aria-label="Previous position" disabled={!history.length || activeIndex <= -1} onClick={() => jumpTo(activeIndex - 1)}><ChevronLeft size={15} /></button>
              <button type="button" className="sp-icon-btn" aria-label="Next position" disabled={!history.length || activeIndex >= liveIndex} onClick={() => jumpTo(activeIndex + 1)}><ChevronRight size={15} /></button>
              <button type="button" className="sp-icon-btn" aria-label="Go to the current position" disabled={!history.length || activeIndex >= liveIndex} onClick={() => jumpTo(liveIndex)}><SkipForward size={15} /></button>
              <button type="button" className="sp-icon-btn" data-testid="sparring-flip" aria-label="Flip board" aria-pressed={orientation === 'b'} title="Flip board (F)" onClick={flipBoard}><ArrowUpDown size={15} /></button>
              <BoardSoundControl className="sp-icon-btn" />
              <BoardAppearanceControl />
            </div>
          </div>

          {viewingHistory && (
            <div className="sp-history-banner" role="status">
              <span>Viewing an earlier position.</span>
              <button type="button" className="sp-action-btn" onClick={() => jumpTo(liveIndex)}>Return to live</button>
            </div>
          )}
        </div>

        <aside className="sp-sidebar" aria-label="Sparring match controls">
          <div className="sp-sidebar-head">
            <BotAvatar id={persona.id} size={44} />
            <div className="sp-sidebar-title">
              <h1>{persona.name}</h1>
              <span>
                {isAdaptivePersona
                  ? `${persona.subtitle} · Base ${persona.baseElo} · Adaptive ${activeDisplayElo}`
                  : `${persona.subtitle} · ${persona.elo} Elo · Maia human play`}
              </span>
            </div>
          </div>

          {isAdaptivePersona && activeAdaptiveRecord && (
            <div className="sp-adaptive-card" data-testid="sparring-adaptive-panel">
              <div className="sp-adaptive-row">
                <span className="sp-adaptive-label">
                  <Activity size={13} aria-hidden="true" />
                  Adaptive level
                </span>
                <span className={`sp-adaptive-gear is-${adaptiveLive.gear}`}>
                  {adaptiveGearLabel}
                </span>
              </div>
              <div className="sp-adaptive-metrics">
                <div>
                  <span className="sp-adaptive-k">Base</span>
                  <strong className="sp-adaptive-v">{persona.baseElo}</strong>
                </div>
                <div>
                  <span className="sp-adaptive-k">Playing now</span>
                  <strong className="sp-adaptive-v" data-testid="sparring-adaptive-elo">{activeDisplayElo}</strong>
                </div>
                <div>
                  <span className="sp-adaptive-k">Record</span>
                  <strong className="sp-adaptive-v">
                    {activeAdaptiveRecord.games > 0
                      ? `${activeAdaptiveRecord.wins}W–${activeAdaptiveRecord.losses}L${activeAdaptiveRecord.draws > 0 ? `–${activeAdaptiveRecord.draws}D` : ''}`
                      : 'New'}
                  </strong>
                </div>
              </div>
              {(activeAdaptiveRecord.currentElo !== persona.baseElo || activeAdaptiveRecord.games > 0) && (
                <button
                  type="button"
                  className="sp-adaptive-reset"
                  data-testid="sparring-adaptive-reset"
                  disabled={thinking}
                  onClick={resetAdaptiveBot}
                >
                  Reset to base {persona.baseElo}
                </button>
              )}
            </div>
          )}

          <div className="sp-side-row">
            <span className="sp-field-label">Play as</span>
            <div className="sp-seg" role="group" aria-label="Choose your color">
              {[
                { id: 'w', label: 'White' },
                { id: 'random', label: 'Random' },
                { id: 'b', label: 'Black' }
              ].map((option) => (
                <button
                  key={option.id}
                  type="button"
                  data-testid={`sparring-side-${option.id}`}
                  className={sideChoice === option.id ? 'is-active' : ''}
                  aria-pressed={sideChoice === option.id}
                  disabled={thinking}
                  onClick={() => startMatch(persona, option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div
            className={`sp-chat-card${latestVoice.tilted ? ' is-tilted' : ''}`}
            data-testid="sparring-bot-chat"
            aria-live="polite"
          >
            {previousVoices.length > 0 && (
              <div className="sp-chat-history">
                {previousVoices.map((entry) => (
                  <p className="sp-chat-prev" key={entry.id}>{entry.text}</p>
                ))}
              </div>
            )}
            <p className="sp-chat-latest">{thinking ? 'Thinking through the position…' : latestVoice.text}</p>
          </div>

          {tilt > 0 && (
            <div className="sp-pressure" aria-label={`Pressure level ${tilt} of 5`}>
              <span className="sp-pressure-label"><Flame size={13} aria-hidden="true" /> Pressure</span>
              <div className="sp-pressure-track"><i style={{ width: `${(tilt / 5) * 100}%` }} /></div>
              <strong>{tilt}/5</strong>
            </div>
          )}

          {failedBotFen ? (
            <div className="sparring-recovery">
              <p className="error" role="alert">{message}</p>
              <button type="button" className="sp-action-btn" onClick={retryBotMove} disabled={thinking}>
                {thinking ? 'Retrying…' : 'Retry bot reply'}
              </button>
            </div>
          ) : message && <div className="error" role="alert">{message}</div>}

          {gameOver && (
            <div className="sp-outcome-card" data-testid="sparring-outcome" role="status">
              <strong>{outcomeTitle}</strong>
              {lastAdaptiveUpdate && lastAdaptiveUpdate.botId === persona.id && (
                <p className="sp-adaptive-delta" data-testid="sparring-adaptive-delta">
                  Adaptive rating: {lastAdaptiveUpdate.previousElo} → {lastAdaptiveUpdate.nextElo}
                  {' '}({lastAdaptiveUpdate.delta >= 0 ? `+${lastAdaptiveUpdate.delta}` : lastAdaptiveUpdate.delta})
                </p>
              )}
              <p>Inspect the turning points with our move classifier or rematch right away.</p>
              <div className="sp-flow-row" style={{ paddingTop: 0, borderTop: 0 }}>
                {onReviewGame && (
                  <button type="button" className="sp-action-btn is-primary" data-testid="sparring-review-game" onClick={handleReviewGame}>
                    <BarChart2 size={14} aria-hidden="true" /> Review game
                  </button>
                )}
                {onAnalyzeGame && (
                  <button type="button" className="sp-action-btn" data-testid="sparring-analyze-game" onClick={handleAnalyzeGame}>
                    <Cpu size={14} aria-hidden="true" /> Analysis
                  </button>
                )}
              </div>
            </div>
          )}

          {!gameOver && history.length === 0 && !thinking && !failedBotFen && (
            <p className="sp-start-hint">
              Play your opening move on the board. Live engine scores and move hints stay hidden during play.
            </p>
          )}

          <div className="sp-actions-grid">
            <button type="button" className="sp-action-btn" data-testid="sparring-takeback" onClick={takeback} disabled={!canTakeback}>
              <Undo2 size={14} aria-hidden="true" /> Takeback
            </button>
            <button type="button" className="sp-action-btn" data-testid="sparring-resign" onClick={resign} disabled={!canResign}>
              <Flag size={14} aria-hidden="true" /> Resign
            </button>
            <button type="button" className="sp-action-btn" data-testid="sparring-new-game" onClick={() => startMatch(persona, sideChoice)} disabled={thinking}>
              <RotateCcw size={14} aria-hidden="true" /> New game
            </button>
          </div>

          {!gameOver && history.length >= 2 && (onReviewGame || onAnalyzeGame) && (
            <div className="sp-flow-row">
              {onReviewGame && (
                <button type="button" className="sp-action-btn" data-testid="sparring-review-game" onClick={handleReviewGame}>
                  <BarChart2 size={14} aria-hidden="true" /> Review game
                </button>
              )}
              {onAnalyzeGame && (
                <button type="button" className="sp-action-btn" data-testid="sparring-analyze-game" onClick={handleAnalyzeGame}>
                  <Cpu size={14} aria-hidden="true" /> Open in Analysis
                </button>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
