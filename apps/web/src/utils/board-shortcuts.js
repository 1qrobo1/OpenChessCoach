import { useEffect, useRef } from 'react';

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const NAVIGATION_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' ']);

export function isEditableElement(element) {
  if (!element) return false;
  if (element.isContentEditable) return true;
  const tag = String(element.tagName || '').toUpperCase();
  return EDITABLE_TAGS.has(tag);
}

export function isInteractiveListOrTabElement(element) {
  if (!element || typeof element.closest !== 'function') return false;
  return Boolean(element.closest('[role="tablist"], [role="menu"], [role="listbox"], [role="combobox"]'));
}

export function isButtonOrListElement(element) {
  if (!element || typeof element.closest !== 'function') return false;
  return Boolean(element.closest('button, a, [role="button"], [role="list"]'));
}

export function isBoardInFocus(activeElement, container, controls = null) {
  if (!activeElement) return false;
  if (container && typeof container.contains === 'function' && container.contains(activeElement)) return true;
  if (controls && typeof controls.contains === 'function' && controls.contains(activeElement)) return true;
  return false;
}

/**
 * Pure shortcut resolver for global chess board navigation and review actions.
 * Returns one of: 'prev' | 'next' | 'first' | 'last' | 'togglePlay' |
 * 'flip' | 'toggleSound' | 'toggleBest' | 'nextMistake' | 'retry' |
 * 'toggleShortcuts' | 'escape' | null.
 */
export function resolveBoardShortcutAction(event, {
  enabled = true,
  boardFocused = false,
  modalOpen = false,
  editable = false,
  inTabOrMenu = false,
  inButtonOrList = false,
  allowSpacePlay = false,
  allowVerticalStep = true,
  allowFlip = false,
  allowSound = false,
  allowBest = false,
  allowNextMistake = false,
  allowRetry = false,
  allowShortcuts = false,
  allowEscape = false
} = {}) {
  if (!enabled || !event || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return null;
  const key = event.key;
  if (key === 'Escape') {
    return allowEscape && !editable ? 'escape' : null;
  }
  if (modalOpen || editable || inTabOrMenu) return null;

  if (NAVIGATION_KEYS.has(key)) {
    if (!boardFocused) return null;
    if (key === ' ') {
      if (!allowSpacePlay || inButtonOrList) return null;
      return 'togglePlay';
    }
    if (key === 'ArrowLeft') return 'prev';
    if (key === 'ArrowRight') return 'next';
    if (key === 'Home') return 'first';
    if (key === 'End') return 'last';
    if (key === 'ArrowUp') return allowVerticalStep ? 'first' : null;
    if (key === 'ArrowDown') return allowVerticalStep ? 'last' : null;
    return null;
  }

  const lower = typeof key === 'string' ? key.toLowerCase() : '';
  if (lower === 'f' && allowFlip) return 'flip';
  if (lower === 'm' && allowSound) return 'toggleSound';
  if (lower === 'b' && allowBest) return 'toggleBest';
  if (lower === 'n' && allowNextMistake) return 'nextMistake';
  if (lower === 'r' && allowRetry) return 'retry';
  if (key === '?' && allowShortcuts) return 'toggleShortcuts';
  return null;
}

/**
 * Registers a single global `window` keydown listener that navigates chess game
 * moves via arrow keys (ArrowLeft, ArrowRight, ArrowUp/Home, ArrowDown/End, and
 * optional Space playback) and triggers optional workspace shortcuts (F flip,
 * M sound, B best move, N next mistake, R retry, ? shortcuts help, Escape).
 */
export function useGlobalBoardShortcuts({
  containerRef,
  controlsRef = null,
  enabled = true,
  allowBodyFocus = false,
  onPrev,
  onNext,
  onFirst,
  onLast,
  onTogglePlay,
  onFlip,
  onToggleSound,
  onToggleBest,
  onNextMistake,
  onRetry,
  onToggleShortcuts,
  onEscape
}) {
  const handlersRef = useRef({
    onPrev, onNext, onFirst, onLast, onTogglePlay,
    onFlip, onToggleSound, onToggleBest, onNextMistake, onRetry, onToggleShortcuts, onEscape
  });
  handlersRef.current = {
    onPrev, onNext, onFirst, onLast, onTogglePlay,
    onFlip, onToggleSound, onToggleBest, onNextMistake, onRetry, onToggleShortcuts, onEscape
  };

  useEffect(() => {
    if (!enabled) return undefined;
    const onKeyDown = (event) => {
      const active = document.activeElement;
      const target = event.target instanceof HTMLElement ? event.target : active;
      const container = containerRef?.current || null;
      const controls = controlsRef?.current || null;
      const bodyFocused = allowBodyFocus && (!active || active === document.body || active === document.documentElement);
      const boardFocused = bodyFocused
        || isBoardInFocus(active, container, controls)
        || isBoardInFocus(target, container, controls);
      const modalOpen = Boolean(document.querySelector('.occ-palette, .gr-modal-backdrop, .ai-onboarding-backdrop, .occ-popover'));
      const inVerticalList = Boolean(target?.closest?.('[role="list"], .analysis-moments-list, .gr-games-list'));
      const h = handlersRef.current;
      const action = resolveBoardShortcutAction(event, {
        enabled,
        boardFocused,
        modalOpen,
        editable: isEditableElement(target) || isEditableElement(active),
        inTabOrMenu: isInteractiveListOrTabElement(target) || isInteractiveListOrTabElement(active),
        inButtonOrList: isButtonOrListElement(target) || isButtonOrListElement(active),
        allowSpacePlay: typeof h.onTogglePlay === 'function',
        allowVerticalStep: !inVerticalList,
        allowFlip: typeof h.onFlip === 'function',
        allowSound: typeof h.onToggleSound === 'function',
        allowBest: typeof h.onToggleBest === 'function',
        allowNextMistake: typeof h.onNextMistake === 'function',
        allowRetry: typeof h.onRetry === 'function',
        allowShortcuts: typeof h.onToggleShortcuts === 'function',
        allowEscape: typeof h.onEscape === 'function'
      });
      if (!action) return;
      event.preventDefault();
      if (action === 'prev') h.onPrev?.();
      else if (action === 'next') h.onNext?.();
      else if (action === 'first') h.onFirst?.();
      else if (action === 'last') h.onLast?.();
      else if (action === 'togglePlay') h.onTogglePlay?.();
      else if (action === 'flip') h.onFlip?.();
      else if (action === 'toggleSound') h.onToggleSound?.();
      else if (action === 'toggleBest') h.onToggleBest?.();
      else if (action === 'nextMistake') h.onNextMistake?.();
      else if (action === 'retry') h.onRetry?.();
      else if (action === 'toggleShortcuts') h.onToggleShortcuts?.();
      else if (action === 'escape') h.onEscape?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [containerRef, controlsRef, enabled, allowBodyFocus]);
}
