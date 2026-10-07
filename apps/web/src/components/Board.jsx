import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  BOARD_APPEARANCE_EVENT, BOARD_APPEARANCE_KEY, BOARD_APPEARANCE_PRESETS,
  normalizeBoardAppearance, readBoardAppearance
} from '../state/appearance.js';
import { playMoveFeedback } from '../utils/audio.js';
import { PIECE_NAMES } from '../utils/chess.js';
import { Settings } from 'lucide-react';

export function Board({ fen, onMove, selected, legalTargets = [], interactive = false, timelineMove, bestMove }) {
  const [internalFen, setInternalFen] = useState(fen);
  const chess = useMemo(() => new Chess(internalFen), [internalFen]);
  const board = chess.board();
  const [from, setFrom] = useState(null);
  const [promotionPrompt, setPromotionPrompt] = useState(null);
  const [drag, setDrag] = useState(null);
  const [moveAnimation, setMoveAnimation] = useState(null);
  const [lastMoveSquares, setLastMoveSquares] = useState([]);
  const [boardAppearance, setBoardAppearance] = useState(readBoardAppearance);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const appearanceControlRef = useRef(null);
  const localMoveFen = useRef(null);
  const previousTimelineMove = useRef(null);
  useEffect(() => {
    if (localMoveFen.current === fen) localMoveFen.current = null;
    else setLastMoveSquares([]);
    setInternalFen(fen);
    setPromotionPrompt(null);
  }, [fen]);
  useEffect(() => {
    const syncAppearance = (event) => setBoardAppearance(normalizeBoardAppearance(event?.detail || readBoardAppearance()));
    const syncStorage = (event) => { if (event.key === BOARD_APPEARANCE_KEY) syncAppearance(); };
    window.addEventListener(BOARD_APPEARANCE_EVENT, syncAppearance);
    window.addEventListener('storage', syncStorage);
    return () => {
      window.removeEventListener(BOARD_APPEARANCE_EVENT, syncAppearance);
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
  const updateBoardAppearance = (next) => {
    const normalized = normalizeBoardAppearance(next);
    setBoardAppearance(normalized);
    try { localStorage.setItem(BOARD_APPEARANCE_KEY, JSON.stringify(normalized)); } catch (_error) { /* Appearance remains active for this session. */ }
    window.dispatchEvent(new CustomEvent(BOARD_APPEARANCE_EVENT, { detail: normalized }));
  };
  const chooseBoardPreset = (preset) => updateBoardAppearance({ preset, ...BOARD_APPEARANCE_PRESETS[preset] });
  const boardAppearanceStyle = useMemo(() => ({
    '--board-light-square': boardAppearance.lightSquare,
    '--board-dark-square': boardAppearance.darkSquare,
    '--board-piece-shadow-blur': `${boardAppearance.pieceShadow * 1.5}px`,
    '--board-piece-shadow-opacity': String(Math.min(0.28, boardAppearance.pieceShadow * 0.07))
  }), [boardAppearance]);
  useEffect(() => {
    if (!timelineMove || timelineMove.id === previousTimelineMove.current) return;
    previousTimelineMove.current = timelineMove.id;
    setLastMoveSquares([timelineMove.from, timelineMove.to]);
    const fromFile = timelineMove.from.charCodeAt(0) - 97;
    const toFile = timelineMove.to.charCodeAt(0) - 97;
    const fromRank = Number(timelineMove.from[1]);
    const toRank = Number(timelineMove.to[1]);
    setMoveAnimation({ id: timelineMove.id, to: timelineMove.to, x: fromFile - toFile, y: toRank - fromRank });
    window.setTimeout(() => setMoveAnimation((current) => current?.id === timelineMove.id ? null : current), 220);
  }, [timelineMove]);
  const suppressClick = useRef(false);
  const canInteract = interactive || Boolean(onMove);
  const selectedMoves = useMemo(() => from && canInteract
    ? chess.moves({ square: from, verbose: true }).map((move) => ({ square: move.to, capture: Boolean(move.captured) }))
    : [], [chess, from, canInteract]);
  const targetForPoint = (clientX, clientY, boardElement) => {
    const rect = boardElement.getBoundingClientRect();
    const file = Math.floor(((clientX - rect.left) / rect.width) * 8);
    const row = Math.floor(((clientY - rect.top) / rect.height) * 8);
    return file >= 0 && file < 8 && row >= 0 && row < 8
      ? `${String.fromCharCode(97 + file)}${8 - row}` : null;
  };
  const makeMove = (fromSquare, toSquare, promotion) => {
    try {
      if (!promotion) {
        const promotions = chess.moves({ square: fromSquare, verbose: true }).filter((move) => move.to === toSquare && move.promotion);
        if (promotions.length) {
          setPromotionPrompt({ from: fromSquare, to: toSquare, color: promotions[0].color });
          setFrom(null);
          setDrag(null);
          return;
        }
      }
      const move = chess.move({ from: fromSquare, to: toSquare, ...(promotion ? { promotion } : {}) });
      setPromotionPrompt(null);
      setFrom(null);
      setDrag(null);
      if (move) {
        playMoveFeedback(move, chess.isCheck());
        const fromFile = fromSquare.charCodeAt(0) - 97;
        const toFile = toSquare.charCodeAt(0) - 97;
        const fromRank = Number(fromSquare[1]);
        const toRank = Number(toSquare[1]);
        const animationId = `${fromSquare}-${toSquare}-${Date.now()}`;
        setMoveAnimation({
          id: animationId,
          to: toSquare,
          x: fromFile - toFile,
          y: toRank - fromRank
        });
        window.setTimeout(() => setMoveAnimation((current) => current?.id === animationId ? null : current), 220);
        const nextFen = chess.fen();
        localMoveFen.current = nextFen;
        setLastMoveSquares([fromSquare, toSquare]);
        setInternalFen(nextFen);
        if (onMove) onMove(move, nextFen);
      }
    } catch (_error) {
      setDrag(null);
      setFrom(null);
    }
  };
  const choose = (square) => {
    if (!canInteract || promotionPrompt) return;
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    const piece = chess.get(square);
    if (!from) {
      if (piece && piece.color === chess.turn()) setFrom(square);
    } else if (square === from) {
      setFrom(null);
    } else if (piece && piece.color === chess.turn()) {
      setFrom(square);
    } else if (selectedMoves.some((move) => move.square === square)) {
      makeMove(from, square);
    } else {
      setFrom(null);
    }
  };
  const startDrag = (event, square, piece) => {
    if (!canInteract || piece?.color !== chess.turn()) return;
    event.preventDefault();
    try { event.currentTarget.setPointerCapture?.(event.pointerId); } catch (_error) { /* Synthetic pointer events may not have an active capture. */ }
    const boardElement = event.currentTarget.closest('.board-grid');
    const wasSelected = from === square;
    setFrom(square);
    setDrag({
      from: square,
      wasSelected,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      target: square,
      moved: false,
      boardElement
    });
  };
  const moveDrag = (event) => {
    if (!drag) return;
    const target = targetForPoint(event.clientX, event.clientY, drag.boardElement);
    const moved = drag.moved
      || Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >= 6;
    setDrag((value) => value ? { ...value, x: event.clientX, y: event.clientY, target, moved } : value);
  };
  const finishDrag = (event) => {
    if (!drag) return;
    if (!drag.moved) {
      setDrag(null);
      if (drag.wasSelected) setFrom(null);
      suppressClick.current = true;
      window.setTimeout(() => { suppressClick.current = false; }, 0);
      return;
    }
    const target = targetForPoint(event.clientX, event.clientY, drag.boardElement);
    const legal = selectedMoves.some((move) => move.square === target);
    suppressClick.current = true;
    if (legal) makeMove(drag.from, target);
    else {
      setDrag(null);
    }
  };
  const active = selected || from;
  const draggedPiece = drag ? chess.get(drag.from) : null;
  const bestArrow = typeof bestMove === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(bestMove) ? (() => {
    const x1 = bestMove.charCodeAt(0) - 97 + 0.5;
    const y1 = 8 - Number(bestMove[1]) + 0.5;
    const x2 = bestMove.charCodeAt(2) - 97 + 0.5;
    const y2 = 8 - Number(bestMove[3]) + 0.5;
    const length = Math.hypot(x2 - x1, y2 - y1) || 1;
    const ux = (x2 - x1) / length;
    const uy = (y2 - y1) / length;
    const baseX = x2 - ux * 0.31;
    const baseY = y2 - uy * 0.31;
    const wing = 0.16;
    return { x1, y1, x2, y2, head: `${x2},${y2} ${baseX - uy * wing},${baseY + ux * wing} ${baseX + uy * wing},${baseY - ux * wing}` };
  })() : null;
  return <div className="board-wrap" style={boardAppearanceStyle}>
    <div className="board-appearance-control" ref={appearanceControlRef}>
      <button className="board-appearance-trigger" type="button" aria-label="Board and piece appearance" aria-expanded={appearanceOpen} aria-haspopup="dialog" title="Board and piece appearance" onClick={() => setAppearanceOpen((open) => !open)}><Settings size={16} /></button>
      {appearanceOpen && <section className="board-appearance-popover" role="dialog" aria-label="Board and piece appearance">
        <div className="board-appearance-heading"><strong>Board appearance</strong><span>Choose a look or customize it</span></div>
        <div className="board-appearance-presets" role="group" aria-label="Board presets">
          {Object.entries(BOARD_APPEARANCE_PRESETS).map(([preset, appearance]) => <button key={preset} type="button" className={`board-appearance-preset ${boardAppearance.preset === preset ? 'active' : ''}`} aria-pressed={boardAppearance.preset === preset} onClick={() => chooseBoardPreset(preset)}>
            <span className="board-preset-swatch" style={{ '--swatch-light': appearance.lightSquare, '--swatch-dark': appearance.darkSquare }} aria-hidden="true" />{appearance.label}
          </button>)}
          <button type="button" className={`board-appearance-preset ${boardAppearance.preset === 'custom' ? 'active' : ''}`} aria-pressed={boardAppearance.preset === 'custom'} onClick={() => updateBoardAppearance({ ...boardAppearance, preset: 'custom' })}>Custom</button>
        </div>
        {boardAppearance.preset === 'custom' && <div className="board-appearance-custom">
          <label><span>Light squares</span><input type="color" value={boardAppearance.lightSquare} onChange={(event) => updateBoardAppearance({ ...boardAppearance, preset: 'custom', lightSquare: event.target.value })} /></label>
          <label><span>Dark squares</span><input type="color" value={boardAppearance.darkSquare} onChange={(event) => updateBoardAppearance({ ...boardAppearance, preset: 'custom', darkSquare: event.target.value })} /></label>
          <label className="piece-shadow-control"><span>Piece shadow <output>{Number(boardAppearance.pieceShadow).toFixed(1)}</output></span><input type="range" min="0" max="4" step="0.1" value={boardAppearance.pieceShadow} onChange={(event) => updateBoardAppearance({ ...boardAppearance, preset: 'custom', pieceShadow: Number(event.target.value) })} /></label>
        </div>}
      </section>}
    </div>
    <div className="board-grid real-board cg-wrap" onPointerMove={moveDrag} onPointerUp={finishDrag} onPointerCancel={() => { setDrag(null); setFrom(null); }}>
      {board.flatMap((row, rowIndex) => row.map((piece, colIndex) => {
        const square = `${String.fromCharCode(97 + colIndex)}${8 - rowIndex}`;
        const moveTarget = selectedMoves.find((move) => move.square === square);
        const isTarget = Boolean(moveTarget) || legalTargets.includes(square);
        const isAnimating = moveAnimation?.to === square && Boolean(piece);
        return <button key={square} data-square={square} className={`square ${(rowIndex + colIndex) % 2 ? 'dark-square' : 'light-square'} ${active === square ? 'selected-square' : ''} ${lastMoveSquares.includes(square) ? 'last-move-square' : ''} ${isTarget ? 'legal-square' : ''} ${moveTarget?.capture ? 'capture-square' : ''} ${drag?.from === square ? 'drag-origin' : ''}`} onClick={() => choose(square)} onPointerDown={(event) => startDrag(event, square, piece)} onPointerMove={moveDrag} onPointerUp={finishDrag} aria-label={`${square}${piece ? ` ${piece.color === 'w' ? 'white' : 'black'} ${PIECE_NAMES[piece.type]}` : ''}`} disabled={!canInteract}>
          {piece && <piece className={`${PIECE_NAMES[piece.type]} ${piece.color === 'w' ? 'white' : 'black'} ${isAnimating ? 'animated-piece' : ''}`} style={isAnimating ? { '--move-x': moveAnimation.x, '--move-y': moveAnimation.y } : undefined} aria-label={`${piece.color === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[piece.type]}`} />}
        </button>;
      }))}
      {bestArrow && <svg className="best-move-arrow" viewBox="0 0 8 8" preserveAspectRatio="none" aria-hidden="true"><line x1={bestArrow.x1} y1={bestArrow.y1} x2={bestArrow.x2} y2={bestArrow.y2} /><polygon points={bestArrow.head} /><circle cx={bestArrow.x1} cy={bestArrow.y1} r=".11" /></svg>}
      {drag && draggedPiece && <div className="drag-ghost" style={{ left: `${drag.x - drag.boardElement.getBoundingClientRect().left}px`, top: `${drag.y - drag.boardElement.getBoundingClientRect().top}px` }}><piece className={`${PIECE_NAMES[draggedPiece.type]} ${draggedPiece.color === 'w' ? 'white' : 'black'}`} /></div>}
    </div>
    {promotionPrompt && <div className="promotion-picker" role="group" aria-label="Choose promotion piece">{[['q', 'Queen'], ['r', 'Rook'], ['b', 'Bishop'], ['n', 'Knight']].map(([pieceType, label]) => <button key={pieceType} onClick={() => makeMove(promotionPrompt.from, promotionPrompt.to, pieceType)} aria-label={`Promote to ${label}`}><piece className={`${PIECE_NAMES[pieceType]} ${promotionPrompt.color === 'w' ? 'white' : 'black'}`} />{label}</button>)}</div>}
    <div className="board-caption">{canInteract ? 'Click a piece to show legal moves, then click or drag to a destination.' : 'Select a move to inspect this position.'}</div>
  </div>;
}
