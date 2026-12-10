// Clean, flash-free controller wrapper around cm-chessboard.
// Eliminates all 6 causes of random blank-piece flashes:
// 1. Synchronous in-DOM SVG sprites (`assetsCache: true` + ensureBoardSpritesMounted)
//    so `<use href="#wp">` never triggers async external SVG re-decoding.
// 2. Guarded ResizeObserver (`responsive: false`) that ignores 0px widths, <2px
//    layout jitter, and active piece drags.
// 3. Synchronous orientation flip (no `position -> FEN.empty -> position` blank frame).
// 4. In-place piece-set & motion updates (zero `board.destroy()` remounts).
// 5. Deferred `disableMoveInput` until `moveInputProcess` settles, and special-move
//    sync only after `moveInputProcess` finishes (zero mid-animation race).
// 6. Post-settle DOM piece-count integrity guard that self-heals any interrupted frame.

import {
  BORDER_TYPE, Chessboard, COLOR, INPUT_EVENT_TYPE, PIECES_FILE_TYPE
} from 'cm-chessboard/src/Chessboard.js';
import { EXTENSION_POINT } from 'cm-chessboard/src/model/Extension.js';
import { Markers, MARKER_TYPE } from 'cm-chessboard/src/extensions/markers/Markers.js';
import { Arrows } from 'cm-chessboard/src/extensions/arrows/Arrows.js';
import { RightClickAnnotator } from 'cm-chessboard/src/extensions/right-click-annotator/RightClickAnnotator.js';
import { PromotionDialog, PROMOTION_DIALOG_RESULT_TYPE } from 'cm-chessboard/src/extensions/promotion-dialog/PromotionDialog.js';
import { Accessibility } from 'cm-chessboard/src/extensions/accessibility/Accessibility.js';
import { ensureBoardSpritesMounted } from './cm-board-sprites.js';
import { buildMarkerOverlayKey, countFenPieces, positionPart, shouldResizeBoard } from './board-sync.js';

export { buildMarkerOverlayKey, COLOR, INPUT_EVENT_TYPE, MARKER_TYPE, PROMOTION_DIALOG_RESULT_TYPE };

export const BOARD_MARKER_TYPES = Object.freeze({
  lastMove: Object.freeze({ class: 'marker-last-move', slice: 'markerSquare' }),
  selected: Object.freeze({ class: 'marker-selected-square', slice: 'markerFrame' }),
  check: Object.freeze({ class: 'marker-check', slice: 'markerSquare' }),
  review: Object.freeze({
    brilliant: Object.freeze({ class: 'marker-review-brilliant', slice: 'markerSquare' }),
    great: Object.freeze({ class: 'marker-review-great', slice: 'markerSquare' }),
    best: Object.freeze({ class: 'marker-review-best', slice: 'markerSquare' }),
    excellent: Object.freeze({ class: 'marker-review-excellent', slice: 'markerSquare' }),
    good: Object.freeze({ class: 'marker-review-good', slice: 'markerSquare' }),
    book: Object.freeze({ class: 'marker-review-book', slice: 'markerSquare' }),
    inaccuracy: Object.freeze({ class: 'marker-review-inaccuracy', slice: 'markerSquare' }),
    mistake: Object.freeze({ class: 'marker-review-mistake', slice: 'markerSquare' }),
    miss: Object.freeze({ class: 'marker-review-miss', slice: 'markerSquare' }),
    blunder: Object.freeze({ class: 'marker-review-blunder', slice: 'markerSquare' })
  })
});

export const BOARD_ARROW_TYPES = Object.freeze({
  best: Object.freeze({ class: 'arrow-best' }),
  secondary: Object.freeze({ class: 'arrow-played' }),
  human: Object.freeze({ class: 'arrow-human' }),
  threat: Object.freeze({ class: 'arrow-threat' })
});

const BOARD_SHORTCUT_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', ' ', 'Escape']);
const UCI_MOVE = /^[a-h][1-8][a-h][1-8][qrbn]?$/i;

