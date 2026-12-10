import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import 'cm-chessboard/assets/chessboard.css';
import 'cm-chessboard/assets/extensions/markers/markers.css';
import 'cm-chessboard/assets/extensions/arrows/arrows.css';
import 'cm-chessboard/assets/extensions/promotion-dialog/promotion-dialog.css';
import {
  BOARD_APPEARANCE_EVENT, BOARD_APPEARANCE_KEY, BOARD_APPEARANCE_PRESETS,
  INTERACTION_PREFERENCES_EVENT, INTERACTION_PREFERENCES_KEY,
  listAllBoardPieceSets,
  normalizeBoardAppearance, readBoardAppearance, readInteractionPreferences,
  saveBoardAppearance, saveInteractionPreferences
} from '../state/appearance.js';
import { CUSTOM_PIECE_SETS_EVENT, CUSTOM_PIECE_SETS_KEY } from '../state/custom-piece-sets.js';
import { playMoveFeedback } from '../utils/audio.js';
import {
  COLOR,
  createCmBoardController,
  INPUT_EVENT_TYPE,
  PROMOTION_DIALOG_RESULT_TYPE
} from './cm-board-controller.js';
import { isSpecialChessMove, shouldAnimatePositionChange } from './board-sync.js';
import { Settings, Volume2, VolumeX } from 'lucide-react';

const prefersReducedMotion = () => {
  try { return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; }
  catch (_error) { return false; }
};

const BOARD_FRAME_PERCENT = 0;
const BOARD_SQUARE_PERCENT = 12.5;
const NO_LEGAL_TARGETS = [];

function kingSquare(chess, color) {
  for (const row of chess.board()) {
    for (const piece of row) {
      if (piece?.type === 'k' && piece.color === color) return piece.square;
    }
  }
  return null;
}

function badgePosition(square, flipped) {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]);
  const displayFile = flipped ? 7 - file : file;
  const displayRank = flipped ? rank - 1 : 8 - rank;
  return {
    left: `${BOARD_FRAME_PERCENT + (displayFile + 1) * BOARD_SQUARE_PERCENT}%`,
    top: `${BOARD_FRAME_PERCENT + displayRank * BOARD_SQUARE_PERCENT}%`,
    transform: displayFile === 7 ? 'translate(-100%, -12%)' : 'translate(-70%, -12%)'
  };
}

function squareCenterPosition(square, flipped) {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]);
  const displayFile = flipped ? 7 - file : file;
  const displayRank = flipped ? rank - 1 : 8 - rank;
  return {
    left: `${BOARD_FRAME_PERCENT + (displayFile + 0.5) * BOARD_SQUARE_PERCENT}%`,
    top: `${BOARD_FRAME_PERCENT + (displayRank + 0.5) * BOARD_SQUARE_PERCENT}%`
  };
}

function squareBoxPosition(square, flipped) {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]);
  const displayFile = flipped ? 7 - file : file;
  const displayRank = flipped ? rank - 1 : 8 - rank;
  return {
    left: `${BOARD_FRAME_PERCENT + displayFile * BOARD_SQUARE_PERCENT}%`,
    top: `${BOARD_FRAME_PERCENT + displayRank * BOARD_SQUARE_PERCENT}%`,
    width: `${BOARD_SQUARE_PERCENT}%`,
    height: `${BOARD_SQUARE_PERCENT}%`,
    isTopRank: displayRank === 0,
    isLeftEdge: displayFile === 0,
    isRightEdge: displayFile === 7
  };
}

const BRILLIANT_SPARK_ANGLES = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];
const BRILLIANT_STARS = [
  { x: '-44px', y: '-42px', delay: '60ms', scale: 1.05 },
  { x: '48px', y: '-34px', delay: '130ms', scale: 0.9 },
  { x: '-46px', y: '34px', delay: '180ms', scale: 0.85 },
  { x: '42px', y: '44px', delay: '100ms', scale: 1.0 }
];

