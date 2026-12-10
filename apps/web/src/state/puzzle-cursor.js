const CURSOR_PREFIX = 'openchesscoach.puzzleCursor.v1.';

export function puzzleCursorKey(mode, subMode = 'all', endgameCategory = 'all') {
  const base = String(mode || 'puzzles');
  if (base === 'woodpecker') {
    return `${CURSOR_PREFIX}${base}.${String(subMode || 'all')}.${String(endgameCategory || 'all')}`;
  }
  return `${CURSOR_PREFIX}${base}`;
}

export function readPuzzleCursor(key, storage = globalThis.sessionStorage) {
  if (!key || !storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const index = Number.isInteger(Number(parsed.index)) && Number(parsed.index) >= 0
      ? Number(parsed.index)
      : 0;
    const skipPuzzleKey = typeof parsed.skipPuzzleKey === 'string' ? parsed.skipPuzzleKey : '';
    return { index, skipPuzzleKey };
  } catch (_error) {
    return null;
  }
}

export function savePuzzleCursor(key, cursor, storage = globalThis.sessionStorage) {
  if (!key || !storage) return;
  try {
    const index = Math.max(0, Math.floor(Number(cursor?.index) || 0));
    const skipPuzzleKey = typeof cursor?.skipPuzzleKey === 'string' ? cursor.skipPuzzleKey : '';
    storage.setItem(key, JSON.stringify({ index, skipPuzzleKey, updatedAt: Date.now() }));
  } catch (_error) {
    // Ignore storage errors in restricted environments.
  }
}

export function clearPuzzleCursor(key, storage = globalThis.sessionStorage) {
  if (!key || !storage) return;
  try {
    storage.removeItem(key);
  } catch (_error) {
    // Ignore storage errors.
  }
}

export function advanceCursorAfterAnalysis(candidates, currentIndex, currentPuzzleKey = '') {
  const list = Array.isArray(candidates) ? candidates : [];
  if (list.length <= 1) {
    return { index: 0, skipPuzzleKey: String(currentPuzzleKey || list[0]?.puzzleKey || '') };
  }
  const safeCurrent = Math.max(0, Math.min(list.length - 1, Math.floor(Number(currentIndex) || 0)));
  let nextIndex = (safeCurrent + 1) % list.length;
  const skipKey = String(currentPuzzleKey || list[safeCurrent]?.puzzleKey || '');
  if (skipKey && list[nextIndex]?.puzzleKey === skipKey && list.length > 2) {
    nextIndex = (nextIndex + 1) % list.length;
  }
  return { index: nextIndex, skipPuzzleKey: skipKey };
}

export function resolveInitialPuzzleIndex(candidates, cursor) {
  const list = Array.isArray(candidates) ? candidates : [];
  if (!list.length) return 0;
  const rawIndex = Number.isInteger(Number(cursor?.index)) && Number(cursor?.index) >= 0
    ? Number(cursor.index) % list.length
    : 0;
  const skipKey = String(cursor?.skipPuzzleKey || '');
  if (skipKey && list[rawIndex]?.puzzleKey === skipKey && list.length > 1) {
    for (let offset = 1; offset < list.length; offset += 1) {
      const candidateIdx = (rawIndex + offset) % list.length;
      if (list[candidateIdx]?.puzzleKey !== skipKey) return candidateIdx;
    }
  }
  return rawIndex;
}