function injectCheckGlowDefs(svg, checkGlowId) {
  if (!svg || !checkGlowId) return;
  const svgNs = svg.namespaceURI;
  const defs = document.createElementNS(svgNs, 'defs');
  const grad = document.createElementNS(svgNs, 'radialGradient');
  grad.setAttribute('id', checkGlowId);
  grad.setAttribute('cx', '50%');
  grad.setAttribute('cy', '50%');
  grad.setAttribute('r', '52%');
  for (const [offset, color, opacity] of [
    ['0%', '#ef4444', '0.92'],
    ['45%', '#dc2626', '0.68'],
    ['80%', '#b91c1c', '0.24'],
    ['100%', '#991b1b', '0']
  ]) {
    const stop = document.createElementNS(svgNs, 'stop');
    stop.setAttribute('offset', offset);
    stop.setAttribute('stop-color', color);
    stop.setAttribute('stop-opacity', opacity);
    grad.appendChild(stop);
  }
  defs.appendChild(grad);
  svg.insertBefore(defs, svg.firstChild);
  svg.style.setProperty('--occ-check-glow', `url(#${checkGlowId})`);
}

function buildBoardAriaLabel(orientation, arrowNavigation) {
  const bottom = orientation === COLOR.black ? 'Black' : 'White';
  return arrowNavigation
    ? `Chess board, ${bottom} at the bottom. Use Left and Right arrow keys to step through moves, and Up or Down to jump to the start or end.`
    : `Chess board, ${bottom} at the bottom. Use arrow keys to move the square cursor and Enter or Space to select and move.`;
}