/**
 * Shared chess board built on top of our flash-free cm-chessboard controller.
 */
export function Board({
  fen, onMove, selected, legalTargets = NO_LEGAL_TARGETS, interactive = false, timelineMove,
  bestMove, secondaryArrow = null, humanArrow = null, threatArrow = null, reviewFeedback, brilliantBurstKey = 0, orientation = 'w', resetKey,
  showAppearance = true, showCoordinates = true, showFooter = true, keyboardTabIndex = 0,
  arrowNavigation = false
}) {
  const checkGlowId = `occ-check-glow-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [displayedFen, setDisplayedFen] = useState(fen);
  const [from, setFrom] = useState(null);
  const [lastMove, setLastMove] = useState(() => (timelineMove ? [timelineMove.from, timelineMove.to] : []));
  const [boardAppearance, setBoardAppearance] = useState(readBoardAppearance);
  const [pieceSets, setPieceSets] = useState(listAllBoardPieceSets);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(prefersReducedMotion);

  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return undefined;
    const sync = () => setReduceMotion(query.matches);
    query.addEventListener?.('change', sync);
    return () => query.removeEventListener?.('change', sync);
  }, []);

  const wrapRef = useRef(null);
  const stageRef = useRef(null);
  const boardHostRef = useRef(null);
  const controllerRef = useRef(null);
  const chessRef = useRef(null);
  const currentFenRef = useRef(fen);
  const displayedFenRef = useRef(fen);
  const localFenRef = useRef(null);
  const resetRef = useRef(resetKey);
  const previousTimelineRef = useRef(timelineMove?.id ?? null);
  const appearanceControlRef = useRef(null);

  const canInteract = interactive || Boolean(onMove);
  const canInteractRef = useRef(canInteract);
  const onMoveRef = useRef(onMove);
  const orientationRef = useRef(orientation);
  const reduceMotionRef = useRef(reduceMotion);
  const pieceSetRef = useRef(boardAppearance.pieceSet);
  const syncOverlaysRef = useRef(() => {});

  const flipped = orientation === 'b';
  const onReviewedPosition = !reviewFeedback || displayedFen === fen;
  const visibleReviewFeedback = onReviewedPosition ? reviewFeedback : null;
  const visibleBestMove = reviewFeedback ? (onReviewedPosition ? bestMove : null) : bestMove;
  const visibleThreatArrow = reviewFeedback ? (onReviewedPosition ? threatArrow : null) : threatArrow;

  canInteractRef.current = canInteract;
  onMoveRef.current = onMove;
  orientationRef.current = orientation;
  reduceMotionRef.current = reduceMotion;
  pieceSetRef.current = boardAppearance.pieceSet;
  displayedFenRef.current = displayedFen;

  const stateRef = useRef({});
  stateRef.current = {
    from,
    selected,
    lastMove,
    legalTargets,
    reviewFeedback: visibleReviewFeedback,
    bestMove: visibleBestMove,
    secondaryArrow,
    humanArrow,
    threatArrow: visibleThreatArrow
  };

  const syncOverlays = useCallback(() => {
    const controller = controllerRef.current;
    const chess = chessRef.current;
    if (!controller || !chess) return;
    const {
      from: selectedFrom,
      selected: externalSelected,
      lastMove: displayedLastMove,
      legalTargets: requestedTargets,
      reviewFeedback: feedback,
      bestMove: best,
      secondaryArrow: secondary,
      humanArrow: human,
      threatArrow: threat
    } = stateRef.current;

    const destinations = new Set();
    if (selectedFrom) {
      for (const move of chess.moves({ square: selectedFrom, verbose: true })) {
        if (move.promotion && move.promotion !== 'q') continue;
        destinations.add(move.to);
      }
    }
    for (const square of requestedTargets || []) destinations.add(square);

    controller.syncOverlays({
      chess,
      selectedSquare: externalSelected || selectedFrom,
      legalDestinations: destinations,
      lastMoveSquares: displayedLastMove,
      checkedKingSquare: chess.isCheck() ? kingSquare(chess, chess.turn()) : null,
      reviewFeedback: feedback,
      bestMove: best,
      secondaryArrow: secondary,
      humanArrow: human,
      threatArrow: threat
    });
  }, []);
  syncOverlaysRef.current = syncOverlays;

  const commitMove = useCallback((fromSquare, toSquare, promotion) => {
    try {
      const chess = new Chess(currentFenRef.current);
      const move = chess.move({
        from: fromSquare,
        to: toSquare,
        ...(promotion ? { promotion } : {})
      });
      if (!move) return false;
      const nextFen = chess.fen();
      currentFenRef.current = nextFen;
      displayedFenRef.current = nextFen;
      chessRef.current = chess;
      localFenRef.current = nextFen;
      setDisplayedFen(nextFen);
      setFrom(null);
      setLastMove([fromSquare, toSquare]);
      playMoveFeedback(move, chess.isCheck());
      onMoveRef.current?.(move, nextFen);
      controllerRef.current?.syncAfterPlayerMove(nextFen, {
        specialMove: isSpecialChessMove(move),
        onSettled: () => syncOverlaysRef.current()
      });
      return true;
    } catch (_error) {
      setFrom(null);
      return false;
    }
  }, []);

  const handleInput = useCallback((event) => {
    const controller = controllerRef.current;
    if (!controller) return false;
    if (event.type === INPUT_EVENT_TYPE.moveInputStarted) {
      if (!canInteractRef.current) return false;
      const chess = new Chess(currentFenRef.current);
      const piece = chess.get(event.squareFrom);
      if (!piece || piece.color !== chess.turn()) return false;
      setFrom(event.squareFrom);
      return true;
    }
    if (event.type === INPUT_EVENT_TYPE.validateMoveInput) {
      if (!canInteractRef.current) return false;
      const chess = new Chess(currentFenRef.current);
      const piece = chess.get(event.squareFrom);
      if (!piece || piece.color !== chess.turn()) {
        setFrom(null);
        return false;
      }
      const candidates = chess.moves({ square: event.squareFrom, verbose: true })
        .filter((move) => move.to === event.squareTo);
      if (!candidates.length) {
        setFrom(null);
        return false;
      }
      if (candidates.some((move) => move.promotion)) {
        setFrom(null);
        controller.showPromotionDialog(event.squareFrom, piece.color, (result) => {
          if (result.type === PROMOTION_DIALOG_RESULT_TYPE.pieceSelected) {
            commitMove(event.squareFrom, event.squareTo, result.piece[1]);
          }
        });
        return false;
      }
      return commitMove(event.squareFrom, event.squareTo);
    }
    if (event.type === INPUT_EVENT_TYPE.moveInputCanceled || event.type === INPUT_EVENT_TYPE.moveInputFinished) {
      setFrom(null);
    }
    return undefined;
  }, [commitMove]);

  // Mount cm-chessboard once per structural configuration; pieceSet and reduceMotion
  // update in-place without ever tearing down or flashing the board.
  useEffect(() => {
    const host = boardHostRef.current;
    if (!host) return undefined;
    try {
      chessRef.current = new Chess(currentFenRef.current);
    } catch (_error) {
      chessRef.current = new Chess();
    }
    const controller = createCmBoardController({
      host,
      initialFen: currentFenRef.current,
      orientation: orientationRef.current === 'b' ? COLOR.black : COLOR.white,
      pieceSet: pieceSetRef.current,
      reduceMotion: reduceMotionRef.current,
      showCoordinates,
      arrowNavigation,
      keyboardTabIndex,
      checkGlowId,
      interactive: canInteractRef.current,
      lightweight: !canInteractRef.current && !showFooter,
      onInput: handleInput
    });
    controllerRef.current = controller;
    syncOverlaysRef.current();
    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, [handleInput, arrowNavigation, keyboardTabIndex, checkGlowId, showCoordinates, showFooter]);

  // Single interaction effect (deferred disable while a move animation finishes).
  useEffect(() => {
    controllerRef.current?.setInteractive(canInteract);
  }, [canInteract]);

  // In-place piece set & reduced motion updates (zero board destroy / zero flash).
  useEffect(() => {
    controllerRef.current?.setPieceSet(boardAppearance.pieceSet);
  }, [boardAppearance.pieceSet]);

  useEffect(() => {
    controllerRef.current?.setReduceMotion(reduceMotion);
  }, [reduceMotion]);

  // Position sync when external FEN or timeline changes.
  useEffect(() => {
    const controller = controllerRef.current;
    let nextChess;
    try {
      nextChess = new Chess(fen);
    } catch (_error) {
      return;
    }
    const prevDisplayed = displayedFenRef.current;
    chessRef.current = nextChess;
    currentFenRef.current = fen;
    const localUpdate = localFenRef.current === fen;
    if (localUpdate) localFenRef.current = null;
    const timelineChanged = Boolean(timelineMove && timelineMove.id !== previousTimelineRef.current);
    if (timelineChanged) {
      previousTimelineRef.current = timelineMove.id;
      setLastMove([timelineMove.from, timelineMove.to]);
    } else if (!localUpdate) {
      setLastMove([]);
    }
    if (!controller) return;
    if (!localUpdate) {
      controller.cancelMoveInput();
      setFrom(null);
      const shouldAnimate = shouldAnimatePositionChange({
        prevFen: prevDisplayed,
        nextFen: fen,
        timelineChanged,
        reduceMotion: reduceMotionRef.current
      });
      controller.setPosition(fen, shouldAnimate, () => syncOverlaysRef.current());
    }
    controller.clearUserAnnotations();
    displayedFenRef.current = fen;
    setDisplayedFen(fen);
    syncOverlaysRef.current();
  }, [fen, timelineMove?.id]);

  // Explicit reset handler.
  useEffect(() => {
    if (resetKey === resetRef.current) return;
    resetRef.current = resetKey;
    const controller = controllerRef.current;
    if (!controller) return;
    localFenRef.current = null;
    currentFenRef.current = fen;
    displayedFenRef.current = fen;
    setDisplayedFen(fen);
    setFrom(null);
    setLastMove([]);
    controller.cancelMoveInput();
    controller.setPosition(fen, false, () => syncOverlaysRef.current());
    controller.clearUserAnnotations();
    syncOverlaysRef.current();
  }, [resetKey, fen]);

  // Synchronous orientation flip (zero empty-board flash).
  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    const color = orientation === 'b' ? COLOR.black : COLOR.white;
    setFrom(null);
    controller.setOrientation(color, () => syncOverlaysRef.current());
  }, [orientation]);

  useEffect(() => {
    syncOverlaysRef.current();
  }, [from, selected, legalTargets, reviewFeedback, visibleBestMove, secondaryArrow, humanArrow, visibleThreatArrow, lastMove, displayedFen, syncOverlays]);

  useEffect(() => {
    const syncAppearance = (event) => setBoardAppearance(normalizeBoardAppearance(event?.detail || readBoardAppearance()));
    const syncCustomSets = () => {
      setPieceSets(listAllBoardPieceSets());
      setBoardAppearance(readBoardAppearance());
    };
    const syncStorage = (event) => {
      if (event.key === BOARD_APPEARANCE_KEY) syncAppearance();
      if (event.key === CUSTOM_PIECE_SETS_KEY) syncCustomSets();
    };
    window.addEventListener(BOARD_APPEARANCE_EVENT, syncAppearance);
    window.addEventListener(CUSTOM_PIECE_SETS_EVENT, syncCustomSets);
    window.addEventListener('storage', syncStorage);
    return () => {
      window.removeEventListener(BOARD_APPEARANCE_EVENT, syncAppearance);
      window.removeEventListener(CUSTOM_PIECE_SETS_EVENT, syncCustomSets);
      window.removeEventListener('storage', syncStorage);
    };
  }, []);

  useEffect(() => {
    if (!appearanceOpen) return undefined;
    const closeOnOutsideClick = (event) => {
      if (!appearanceControlRef.current?.contains(event.target)) setAppearanceOpen(false);
    };
    const closeOnEscape = (event) => { if (event.key === 'Escape') setAppearanceOpen(false); };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [appearanceOpen]);

  const updateBoardAppearance = (next) => setBoardAppearance(saveBoardAppearance(next));
  const chooseBoardPreset = (preset) => updateBoardAppearance({ ...boardAppearance, preset, ...BOARD_APPEARANCE_PRESETS[preset] });
  const boardAppearanceStyle = useMemo(() => ({
    '--board-light-square': boardAppearance.lightSquare,
    '--board-dark-square': boardAppearance.darkSquare,
    '--board-piece-shadow-blur': `${boardAppearance.pieceShadow * 1.5}px`,
    '--board-piece-shadow-opacity': String(Math.min(0.28, boardAppearance.pieceShadow * 0.07))
  }), [boardAppearance]);

  const isBrilliant = visibleReviewFeedback?.type === 'brilliant' && Boolean(visibleReviewFeedback?.to);
  const badge = visibleReviewFeedback?.icon ? (() => {
    const BadgeIcon = visibleReviewFeedback.icon;
    const display = badgePosition(visibleReviewFeedback.to, flipped);
    return (
      <span
        key={isBrilliant ? `badge-${visibleReviewFeedback.to}-${brilliantBurstKey}` : undefined}
        className={`classification-badge ${visibleReviewFeedback.type}${isBrilliant ? ' is-celebrating' : ''}`}
        style={display}
        data-testid="classification-badge"
        role="img"
        aria-label={visibleReviewFeedback.label}
      >
        <BadgeIcon strokeWidth={2.9} />
      </span>
    );
  })() : null;

  const brilliantSquareBox = isBrilliant ? squareBoxPosition(visibleReviewFeedback.to, flipped) : null;
  const brilliantBurst = isBrilliant && brilliantSquareBox ? (
    <>
      <span
        key={`frame-${visibleReviewFeedback.to}-${brilliantBurstKey}`}
        className="brilliant-board-pulse"
        aria-hidden="true"
      />
      <span
        key={`aura-${visibleReviewFeedback.to}-${brilliantBurstKey}`}
        className="brilliant-square-aura"
        style={{
          left: brilliantSquareBox.left,
          top: brilliantSquareBox.top,
          width: brilliantSquareBox.width,
          height: brilliantSquareBox.height
        }}
        aria-hidden="true"
      />
      <div
        key={`burst-${visibleReviewFeedback.to}-${brilliantBurstKey}`}
        className="brilliant-burst-layer"
        style={squareCenterPosition(visibleReviewFeedback.to, flipped)}
        data-testid="brilliant-animation"
        aria-hidden="true"
      >
        <span className="brilliant-flare" />
        <span className="brilliant-diamond" />
        <span className="brilliant-ring ring-1" />
        <span className="brilliant-ring ring-2" />
        {BRILLIANT_SPARK_ANGLES.map((angle, index) => (
          <span
            key={angle}
            className={`brilliant-spark${index % 3 === 1 ? ' is-secondary' : index % 3 === 2 ? ' is-micro' : ''}`}
            style={{ '--spark-angle': `${angle}deg` }}
          />
        ))}
        {BRILLIANT_STARS.map((star, index) => (
          <span
            key={index}
            className="brilliant-star"
            style={{
              '--star-x': star.x,
              '--star-y': star.y,
              '--star-delay': star.delay,
              '--star-scale': star.scale
            }}
          />
        ))}
        <span
          className={`brilliant-callout${brilliantSquareBox.isTopRank ? ' is-below' : ''}${brilliantSquareBox.isLeftEdge ? ' is-left' : ''}${brilliantSquareBox.isRightEdge ? ' is-right' : ''}`}
        >
          <span className="brilliant-callout-mark">!!</span>
          <span className="brilliant-callout-text">Brilliant</span>
        </span>
      </div>
    </>
  ) : null;

  return (
    <div className="board-wrap" style={boardAppearanceStyle} ref={wrapRef}>
      <div className={`cm-board-stage${isBrilliant ? ' is-brilliant-stage' : ''}`} ref={stageRef} data-orientation={orientation}>
        <div
          className="cm-board"
          ref={boardHostRef}
          data-testid="chessboard"
          data-fen={displayedFen}
          data-animation-duration={reduceMotion ? '0' : '180'}
        />
        {brilliantBurst}
        {badge}
      </div>
      {showFooter && (
        <div className="board-footer-bar">
          <div className="board-caption">
            {canInteract
              ? 'Click a piece to show legal moves, then click or drag to a destination. Focus the board to use arrow keys and Enter.'
              : 'Select a move to inspect this position.'}
          </div>
          {showAppearance && (
            <div className="board-footer-actions">
              <BoardSoundControl className="board-appearance-trigger" />
              <div className="board-appearance-control" ref={appearanceControlRef}>
                <button
                  className="board-appearance-trigger"
                  type="button"
                  aria-label="Board and piece appearance"
                  aria-expanded={appearanceOpen}
                  aria-haspopup="dialog"
                  title="Board and piece appearance"
                  onClick={() => setAppearanceOpen((open) => !open)}
                >
                  <Settings size={16} />
                </button>
                {appearanceOpen && (
                  <section className="board-appearance-popover" role="dialog" aria-label="Board and piece appearance">
                    <div className="board-appearance-heading">
                      <strong>Board appearance</strong>
                      <span>Choose a look or customize it</span>
                    </div>
                    <div className="board-appearance-presets" role="group" aria-label="Board presets">
                      {Object.entries(BOARD_APPEARANCE_PRESETS).map(([preset, appearance]) => (
                        <button
                          key={preset}
                          type="button"
                          className={`board-appearance-preset ${boardAppearance.preset === preset ? 'active' : ''}`}
                          aria-pressed={boardAppearance.preset === preset}
                          onClick={() => chooseBoardPreset(preset)}
                        >
                          <span
                            className="board-preset-swatch"
                            style={{ '--swatch-light': appearance.lightSquare, '--swatch-dark': appearance.darkSquare }}
                            aria-hidden="true"
                          />
                          {appearance.label}
                        </button>
                      ))}
                      <button
                        type="button"
                        className={`board-appearance-preset ${boardAppearance.preset === 'custom' ? 'active' : ''}`}
                        aria-pressed={boardAppearance.preset === 'custom'}
                        onClick={() => updateBoardAppearance({ ...boardAppearance, preset: 'custom' })}
                      >
                        Custom
                      </button>
                    </div>
                    {boardAppearance.preset === 'custom' && (
                      <div className="board-appearance-custom">
                        <label>
                          <span>Light squares</span>
                          <input
                            type="color"
                            value={boardAppearance.lightSquare}
                            onChange={(event) => updateBoardAppearance({ ...boardAppearance, preset: 'custom', lightSquare: event.target.value })}
                          />
                        </label>
                        <label>
                          <span>Dark squares</span>
                          <input
                            type="color"
                            value={boardAppearance.darkSquare}
                            onChange={(event) => updateBoardAppearance({ ...boardAppearance, preset: 'custom', darkSquare: event.target.value })}
                          />
                        </label>
                        <label className="piece-shadow-control">
                          <span>Piece shadow <output>{Number(boardAppearance.pieceShadow).toFixed(1)}</output></span>
                          <input
                            type="range"
                            min="0"
                            max="4"
                            step="0.1"
                            value={boardAppearance.pieceShadow}
                            onChange={(event) => updateBoardAppearance({ ...boardAppearance, preset: 'custom', pieceShadow: Number(event.target.value) })}
                          />
                        </label>
                      </div>
                    )}
                    <div className="board-appearance-piece-sets" role="group" aria-label="Piece set">
                      <span className="board-appearance-piece-label">Pieces</span>
                      {pieceSets.map((set) => (
                        <button
                          key={set.key}
                          type="button"
                          className={`board-appearance-piece ${boardAppearance.pieceSet === set.key ? 'active' : ''}`}
                          aria-pressed={boardAppearance.pieceSet === set.key}
                          title={`${set.label} by ${set.author} (${set.license})`}
                          onClick={() => updateBoardAppearance({ ...boardAppearance, pieceSet: set.key })}
                        >
                          {set.label}
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function BoardSoundControl({ className = '' }) {
  const [sounds, setSounds] = useState(() => readInteractionPreferences().sounds === true);
  useEffect(() => {
    const sync = (event) => {
      const next = event?.detail ? event.detail.sounds === true : readInteractionPreferences().sounds === true;
      setSounds(next);
    };
    const syncStorage = (event) => { if (event.key === INTERACTION_PREFERENCES_KEY) sync(); };
    window.addEventListener(INTERACTION_PREFERENCES_EVENT, sync);
    window.addEventListener('storage', syncStorage);
    return () => {
      window.removeEventListener(INTERACTION_PREFERENCES_EVENT, sync);
      window.removeEventListener('storage', syncStorage);
    };
  }, []);
  const toggle = () => {
    const updated = saveInteractionPreferences({ sounds: !sounds });
    setSounds(updated.sounds === true);
  };
  return (
    <button
      type="button"
      className={`board-sound-toggle${sounds ? ' is-active' : ''}${className ? ` ${className}` : ''}`}
      data-testid="board-sound-toggle"
      aria-pressed={sounds}
      aria-label={sounds ? 'Mute board sounds' : 'Enable board sounds'}
      title={sounds ? 'Board sound: On (M)' : 'Board sound: Off (M)'}
      onClick={toggle}
    >
      {sounds ? <Volume2 size={16} aria-hidden="true" /> : <VolumeX size={16} aria-hidden="true" />}
    </button>
  );
}

export function BoardAppearanceControl() {
  const [boardAppearance, setBoardAppearance] = useState(readBoardAppearance);
  const [pieceSets, setPieceSets] = useState(listAllBoardPieceSets);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const appearanceControlRef = useRef(null);
  useEffect(() => {
    const syncAppearance = (event) => setBoardAppearance(normalizeBoardAppearance(event?.detail || readBoardAppearance()));
    const syncCustomSets = () => {
      setPieceSets(listAllBoardPieceSets());
      setBoardAppearance(readBoardAppearance());
    };
    const syncStorage = (event) => {
      if (event.key === BOARD_APPEARANCE_KEY) syncAppearance();
      if (event.key === CUSTOM_PIECE_SETS_KEY) syncCustomSets();
    };
    window.addEventListener(BOARD_APPEARANCE_EVENT, syncAppearance);
    window.addEventListener(CUSTOM_PIECE_SETS_EVENT, syncCustomSets);
    window.addEventListener('storage', syncStorage);
    return () => {
      window.removeEventListener(BOARD_APPEARANCE_EVENT, syncAppearance);
      window.removeEventListener(CUSTOM_PIECE_SETS_EVENT, syncCustomSets);
      window.removeEventListener('storage', syncStorage);
    };
  }, []);
  useEffect(() => {
    if (!appearanceOpen) return undefined;
    const closeOnOutsideClick = (event) => {
      if (!appearanceControlRef.current?.contains(event.target)) setAppearanceOpen(false);
    };
    const closeOnEscape = (event) => { if (event.key === 'Escape') setAppearanceOpen(false); };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [appearanceOpen]);
  const updateBoardAppearance = (next) => setBoardAppearance(saveBoardAppearance(next));
  const chooseBoardPreset = (preset) => updateBoardAppearance({ ...boardAppearance, preset, ...BOARD_APPEARANCE_PRESETS[preset] });
  return (
    <div className="board-appearance-control" ref={appearanceControlRef}>
      <button
        className="board-appearance-trigger"
        type="button"
        aria-label="Board appearance"
        aria-expanded={appearanceOpen}
        aria-haspopup="dialog"
        title="Board appearance"
        onClick={() => setAppearanceOpen((open) => !open)}
      >
        <Settings size={16} />
      </button>
      {appearanceOpen && (
        <section className="board-appearance-popover" role="dialog" aria-label="Board appearance">
          <div className="board-appearance-heading">
            <strong>Board appearance</strong>
            <span>Choose a look or customize it</span>
          </div>
          <div className="board-appearance-presets" role="group" aria-label="Board presets">
            {Object.entries(BOARD_APPEARANCE_PRESETS).map(([preset, appearance]) => (
              <button
                key={preset}
                type="button"
                className={`board-appearance-preset ${boardAppearance.preset === preset ? 'active' : ''}`}
                aria-pressed={boardAppearance.preset === preset}
                onClick={() => chooseBoardPreset(preset)}
              >
                <span
                  className="board-preset-swatch"
                  style={{ '--swatch-light': appearance.lightSquare, '--swatch-dark': appearance.darkSquare }}
                  aria-hidden="true"
                />
                {appearance.label}
              </button>
            ))}
            <button
              type="button"
              className={`board-appearance-preset ${boardAppearance.preset === 'custom' ? 'active' : ''}`}
              aria-pressed={boardAppearance.preset === 'custom'}
              onClick={() => updateBoardAppearance({ ...boardAppearance, preset: 'custom' })}
            >
              Custom
            </button>
          </div>
          {boardAppearance.preset === 'custom' && (
            <div className="board-appearance-custom">
              <label>
                <span>Light squares</span>
                <input
                  type="color"
                  value={boardAppearance.lightSquare}
                  onChange={(event) => updateBoardAppearance({ ...boardAppearance, preset: 'custom', lightSquare: event.target.value })}
                />
              </label>
              <label>
                <span>Dark squares</span>
                <input
                  type="color"
                  value={boardAppearance.darkSquare}
                  onChange={(event) => updateBoardAppearance({ ...boardAppearance, preset: 'custom', darkSquare: event.target.value })}
                />
              </label>
              <label className="piece-shadow-control">
                <span>Piece shadow <output>{Number(boardAppearance.pieceShadow).toFixed(1)}</output></span>
                <input
                  type="range"
                  min="0"
                  max="4"
                  step="0.1"
                  value={boardAppearance.pieceShadow}
                  onChange={(event) => updateBoardAppearance({ ...boardAppearance, preset: 'custom', pieceShadow: Number(event.target.value) })}
                />
              </label>
            </div>
          )}
          <div className="board-appearance-piece-sets" role="group" aria-label="Piece set">
            <span className="board-appearance-piece-label">Pieces</span>
            {pieceSets.map((set) => (
              <button
                key={set.key}
                type="button"
                className={`board-appearance-piece ${boardAppearance.pieceSet === set.key ? 'active' : ''}`}
                aria-pressed={boardAppearance.pieceSet === set.key}
                title={`${set.label} by ${set.author} (${set.license})`}
                onClick={() => updateBoardAppearance({ ...boardAppearance, pieceSet: set.key })}
              >
                {set.label}
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
