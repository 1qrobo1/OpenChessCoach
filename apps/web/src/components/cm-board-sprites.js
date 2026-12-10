// Synchronous in-DOM SVG sprite registry for cm-chessboard.
// Pre-populates cm-chessboard's exact cache wrapper IDs (`cm-chessboard-sprite`,
// `cm-chessboard-markers`, `cm-chessboard-arrows`) BEFORE Chessboard mounts so:
// 1. cm-chessboard skips async XHR fetches (no invisible pieces on first frame).
// 2. Every `<use href="#wp">` resolves synchronously in-document (eliminating the
//    external SVG re-decode blank-piece flash whenever redrawPieces() runs).
// 3. Switching piece sets updates the DOM cache in-place with zero board remount.

import cburnettRaw from '../assets/pieces/cburnett.svg?raw';
import celticRaw from '../assets/pieces/celtic.svg?raw';
import chessnutRaw from '../assets/pieces/chessnut.svg?raw';
import fantasyRaw from '../assets/pieces/fantasy.svg?raw';
import kiwenSuwiRaw from '../assets/pieces/kiwen-suwi.svg?raw';
import meridaRaw from '../assets/pieces/merida.svg?raw';
import rhosgfxRaw from '../assets/pieces/rhosgfx.svg?raw';
import cmStandardRaw from 'cm-chessboard/assets/pieces/standard.svg?raw';
import cmStauntyRaw from 'cm-chessboard/assets/pieces/staunty.svg?raw';
import markersRaw from 'cm-chessboard/assets/extensions/markers/markers.svg?raw';
import arrowsRaw from 'cm-chessboard/assets/extensions/arrows/arrows.svg?raw';
import { getCustomPieceSetById, sanitizeSvgMarkup } from '../state/custom-piece-sets.js';

const PIECE_SPRITE_RAW = Object.freeze({
  cburnett: cburnettRaw,
  'cm-standard': cmStandardRaw,
  'cm-staunty': cmStauntyRaw,
  celtic: celticRaw,
  chessnut: chessnutRaw,
  fantasy: fantasyRaw,
  'kiwen-suwi': kiwenSuwiRaw,
  merida: meridaRaw,
  rhosgfx: rhosgfxRaw
});

function ensureSpriteHost(wrapperId) {
  let wrapper = document.getElementById(wrapperId);
  if (!wrapper) {
    wrapper = document.createElement('div');
    wrapper.id = wrapperId;
    wrapper.setAttribute('aria-hidden', 'true');
    // Hidden visually without `display: none` so SVG `<use href="#id">` always resolves.
    wrapper.style.position = 'fixed';
    wrapper.style.left = '-9999px';
    wrapper.style.top = '-9999px';
    wrapper.style.width = '0';
    wrapper.style.height = '0';
    wrapper.style.overflow = 'hidden';
    wrapper.style.pointerEvents = 'none';
    document.body.appendChild(wrapper);
  }
  return wrapper;
}

function stripXmlProlog(svgMarkup) {
  return String(svgMarkup || '').replace(/<\?xml[\s\S]*?\?>/gi, '').trim();
}

export function resolvePieceSpriteMarkup(pieceSet = 'cburnett') {
  if (typeof pieceSet === 'string' && Object.hasOwn(PIECE_SPRITE_RAW, pieceSet)) {
    return { key: pieceSet, markup: stripXmlProlog(PIECE_SPRITE_RAW[pieceSet]) };
  }
  const custom = getCustomPieceSetById(pieceSet);
  if (custom?.spriteSvg) {
    const clean = sanitizeSvgMarkup(custom.spriteSvg);
    if (clean) {
      return { key: `${custom.id}:${custom.createdAt}`, markup: clean };
    }
  }
  return { key: 'cburnett', markup: stripXmlProlog(PIECE_SPRITE_RAW.cburnett) };
}

export function ensureBoardSpritesMounted(pieceSet = 'cburnett') {
  if (typeof document === 'undefined' || !document.body) return;
  const { key: resolvedKey, markup } = resolvePieceSpriteMarkup(pieceSet);

  const piecesHost = ensureSpriteHost('cm-chessboard-sprite');
  if (piecesHost.dataset.pieceSet !== resolvedKey || !piecesHost.firstElementChild) {
    piecesHost.innerHTML = markup;
    piecesHost.dataset.pieceSet = resolvedKey;
  }

  const markersHost = ensureSpriteHost('cm-chessboard-markers');
  if (!markersHost.dataset.loaded || !markersHost.firstElementChild) {
    markersHost.innerHTML = stripXmlProlog(markersRaw);
    markersHost.dataset.loaded = '1';
  }

  const arrowsHost = ensureSpriteHost('cm-chessboard-arrows');
  if (!arrowsHost.dataset.loaded || !arrowsHost.firstElementChild) {
    arrowsHost.innerHTML = stripXmlProlog(arrowsRaw);
    arrowsHost.dataset.loaded = '1';
  }
}
