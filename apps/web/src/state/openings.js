import { Chess } from 'chess.js';
import { START_FEN } from './library.js';

export const OPENING_PROGRESS_KEY = 'openchesscoach.openingProgress';
export const LICHESS_OPENINGS_KEY = 'openchesscoach.lichessOpenings';
export const OPENING_INTERVALS = [4 * 60 * 60 * 1000, 24 * 60 * 60 * 1000, 3 * 24 * 60 * 60 * 1000, 7 * 24 * 60 * 60 * 1000, 14 * 24 * 60 * 60 * 1000, 30 * 24 * 60 * 60 * 1000, 90 * 24 * 60 * 60 * 1000];

export const OPENING_EXPLORER_CACHE = new Map();

export function readOpeningProgress() {
  try {
    const stored = JSON.parse(localStorage.getItem(OPENING_PROGRESS_KEY) || '{}');
    return stored && typeof stored === 'object' && !Array.isArray(stored)
      ? Object.fromEntries(Object.entries(stored).filter(([, card]) => card?.lichessStudyId || card?.builtIn))
      : {};
  } catch (_error) { return {}; }
}

export function openingCardKey(opening, color, ply) {
  return `${opening.id || `${opening.name}-${opening.variation}`}:${color}:${ply}`;
}

export function openingIntervalLabel(milliseconds) {
  const hours = milliseconds / (60 * 60 * 1000);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const days = hours / 24;
  return `${days} day${days === 1 ? '' : 's'}`;
}

export function playOpeningMove(position, move) {
  if (!move) return null;
  if (move.uci) return position.move({ from: move.uci.slice(0, 2), to: move.uci.slice(2, 4), ...(move.uci[4] ? { promotion: move.uci[4] } : {}) });
  return position.move(move.move);
}

export function openingPositionAt(opening, ply) {
  if (opening.moves?.[ply]?.fenBefore) return opening.moves[ply].fenBefore;
  const position = new Chess(opening.startFen || START_FEN);
  for (const move of (opening.moves || []).slice(0, ply)) {
    try { playOpeningMove(position, move); } catch (_error) { break; }
  }
  return position.fen();
}

export async function requestLichessApi(path, token, accept, signal) {
  const headers = { Accept: accept };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`https://lichess.org${path}`, {
    headers,
    credentials: 'omit',
    signal
  });
  if (response.ok) return response;
  if (response.status === 401) throw new Error(token ? 'Lichess rejected this token. Reconnect it in Settings.' : 'This study is private. Connect a Lichess token in Settings → Accounts to access private studies.');
  if (response.status === 403) throw new Error(path.startsWith('/api/study') ? 'This study requires a Lichess token with study:read permission (Settings → Accounts).' : 'Lichess denied this request. Check that the token is valid and has the required access.');
  if (response.status === 429) throw new Error('Lichess rate-limited this request. Please wait a minute and try again.');
  throw new Error(`Lichess API returned ${response.status}.`);
}

export function readImportedOpenings() {
  try {
    const stored = JSON.parse(localStorage.getItem(LICHESS_OPENINGS_KEY) || '[]');
    if (!Array.isArray(stored)) return [];
    return stored.filter((opening) => opening?.lichessStudyId && Array.isArray(opening.moves) && opening.moves.length).map((opening) => ({
      ...opening,
      lichessStudyUrl: opening.lichessStudyUrl || `https://lichess.org/study/${opening.lichessStudyId}`,
      lichessStudyName: opening.lichessStudyName || String(opening.variation || '').replace(/^Lichess study · /, ''),
      moves: opening.moves.map((move) => ({
        ...move,
        explanation: String(move?.explanation || '').startsWith('Imported from your Lichess study') ? '' : move?.explanation || ''
      }))
    }));
  } catch (_error) { return []; }
}

export function lichessStudyIdFromInput(value) {
  const input = String(value || '').trim();
  if (/^[A-Za-z0-9]{8}$/.test(input)) return input;
  try {
    const url = new URL(input);
    if (!['lichess.org', 'www.lichess.org'].includes(url.hostname)) return '';
    const parts = url.pathname.split('/').filter(Boolean);
    const studyIndex = parts.indexOf('study');
    const id = parts[studyIndex + 1] || '';
    return /^[A-Za-z0-9]{8}$/.test(id) ? id : '';
  } catch (_error) { return ''; }
}

export function youtubeSearchUrl(openingName) {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(`${openingName} chess opening lesson`)}`;
}

export function youtubeVideoId(value) {
  try {
    const url = new URL(value);
    if (['youtu.be', 'www.youtu.be'].includes(url.hostname)) return url.pathname.split('/').filter(Boolean)[0]?.match(/^[A-Za-z0-9_-]{11}$/)?.[0] || '';
    if (!['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com'].includes(url.hostname)) return '';
    if (url.pathname === '/watch') return url.searchParams.get('v')?.match(/^[A-Za-z0-9_-]{11}$/)?.[0] || '';
    return url.pathname.match(/^\/(?:embed|shorts)\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/)?.[1] || '';
  } catch (_error) { return ''; }
}

export function openingLinesFromStudyPgn(pgn, study) {
  const chapters = String(pgn || '').split(/(?=^\[Event\s)/m).filter((chapter) => /^\s*\[Event\s/m.test(chapter));
  return chapters.flatMap((chapterPgn, index) => {
    try {
      const parsed = new Chess();
      parsed.loadPgn(chapterPgn);
      const headers = parsed.getHeaders();
      if (headers.Variant && !/^(standard|chess)$/i.test(headers.Variant)) return [];
      const history = parsed.history({ verbose: true });
      if (!history.length) return [];
      const startFen = headers.FEN || START_FEN;
      const position = new Chess(startFen);
      const comments = new Map(parsed.getComments().map(({ fen, comment }) => [fen, comment]));
      const moves = history.map((move) => {
        const fenBefore = position.fen();
        const played = position.move({ from: move.from, to: move.to, ...(move.promotion ? { promotion: move.promotion } : {}) });
        const fenAfter = position.fen();
        return {
          move: played.san, uci: played.lan, color: played.color, fenBefore, fenAfter,
          explanation: (comments.get(fenAfter) || comments.get(fenBefore) || '').trim()
        };
      });
      const chapterName = headers.ChapterName || headers.Event || `Chapter ${index + 1}`;
      const chapterId = headers.Site?.match(/\/([A-Za-z0-9]{8})(?:[?#]|$)/)?.[1] || index + 1;
      const studyName = study.name || headers.Event || `Lichess study ${study.id}`;
      const sourceUrl = headers.Site?.startsWith('https://lichess.org/') ? headers.Site : `https://lichess.org/study/${study.id}${typeof chapterId === 'string' ? `/${chapterId}` : ''}`;
      const studyOwner = typeof study.owner === 'string' ? study.owner : study.owner?.name || study.owner?.username || '';
      const linkedVideo = chapterPgn.match(/https?:\/\/(?:www\.)?(?:youtube\.com\/watch\?[^\s)]+|youtu\.be\/[^\s)]+)/i)?.[0]?.replace(/[.,!?;]+$/, '') || '';
      return [{ 
        id: `lichess-study-${study.id}-${chapterId}`,
        name: chapterName,
        variation: `Lichess study · ${studyName}`,
        startFen,
        moves,
        lichessStudyId: study.id,
        lichessStudyName: studyName,
        lichessStudyOwner: studyOwner,
        lichessAnnotator: headers.Annotator || '',
        lichessStudyUrl: sourceUrl,
        videoUrl: youtubeVideoId(linkedVideo) ? linkedVideo : ''
      }];
    } catch (_error) { return []; }
  });
}
