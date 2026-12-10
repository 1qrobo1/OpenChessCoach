import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isBoardInFocus,
  isEditableElement,
  resolveBoardShortcutAction
} from './board-shortcuts.js';

const keyEvent = (key, overrides = {}) => ({
  key,
  defaultPrevented: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...overrides
});

test('resolveBoardShortcutAction maps arrow, Home, End, and Space keys when board is focused', () => {
  const ctx = { boardFocused: true, allowSpacePlay: true };
  assert.equal(resolveBoardShortcutAction(keyEvent('ArrowLeft'), ctx), 'prev');
  assert.equal(resolveBoardShortcutAction(keyEvent('ArrowRight'), ctx), 'next');
  assert.equal(resolveBoardShortcutAction(keyEvent('ArrowUp'), ctx), 'first');
  assert.equal(resolveBoardShortcutAction(keyEvent('ArrowDown'), ctx), 'last');
  assert.equal(resolveBoardShortcutAction(keyEvent('Home'), ctx), 'first');
  assert.equal(resolveBoardShortcutAction(keyEvent('End'), ctx), 'last');
  assert.equal(resolveBoardShortcutAction(keyEvent(' '), ctx), 'togglePlay');
});

test('resolveBoardShortcutAction ignores keys when board is not in focus', () => {
  const ctx = { boardFocused: false, allowSpacePlay: true };
  assert.equal(resolveBoardShortcutAction(keyEvent('ArrowLeft'), ctx), null);
  assert.equal(resolveBoardShortcutAction(keyEvent('ArrowRight'), ctx), null);
  assert.equal(resolveBoardShortcutAction(keyEvent('Home'), ctx), null);
  assert.equal(resolveBoardShortcutAction(keyEvent(' '), ctx), null);
});

test('resolveBoardShortcutAction respects modifiers, modals, editable inputs, and tablists', () => {
  assert.equal(resolveBoardShortcutAction(keyEvent('ArrowLeft', { ctrlKey: true }), { boardFocused: true }), null);
  assert.equal(resolveBoardShortcutAction(keyEvent('ArrowRight', { metaKey: true }), { boardFocused: true }), null);
  assert.equal(resolveBoardShortcutAction(keyEvent('ArrowRight', { altKey: true }), { boardFocused: true }), null);
  assert.equal(resolveBoardShortcutAction(keyEvent('ArrowRight', { defaultPrevented: true }), { boardFocused: true }), null);
  assert.equal(resolveBoardShortcutAction(keyEvent('ArrowRight'), { boardFocused: true, modalOpen: true }), null);
  assert.equal(resolveBoardShortcutAction(keyEvent('ArrowRight'), { boardFocused: true, editable: true }), null);
  assert.equal(resolveBoardShortcutAction(keyEvent('ArrowRight'), { boardFocused: true, inTabOrMenu: true }), null);
  assert.equal(resolveBoardShortcutAction(keyEvent(' '), { boardFocused: true, allowSpacePlay: true, inButtonOrList: true }), null);
  assert.equal(resolveBoardShortcutAction(keyEvent(' '), { boardFocused: true, allowSpacePlay: false }), null);
  assert.equal(resolveBoardShortcutAction(keyEvent('ArrowUp'), { boardFocused: true, allowVerticalStep: false }), null);
  assert.equal(resolveBoardShortcutAction(keyEvent('ArrowDown'), { boardFocused: true, allowVerticalStep: false }), null);
  assert.equal(resolveBoardShortcutAction(keyEvent('ArrowLeft'), { boardFocused: true, allowVerticalStep: false }), 'prev');
});

test('isBoardInFocus matches active elements inside the board container or navigation controls', () => {
  const svg = { id: 'svg' };
  const btn = { id: 'next-btn' };
  const other = { id: 'search' };
  const container = { contains: (el) => el === container || el === svg };
  const controls = { contains: (el) => el === controls || el === btn };

  assert.equal(isBoardInFocus(svg, container, controls), true);
  assert.equal(isBoardInFocus(container, container, controls), true);
  assert.equal(isBoardInFocus(btn, container, controls), true);
  assert.equal(isBoardInFocus(other, container, controls), false);
  assert.equal(isBoardInFocus(null, container, controls), false);
});

test('isEditableElement detects form inputs and contentEditable nodes', () => {
  assert.equal(isEditableElement({ tagName: 'INPUT' }), true);
  assert.equal(isEditableElement({ tagName: 'textarea' }), true);
  assert.equal(isEditableElement({ tagName: 'SELECT' }), true);
  assert.equal(isEditableElement({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isEditableElement({ tagName: 'SVG', isContentEditable: false }), false);
});

test('resolveBoardShortcutAction maps workspace hotkeys F, M, B, N, R, ?, and Escape', () => {
  const ctx = {
    boardFocused: false,
    allowFlip: true,
    allowSound: true,
    allowBest: true,
    allowNextMistake: true,
    allowRetry: true,
    allowShortcuts: true,
    allowEscape: true
  };
  assert.equal(resolveBoardShortcutAction(keyEvent('f'), ctx), 'flip');
  assert.equal(resolveBoardShortcutAction(keyEvent('F'), ctx), 'flip');
  assert.equal(resolveBoardShortcutAction(keyEvent('m'), ctx), 'toggleSound');
  assert.equal(resolveBoardShortcutAction(keyEvent('M'), ctx), 'toggleSound');
  assert.equal(resolveBoardShortcutAction(keyEvent('b'), ctx), 'toggleBest');
  assert.equal(resolveBoardShortcutAction(keyEvent('n'), ctx), 'nextMistake');
  assert.equal(resolveBoardShortcutAction(keyEvent('r'), ctx), 'retry');
  assert.equal(resolveBoardShortcutAction(keyEvent('?'), ctx), 'toggleShortcuts');
  assert.equal(resolveBoardShortcutAction(keyEvent('Escape'), ctx), 'escape');
  // Escape still works when a modal/popover is open, while letter hotkeys stay blocked
  assert.equal(resolveBoardShortcutAction(keyEvent('Escape'), { ...ctx, modalOpen: true }), 'escape');
  assert.equal(resolveBoardShortcutAction(keyEvent('f'), { ...ctx, modalOpen: true }), null);
  assert.equal(resolveBoardShortcutAction(keyEvent('m'), { ...ctx, editable: true }), null);
  assert.equal(resolveBoardShortcutAction(keyEvent('f', { ctrlKey: true }), ctx), null);
  // Disallowed workspace hotkeys return null
  assert.equal(resolveBoardShortcutAction(keyEvent('f'), { boardFocused: true }), null);
  assert.equal(resolveBoardShortcutAction(keyEvent('m'), { boardFocused: true }), null);
});