export function createCmBoardController({
  host,
  initialFen,
  orientation = COLOR.white,
  pieceSet = 'cburnett',
  reduceMotion = false,
  showCoordinates = true,
  arrowNavigation = false,
  keyboardTabIndex = 0,
  checkGlowId = '',
  interactive = false,
  lightweight = false,
  onInput
}) {
  // Mount all SVG sprites synchronously BEFORE Chessboard constructs its view.
  ensureBoardSpritesMounted(pieceSet);

  let destroyed = false;
  let desiredInteractive = Boolean(interactive);
  let lastKnownWidth = Math.round(host.clientWidth || 0);
  let lastTargetFen = initialFen;
  let lastMarkerKey = null;
  let resizeRafId = null;
  let syncRafId = null;
  let pendingResize = false;

  const board = new Chessboard(host, {
    position: initialFen,
    orientation,
    responsive: false,
    assetsCache: true,
    assetsUrl: '/',
    style: {
      cssClass: 'default',
      showCoordinates,
      borderType: BORDER_TYPE.none,
      aspectRatio: 1,
      pieces: {
        type: PIECES_FILE_TYPE.svgSprite,
        file: `pieces/${pieceSet}.svg`,
        tileSize: 40
      },
      animationDuration: reduceMotion ? 0 : 180
    },
    extensions: [
      { class: Markers, props: { autoMarkers: null, sprite: 'extensions/markers/markers.svg' } },
      { class: Arrows, props: { sprite: 'extensions/arrows/arrows.svg' } },
      { class: RightClickAnnotator },
      { class: PromotionDialog, props: { language: 'en' } },
      {
        class: Accessibility,
        props: {
          language: 'en',
          brailleNotationInAlt: true,
          keyboardMoveInput: !arrowNavigation && !lightweight,
          movePieceForm: false,
          boardAsTable: !lightweight,
          piecesAsList: !lightweight,
          visuallyHidden: true
        }
      }
    ]
  });

  const svg = host.querySelector('svg.cm-chessboard');
  const stopPageShortcuts = (event) => {
    if (!arrowNavigation && BOARD_SHORTCUT_KEYS.has(event.key)) event.stopPropagation();
  };

  if (svg) {
    injectCheckGlowDefs(svg, checkGlowId);
    svg.setAttribute('role', 'application');
    svg.setAttribute('tabindex', String(keyboardTabIndex));
    svg.setAttribute('aria-label', buildBoardAriaLabel(orientation, arrowNavigation));
    if (!arrowNavigation) svg.addEventListener('keydown', stopPageShortcuts);
  }

  const isDraggingPiece = () => {
    const state = board.view?.visualMoveInput?.moveInputState;
    return typeof state === 'number' && state !== 0;
  };

  const applyGuardedResize = () => {
    if (destroyed || !board?.view) return;
    const nextWidth = Math.round(host.clientWidth || 0);
    if (!shouldResizeBoard({ prevWidth: lastKnownWidth, nextWidth, threshold: 2 })) return;
    if (isDraggingPiece()) {
      pendingResize = true;
      return;
    }
    pendingResize = false;
    lastKnownWidth = nextWidth;
    board.view.handleResize();
    verifyPieceIntegrity(lastTargetFen);
  };

  const scheduleResize = () => {
    if (destroyed || resizeRafId !== null) return;
    resizeRafId = window.requestAnimationFrame(() => {
      resizeRafId = null;
      applyGuardedResize();
    });
  };

  let resizeObserver = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(scheduleResize);
    resizeObserver.observe(host);
  } else {
    window.addEventListener('resize', scheduleResize);
  }

  // Initial metrics guard in case host was 0px at exact mount tick and gained layout on next frame.
  if (lastKnownWidth <= 0) {
    scheduleResize();
  }

  function verifyPieceIntegrity(expectedFen = lastTargetFen) {
    if (destroyed || !board?.view?.piecesGroup || !expectedFen) return;
    const expectedCount = countFenPieces(expectedFen);
    const renderedCount = board.view.piecesGroup.querySelectorAll('g[data-piece]').length;
    const currentPlacement = positionPart(expectedFen);
    const needsMetricRefresh = !board.view.scalingY || board.view.scalingY <= 0;

    if (needsMetricRefresh && host.clientWidth > 0) {
      lastKnownWidth = Math.round(host.clientWidth);
      board.view.handleResize();
    }
    if (board.getPosition() !== currentPlacement || renderedCount !== expectedCount) {
      board.state.position.setFen(expectedFen);
      board.view.redrawPieces();
      board.state.invokeExtensionPoints(EXTENSION_POINT.positionChanged);
    }
  }

  function flushInputState() {
    if (destroyed) return;
    if (desiredInteractive) {
      if (!board.isMoveInputEnabled()) {
        board.enableMoveInput(onInput);
      }
    } else if (board.isMoveInputEnabled()) {
      board.disableMoveInput();
    }
    if (pendingResize && !isDraggingPiece()) {
      scheduleResize();
    }
  }

  if (desiredInteractive) {
    board.enableMoveInput(onInput);
  }

  return {
    board,

    setInteractive(enabled) {
      desiredInteractive = Boolean(enabled);
      if (destroyed) return;
      if (desiredInteractive) {
        flushInputState();
        return;
      }
      // Never interrupt an active VisualMoveInput move animation when interaction
      // temporarily turns off (e.g., Sparring toggling `thinking = true`).
      const activeProcess = board.state?.moveInputProcess;
      if (activeProcess && typeof activeProcess.finally === 'function') {
        activeProcess.finally(() => {
          if (!destroyed) flushInputState();
        });
      } else {
        flushInputState();
      }
    },

    setPieceSet(nextPieceSet) {
      if (destroyed) return;
      ensureBoardSpritesMounted(nextPieceSet);
      board.props.style.pieces.file = `pieces/${nextPieceSet}.svg`;
      // Pieces resolve in-document via `#wp` etc., so redrawing updates visuals immediately with 0 flash.
      board.view.redrawPieces();
    },

    setReduceMotion(nextReduceMotion) {
      if (destroyed) return;
      board.props.style.animationDuration = nextReduceMotion ? 0 : 180;
    },

    setPosition(nextFen, animated = false, onSettled) {
      if (destroyed) return Promise.resolve();
      lastTargetFen = nextFen;
      const targetPlacement = positionPart(nextFen);
      const currentPlacement = board.getPosition();
      const queue = board.view?.positionsAnimationQueue;
      const hasPendingAnim = Boolean(queue && (queue.queue?.length > 0 || queue.pendingPromise));
      if (currentPlacement === targetPlacement && !hasPendingAnim) {
        verifyPieceIntegrity(nextFen);
        onSettled?.();
        return Promise.resolve();
      }
      // Only animate single-move transitions (normal move, capture, en passant, castling <= 4 squares).
      // Multi-ply jumps and game switches snap cleanly without cm-chessboard DOM animation warnings.
      const expandBoard = (placement) => {
        const out = [];
        for (const ch of String(placement || '')) {
          if (ch === '/') continue;
          const n = Number(ch);
          if (Number.isInteger(n) && n >= 1 && n <= 8) {
            for (let i = 0; i < n; i += 1) out.push('');
          } else {
            out.push(ch);
          }
        }
        return out;
      };
      const prevSquares = expandBoard(currentPlacement);
      const nextSquares = expandBoard(targetPlacement);
      let changedSquares = 64;
      if (prevSquares.length === 64 && nextSquares.length === 64) {
        changedSquares = 0;
        for (let i = 0; i < 64; i += 1) {
          if (prevSquares[i] !== nextSquares[i]) changedSquares += 1;
        }
      }
      const shouldAnim = Boolean(animated)
        && board.props.style.animationDuration > 0
        && !hasPendingAnim
        && changedSquares > 0
        && changedSquares <= 4;
      if (!shouldAnim) {
        const applyInstant = () => {
          if (destroyed || lastTargetFen !== nextFen) return;
          board.state.position.setFen(nextFen);
          board.view.redrawPieces();
          board.state.invokeExtensionPoints(EXTENSION_POINT.positionChanged);
          verifyPieceIntegrity(lastTargetFen);
          onSettled?.();
        };
        if (hasPendingAnim && queue?.pendingPromise && typeof queue.pendingPromise.finally === 'function') {
          return queue.pendingPromise.finally(applyInstant);
        }
        applyInstant();
        return Promise.resolve();
      }
      return Promise.resolve(board.setPosition(nextFen, true))
        .catch(() => {
          if (!destroyed && lastTargetFen === nextFen) verifyPieceIntegrity(nextFen);
        })
        .then(() => {
          if (destroyed) return;
          if (lastTargetFen === nextFen && !(queue && (queue.queue?.length > 0 || queue.pendingPromise))) {
            verifyPieceIntegrity(lastTargetFen);
          }
          onSettled?.();
        });
    },

    syncAfterPlayerMove(nextFen, { specialMove = false, onSettled } = {}) {
      if (destroyed) return;
      lastTargetFen = nextFen;
      const activeProcess = board.state?.moveInputProcess;
      const finalize = () => {
        if (destroyed || lastTargetFen !== nextFen) return;
        if (specialMove || board.getPosition() !== positionPart(nextFen)) {
          board.state.position.setFen(nextFen);
          board.view.redrawPieces();
          board.state.invokeExtensionPoints(EXTENSION_POINT.positionChanged);
        } else {
          verifyPieceIntegrity(nextFen);
        }
        if (pendingResize && !isDraggingPiece()) {
          scheduleResize();
        }
        onSettled?.();
      };

      if (activeProcess && typeof activeProcess.finally === 'function') {
        activeProcess.finally(finalize);
      } else {
        if (syncRafId !== null) window.cancelAnimationFrame(syncRafId);
        syncRafId = window.requestAnimationFrame(() => {
          syncRafId = null;
          finalize();
        });
      }
    },

    setOrientation(color, onSettled) {
      if (destroyed) return;
      const applyOrientation = () => {
        if (destroyed) return;
        if (board.getOrientation() !== color) {
          board.cancelMoveInput?.();
          lastMarkerKey = null;
          // Synchronous redraw avoids PositionAnimationsQueue's `position -> FEN.empty -> position` blank frame.
          board.state.orientation = color;
          board.view.redrawBoard();
          board.view.redrawPieces();
          board.state.invokeExtensionPoints(EXTENSION_POINT.boardChanged);
          verifyPieceIntegrity(lastTargetFen);
          onSettled?.();
        }
        if (svg) {
          svg.setAttribute('aria-label', buildBoardAriaLabel(color, arrowNavigation));
        }
      };
      const queue = board.view?.positionsAnimationQueue;
      if (queue && queue.pendingPromise && typeof queue.pendingPromise.finally === 'function') {
        queue.pendingPromise.finally(applyOrientation);
      } else {
        applyOrientation();
      }
    },

    clearUserAnnotations() {
      if (destroyed) return;
      board.getExtension(RightClickAnnotator)?.setAnnotations({ arrows: [], markers: [] });
    },

    cancelMoveInput() {
      if (destroyed) return;
      board.cancelMoveInput?.();
    },

    showPromotionDialog(square, color, callback) {
      if (destroyed) return;
      board.showPromotionDialog?.(square, color, callback);
    },

    syncOverlays({
      chess,
      selectedSquare,
      legalDestinations,
      lastMoveSquares,
      checkedKingSquare,
      reviewFeedback,
      bestMove,
      secondaryArrow,
      humanArrow,
      threatArrow
    }) {
      if (destroyed) return;
      const markerExtension = board.getExtension(Markers);
      if (markerExtension && chess) {
        const nextMarkerKey = buildMarkerOverlayKey({
          chess,
          selectedSquare,
          legalDestinations,
          lastMoveSquares,
          checkedKingSquare,
          reviewFeedback
        });
        if (nextMarkerKey !== lastMarkerKey) {
          lastMarkerKey = nextMarkerKey;
          markerExtension.batchUpdate = true;
          try {
            board.removeMarkers(BOARD_MARKER_TYPES.lastMove);
            board.removeMarkers(BOARD_MARKER_TYPES.selected);
            board.removeMarkers(BOARD_MARKER_TYPES.check);
            for (const marker of Object.values(BOARD_MARKER_TYPES.review)) {
              board.removeMarkers(marker);
            }
            board.removeMarkers(MARKER_TYPE.dot);
            board.removeMarkers(MARKER_TYPE.bevel);

            if (selectedSquare) board.addMarker(BOARD_MARKER_TYPES.selected, selectedSquare);
            for (const sq of lastMoveSquares || []) board.addMarker(BOARD_MARKER_TYPES.lastMove, sq);
            if (checkedKingSquare) board.addMarker(BOARD_MARKER_TYPES.check, checkedKingSquare);

            for (const sq of legalDestinations || []) {
              board.addMarker(chess.get(sq) ? MARKER_TYPE.bevel : MARKER_TYPE.dot, sq);
            }

            if (reviewFeedback) {
              const marker = BOARD_MARKER_TYPES.review[reviewFeedback.type] || BOARD_MARKER_TYPES.review.good;
              if (reviewFeedback.from) board.addMarker(marker, reviewFeedback.from);
              if (reviewFeedback.to) board.addMarker(marker, reviewFeedback.to);
            }
          } finally {
            markerExtension.batchUpdate = false;
            markerExtension.onRedrawBoard();
          }
        }
      }

      if (board.removeArrows) {
        const syncArrow = (arrowType, raw) => {
          const uci = typeof raw === 'string' && UCI_MOVE.test(raw) ? raw : null;
          const existing = board.getArrows(arrowType);
          if (uci && existing.length === 1 && existing[0].from === uci.slice(0, 2) && existing[0].to === uci.slice(2, 4)) {
            return;
          }
          if (!uci && existing.length === 0) return;
          board.removeArrows(arrowType);
          if (uci) board.addArrow(arrowType, uci.slice(0, 2), uci.slice(2, 4));
        };
        syncArrow(BOARD_ARROW_TYPES.threat, threatArrow);
        syncArrow(BOARD_ARROW_TYPES.secondary, secondaryArrow);
        syncArrow(BOARD_ARROW_TYPES.human, humanArrow);
        syncArrow(BOARD_ARROW_TYPES.best, bestMove);
      }
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      lastMarkerKey = null;
      if (resizeRafId !== null) {
        window.cancelAnimationFrame(resizeRafId);
        resizeRafId = null;
      }
      if (syncRafId !== null) {
        window.cancelAnimationFrame(syncRafId);
        syncRafId = null;
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      } else {
        window.removeEventListener('resize', scheduleResize);
      }
      if (svg && !arrowNavigation) {
        svg.removeEventListener('keydown', stopPageShortcuts);
      }
      board.destroy();
      // cm-chessboard's Accessibility extension appends a sibling container in
      // host that board.destroy() does not remove.
      const a11yNodes = host?.querySelectorAll?.('.cm-chessboard-accessibility');
      if (a11yNodes) {
        for (const node of a11yNodes) node.remove();
      }
    }
  };
}
