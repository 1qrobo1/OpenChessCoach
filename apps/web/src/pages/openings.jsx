import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { BookOpen, ChevronLeft, ChevronRight, Sparkles } from 'lucide-react';
import { START_FEN } from '../state/library.js';
import { Board } from '../components/Board.jsx';
import { OpeningDrillsPanel } from '../components/openingDrills.jsx';
import { ListudyTrainer } from '../components/ListudyTrainer.jsx';
import { EliteOpeningPlay } from '../components/EliteOpeningPlay.jsx';
import { OpeningWeaknessFinder } from '../components/OpeningWeaknessFinder.jsx';
import { CURATED_OPENING_COURSES } from '../data/training-presets.js';
import {
  LICHESS_OPENINGS_KEY, OPENING_EXPLORER_CACHE, OPENING_INTERVALS, OPENING_PROGRESS_KEY,
  lichessStudyIdFromInput, openingCardKey, openingIntervalLabel, openingLinesFromStudyPgn,
  openingPositionAt, playOpeningMove, readImportedOpenings, readOpeningProgress, requestLichessApi,
  youtubeSearchUrl, youtubeVideoId
} from '../state/openings.js';
import { useGlobalBoardShortcuts } from '../utils/board-shortcuts.js';

function hydrateCuratedCourse(course) {
  const chess = new Chess(course.startFen || START_FEN);
  const moves = (course.moves || []).map((entry) => {
    const fenBefore = chess.fen();
    const played = playOpeningMove(chess, entry);
    const fenAfter = chess.fen();
    return {
      ...entry,
      uci: entry.uci || (played ? `${played.from}${played.to}${played.promotion || ''}` : ''),
      fenBefore,
      fenAfter
    };
  });
  return { ...course, builtIn: true, startFen: course.startFen || START_FEN, moves };
}

const GUIDED_COURSES = CURATED_OPENING_COURSES.map(hydrateCuratedCourse);

function moveNumberPrefix(stepIndex, move) {
  const num = Math.floor(stepIndex / 2) + 1;
  return move?.color === 'b' ? `${num}...` : `${num}.`;
}

export function OpeningExplorerPanel({ fen, onMoveSelected }) {
  const [database, setDatabase] = useState('masters');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedMove, setSelectedMove] = useState('');
  const requestController = useRef(null);
  useEffect(() => () => { requestController.current?.abort(); requestController.current = null; }, []);
  const loadSuggestions = async () => {
    const token = localStorage.getItem('openchesscoach.lichessToken')?.trim();
    const cacheKey = `${database}:${fen}`;
    const cached = OPENING_EXPLORER_CACHE.get(cacheKey);
    if (cached) {
      OPENING_EXPLORER_CACHE.delete(cacheKey);
      OPENING_EXPLORER_CACHE.set(cacheKey, cached);
      setData(cached);
      setError('');
      return;
    }
    requestController.current?.abort();
    const controller = new AbortController();
    requestController.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    setLoading(true); setError(''); setData(null); setSelectedMove(''); onMoveSelected('');
    const params = new URLSearchParams({ fen, moves: '8', topGames: '0', recentGames: '0', source: 'analysis' });
    if (database === 'lichess') {
      params.set('variant', 'standard');
      params.set('speeds', 'blitz,rapid,classical');
      params.set('ratings', '1600,1800,2000,2200,2500');
    }
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    try {
      const response = await fetch(`https://explorer.lichess.org/${database}?${params}`, { headers, credentials: 'omit', signal: controller.signal });
      const responseText = await response.text();
      let result;
      try { result = responseText ? JSON.parse(responseText) : {}; }
      catch (_error) {
        if (response.status === 401) throw new Error(token ? 'Lichess rejected this token. Check it in Settings and try again.' : 'Lichess Explorer now requires a free personal access token. Add one in Settings → Accounts.');
        if (!response.ok) throw new Error(`Lichess Explorer returned ${response.status}.`);
        throw new Error('Lichess returned an unexpected opening response.');
      }
      if (!response.ok) throw new Error(response.status === 401 ? (token ? 'Lichess rejected this token. Check it in Settings and try again.' : 'Lichess Explorer requires a free personal access token. Add one in Settings → Accounts.') : result.error || `Lichess Explorer returned ${response.status}.`);
      if (!Array.isArray(result.moves)) throw new Error('Lichess returned an unexpected opening response.');
      OPENING_EXPLORER_CACHE.set(cacheKey, result);
      if (OPENING_EXPLORER_CACHE.size > 160) OPENING_EXPLORER_CACHE.delete(OPENING_EXPLORER_CACHE.keys().next().value);
      setData(result);
    } catch (requestError) {
      if (requestError.name !== 'AbortError') setError(requestError.message || 'Could not load Lichess suggestions.');
      else if (requestController.current === controller) setError('Lichess Explorer timed out. Try again later.');
    } finally {
      window.clearTimeout(timeout);
      if (requestController.current === controller) { requestController.current = null; setLoading(false); }
    }
  };
  const turn = fen.split(' ')[1];
  const total = Number(data?.white || 0) + Number(data?.draws || 0) + Number(data?.black || 0);
  const countLabel = (value) => Number(value || 0).toLocaleString();
  return <section className="opening-explorer" aria-label="Lichess opening suggestions"><div className="opening-explorer-head"><div><span className="eyebrow">Move suggestions · Lichess Explorer</span><strong>{data?.opening?.name || 'Explore this position'}</strong></div><label><span className="sr-only">Opening database</span><select value={database} onChange={(event) => { requestController.current?.abort(); requestController.current = null; setLoading(false); setDatabase(event.target.value); setData(null); setError(''); setSelectedMove(''); onMoveSelected(''); }}><option value="masters">Master games</option><option value="lichess">Lichess games</option></select></label></div>{data ? <><div className="opening-explorer-summary"><span>{countLabel(total)} games reached this position</span>{data.opening?.eco && <span>{data.opening.eco}</span>}</div><div className="opening-explorer-results">{data.moves.length ? data.moves.map((move, index) => {
    const games = Number(move.white || 0) + Number(move.draws || 0) + Number(move.black || 0);
    const won = turn === 'b' ? Number(move.black || 0) : Number(move.white || 0);
    const winRate = games ? Math.round(won / games * 100) : 0;
    const drawRate = games ? Math.round(Number(move.draws || 0) / games * 100) : 0;
    const lossRate = Math.max(0, 100 - winRate - drawRate);
    const popularity = total ? Math.round(games / total * 100) : 0;
    return <button type="button" className={`opening-explorer-move ${selectedMove === move.uci ? 'active' : ''}`} key={move.uci} onClick={() => { const nextMove = selectedMove === move.uci ? '' : move.uci; setSelectedMove(nextMove); onMoveSelected(nextMove); }}><span className="opening-explorer-rank">{index + 1}</span><strong>{move.san}</strong><span className="opening-explorer-games">{countLabel(games)} games · {popularity}% played</span><span className="opening-explorer-bar" aria-label={`${winRate}% wins, ${drawRate}% draws, ${lossRate}% losses`}><i style={{ width: `${winRate}%` }} /><i style={{ width: `${drawRate}%` }} /><i style={{ width: `${lossRate}%` }} /></span><span className="opening-explorer-wdl">{winRate}% · {drawRate}% · {lossRate}%</span></button>;
  }) : <div className="empty-state">No games found for this position.</div>}</div><small className="opening-explorer-legend">Results for {turn === 'b' ? 'Black' : 'White'} · win / draw / loss</small></> : <div className="opening-explorer-empty">{error && <p role="alert">{error}</p>}<p>Like Lichess, moves are ordered by games played and show outcomes—not just an engine’s favorite.</p><small className="opening-explorer-privacy">Loading sends this position to Lichess Explorer. Your PGN is not sent; this request is cached for the session.</small><button className="secondary compact" type="button" onClick={loadSuggestions} disabled={loading}>{loading ? 'Loading suggestions…' : 'Load move suggestions'}</button></div>}{data && error && <p className="error" role="alert">{error}</p>}</section>;
}

export function OpeningsPage({ library, games = [], accountSync = null, onDailyComplete, onOpenReview, onNavigate }) {
  const connectedLichess = (accountSync?.accounts || []).find((account) => account.provider === 'lichess')?.username || '';
  const [openingsTab, setOpeningsTab] = useState('listudy');
  const [query, setQuery] = useState('');
  const [importedOpenings, setImportedOpenings] = useState(readImportedOpenings);
  const [lichessStudies, setLichessStudies] = useState([]);
  const [studyUsername, setStudyUsername] = useState(() => localStorage.getItem('openchesscoach.lichessUsername') || connectedLichess || '');
  useEffect(() => {
    if (!studyUsername && connectedLichess) setStudyUsername(connectedLichess);
  }, [connectedLichess, studyUsername]);
  const [studyLink, setStudyLink] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [videoError, setVideoError] = useState('');
  const [studyLoading, setStudyLoading] = useState(false);
  const [studyError, setStudyError] = useState('');
  const [studyNotice, setStudyNotice] = useState('');
  const [importingStudy, setImportingStudy] = useState('');
  const [selected, setSelected] = useState(null);
  const [step, setStep] = useState(0);
  const [trainerMode, setTrainerMode] = useState('learn');
  const [studentColor, setStudentColor] = useState('w');
  const [practiceStarted, setPracticeStarted] = useState(false);
  const [lessonFen, setLessonFen] = useState(START_FEN);
  const [practiceFeedback, setPracticeFeedback] = useState('');
  const [firstTry, setFirstTry] = useState(true);
  const [boardRevision, setBoardRevision] = useState(0);
  const [timeline, setTimeline] = useState(null);
  const [sessionComplete, setSessionComplete] = useState(false);
  const [dueMode, setDueMode] = useState(false);
  const [dueQueue, setDueQueue] = useState([]);
  const [openingProgress, setOpeningProgress] = useState(readOpeningProgress);
  const [openingError, setOpeningError] = useState('');
  const [explorerMove, setExplorerMove] = useState(null);
  const trainerRequest = useRef(null);
  const studiesRequest = useRef(null);
  const studyImportRequest = useRef(null);
  const focusRafRef = useRef(null);
  const resultRecorded = useRef(false);

  const dueCards = useMemo(() => Object.entries(openingProgress)
    .filter(([, card]) => (card?.lichessStudyId || card?.builtIn) && Number(card?.dueAt) <= Date.now() && Array.isArray(card?.moves) && Number.isInteger(card?.ply))
    .map(([key, card]) => ({ ...card, key }))
    .sort((a, b) => Number(a.dueAt) - Number(b.dueAt)), [openingProgress]);
  const learnedCount = Object.values(openingProgress).filter((card) => card.lichessStudyId || card.builtIn).length;
  const masteredCount = Object.values(openingProgress).filter((card) => (card.lichessStudyId || card.builtIn) && Number(card.stage) >= 3).length;

  useEffect(() => () => {
    trainerRequest.current?.abort();
    studiesRequest.current?.abort();
    studyImportRequest.current?.abort();
    if (focusRafRef.current) {
      window.cancelAnimationFrame(focusRafRef.current);
      focusRafRef.current = null;
    }
  }, []);
  useEffect(() => { setExplorerMove(null); }, [selected?.id, step, trainerMode]);
  useEffect(() => { setVideoUrl(selected?.videoUrl || ''); setVideoError(''); }, [selected?.id]);
  useEffect(() => { try { localStorage.setItem(OPENING_PROGRESS_KEY, JSON.stringify(openingProgress)); } catch (_error) { /* ignore */ } }, [openingProgress]);
  useEffect(() => { try { localStorage.setItem(LICHESS_OPENINGS_KEY, JSON.stringify(importedOpenings)); } catch (_error) { setStudyError('Could not save imported studies in this browser.'); } }, [importedOpenings]);

  const learnBoardRef = useRef(null);
  const learnControlsRef = useRef(null);
  useGlobalBoardShortcuts({
    containerRef: learnBoardRef,
    controlsRef: learnControlsRef,
    enabled: Boolean(selected && trainerMode === 'learn' && selected.moves?.length),
    onPrev: () => setStep((value) => Math.max(0, value - 1)),
    onNext: () => setStep((value) => Math.min((selected?.moves?.length || 1) - 1, value + 1)),
    onFirst: () => setStep(0),
    onLast: () => setStep(Math.max(0, (selected?.moves?.length || 1) - 1))
  });

  const loadLichessStudies = async () => {
    const token = localStorage.getItem('openchesscoach.lichessToken')?.trim() || '';
    const username = studyUsername.trim();
    if (!username) { setStudyError('Enter a Lichess username whose studies you want to browse.'); return; }
    studiesRequest.current?.abort();
    const controller = new AbortController();
    studiesRequest.current = controller;
    setStudyLoading(true); setStudyError(''); setStudyNotice(''); setLichessStudies([]);
    try {
      const response = await requestLichessApi(`/api/study/by/${encodeURIComponent(username)}`, token, 'application/x-ndjson', controller.signal);
      const text = await response.text();
      const studies = text.split(/\r?\n/).filter(Boolean).flatMap((line) => {
        try { const study = JSON.parse(line); return study.id && study.name ? [study] : []; }
        catch (_error) { return []; }
      });
      setLichessStudies(studies);
      if (!studies.length) setStudyNotice(`No accessible public studies were found for ${username}.`);
    } catch (error) { if (error.name !== 'AbortError') setStudyError(error.message || 'Could not load Lichess studies.'); }
    finally { if (studiesRequest.current === controller) { studiesRequest.current = null; setStudyLoading(false); } }
  };

  const importLichessStudy = async (study) => {
    const token = localStorage.getItem('openchesscoach.lichessToken')?.trim() || '';
    if (importingStudy) return false;
    studyImportRequest.current?.abort();
    const controller = new AbortController();
    studyImportRequest.current = controller;
    setImportingStudy(study.id); setStudyError(''); setStudyNotice('');
    try {
      const response = await requestLichessApi(`/api/study/${encodeURIComponent(study.id)}.pgn?clocks=false&comments=true&variations=false`, token, 'application/x-chess-pgn', controller.signal);
      const pgn = await response.text();
      if (controller.signal.aborted) return false;
      const eventName = pgn.match(/^\[Event\s+"([^"]+)"\]/m)?.[1];
      const namedStudy = { ...study, name: study.name || eventName || `Lichess study ${study.id}` };
      const lines = openingLinesFromStudyPgn(pgn, namedStudy);
      if (!lines.length) throw new Error('No standard chess chapters with moves were found in this study.');
      setImportedOpenings((current) => {
        const existing = new Map(current.filter((line) => line.lichessStudyId === study.id).map((line) => [line.id, line]));
        return [...current.filter((line) => line.lichessStudyId !== study.id), ...lines.map((line) => ({ ...line, videoUrl: line.videoUrl || existing.get(line.id)?.videoUrl || '' }))];
      });
      setStudyNotice(`Imported ${lines.length} chapter${lines.length === 1 ? '' : 's'} from “${namedStudy.name}”. Saved only in this browser.`);
      return true;
    } catch (error) {
      if (controller.signal.aborted || error?.name === 'AbortError') return false;
      setStudyError(error.message || 'Could not import this study.');
      return false;
    } finally {
      if (studyImportRequest.current === controller) {
        studyImportRequest.current = null;
        setImportingStudy('');
      }
    }
  };

  const importPublicStudy = () => {
    const id = lichessStudyIdFromInput(studyLink);
    if (!id) { setStudyError('Paste a Lichess study URL or its 8-character study ID.'); return; }
    importLichessStudy({ id, name: '', owner: '' });
  };

  const importAllStudies = async () => {
    let count = 0;
    for (const study of lichessStudies) {
      if (importedOpenings.some((line) => line.lichessStudyId === study.id)) continue;
      if (await importLichessStudy(study)) count += 1;
    }
    if (count) setStudyNotice(`Imported ${count} Lichess stud${count === 1 ? 'y' : 'ies'} into your local repertoire.`);
  };

  const saveOpeningVideo = () => {
    const trimmed = videoUrl.trim();
    if (trimmed && !youtubeVideoId(trimmed)) { setVideoError('Paste a valid YouTube video URL.'); return; }
    const updated = { ...selected, videoUrl: trimmed };
    setSelected(updated); setVideoError('');
    setImportedOpenings((current) => current.map((line) => line.id === updated.id ? updated : line));
  };

  const resetLesson = () => {
    setTrainerMode('learn'); setPracticeStarted(false); setPracticeFeedback(''); setFirstTry(true);
    setStep(0); setSessionComplete(false); setDueMode(false); setDueQueue([]); setTimeline(null);
  };

  const openOpeningCourse = (opening) => {
    trainerRequest.current?.abort();
    setSelected(opening);
    setStudentColor(opening.preferredColor || 'w');
    setOpeningError('');
    resetLesson();
  };

  const openDueCard = (card, queue) => {
    const opening = { id: card.openingId, name: card.openingName, variation: card.variation, moves: card.moves, startFen: card.startFen, personalized: Boolean(card.personalized), builtIn: Boolean(card.builtIn), lichessStudyId: card.lichessStudyId, lichessStudyName: card.lichessStudyName, lichessStudyOwner: card.lichessStudyOwner, lichessStudyUrl: card.lichessStudyUrl, videoUrl: card.videoUrl };
    setSelected(opening); setTrainerMode('practice'); setPracticeStarted(true); setStudentColor(card.studentColor);
    setDueMode(true); setDueQueue(queue); setSessionComplete(false); setPracticeFeedback(''); setFirstTry(true); resultRecorded.current = false;
    setStep(card.ply); setLessonFen(openingPositionAt(opening, card.ply)); setTimeline(null); setBoardRevision((revision) => revision + 1);
  };

  const startDueReviews = () => {
    if (!dueCards.length) return;
    openDueCard(dueCards[0], dueCards);
  };

  const beginPractice = (color) => {
    if (!selected?.moves?.length) return;
    setStudentColor(color); setTrainerMode('practice'); setPracticeStarted(true); setDueMode(false); setDueQueue([]);
    setPracticeFeedback(''); setFirstTry(true); setSessionComplete(false); resultRecorded.current = false;
    const position = new Chess(selected.startFen || START_FEN);
    let nextIndex = 0;
    let lastMove = null;
    while (nextIndex < selected.moves.length && selected.moves[nextIndex].color !== color) {
      lastMove = playOpeningMove(position, selected.moves[nextIndex]);
      if (!lastMove) break;
      nextIndex += 1;
    }
    setStep(nextIndex); setLessonFen(position.fen());
    setTimeline(lastMove ? { id: `${Date.now()}-${lastMove.from}-${lastMove.to}`, from: lastMove.from, to: lastMove.to } : null);
    setBoardRevision((revision) => revision + 1);
  };

  const recordCardResult = (firstTryCorrect) => {
    if (resultRecorded.current || !selected || !selected.moves[step]) return;
    resultRecorded.current = true;
    const key = openingCardKey(selected, studentColor, step);
    setOpeningProgress((current) => {
      const previous = current[key] || {};
      const stage = firstTryCorrect ? Math.min(Number(previous.stage || 0) + 1, OPENING_INTERVALS.length) : 0;
      const delay = firstTryCorrect ? OPENING_INTERVALS[Math.min(Number(previous.stage || 0), OPENING_INTERVALS.length - 1)] : OPENING_INTERVALS[0];
      const card = {
        key, openingId: selected.id || `${selected.name}-${selected.variation}`, openingName: selected.name,
        variation: selected.variation, moves: selected.moves, startFen: selected.startFen || START_FEN,
        personalized: Boolean(selected.personalized), builtIn: Boolean(selected.builtIn), studentColor, ply: step, stage,
        lichessStudyId: selected.lichessStudyId, lichessStudyName: selected.lichessStudyName,
        lichessStudyOwner: selected.lichessStudyOwner, lichessAnnotator: selected.lichessAnnotator,
        lichessStudyUrl: selected.lichessStudyUrl, videoUrl: selected.videoUrl,
        dueAt: Date.now() + delay, successes: Number(previous.successes || 0) + (firstTryCorrect ? 1 : 0),
        lapses: Number(previous.lapses || 0) + (firstTryCorrect ? 0 : 1), lastReviewed: Date.now(), lastOutcome: firstTryCorrect ? 'correct' : 'retry'
      };
      return { ...current, [key]: card };
    });
  };

  const answerOpeningMove = (move, nextFen) => {
    if (!practiceStarted || practiceFeedback || sessionComplete) return;
    const expected = selected?.moves?.[step];
    if (!expected) return;
    const expectedSan = String(expected.move || '').replace(/[+#?!]+/g, '');
    const actualSan = String(move.san || '').replace(/[+#?!]+/g, '');
    if ((expected.uci && move.lan === expected.uci) || actualSan === expectedSan) {
      const solvedFirstTry = firstTry;
      recordCardResult(solvedFirstTry);
      setLessonFen(nextFen);
      setPracticeFeedback(solvedFirstTry ? 'correct' : 'retry-correct');
    } else {
      setFirstTry(false); setPracticeFeedback('wrong');
      setBoardRevision((revision) => revision + 1);
    }
  };

  const showExpectedMove = () => {
    if (!selected?.moves?.[step]) return;
    recordCardResult(false);
    setPracticeFeedback('revealed');
  };

  const nextPracticeMove = () => {
    if (dueMode) {
      const remaining = dueQueue.slice(1);
      if (remaining.length) { openDueCard(remaining[0], remaining); return; }
      setDueQueue([]); setDueMode(false); setPracticeStarted(false); setSessionComplete(true);
      onDailyComplete?.();
      return;
    }
    const position = new Chess(lessonFen);
    let nextIndex = step + 1;
    let lastMove = null;
    if (practiceFeedback === 'revealed') {
      lastMove = playOpeningMove(position, selected.moves[step]);
    }
    while (nextIndex < selected.moves.length && selected.moves[nextIndex].color !== studentColor) {
      lastMove = playOpeningMove(position, selected.moves[nextIndex]);
      if (!lastMove) break;
      nextIndex += 1;
    }
    if (nextIndex >= selected.moves.length) {
      setPracticeStarted(false); setSessionComplete(true); setPracticeFeedback('');
      onDailyComplete?.();
      return;
    }
    resultRecorded.current = false;
    setStep(nextIndex); setLessonFen(position.fen()); setPracticeFeedback(''); setFirstTry(true);
    setTimeline(lastMove ? { id: `${Date.now()}-${lastMove.from}-${lastMove.to}`, from: lastMove.from, to: lastMove.to } : null);
    setBoardRevision((revision) => revision + 1);
  };

  const retryOpeningMove = () => { setPracticeFeedback(''); setBoardRevision((revision) => revision + 1); };
  const dueForCurrent = selected && selected.moves?.[step] ? openingProgress[openingCardKey(selected, studentColor, step)] : null;
  const clampedStep = selected?.moves?.length ? Math.min(step, selected.moves.length - 1) : 0;
  const currentMove = selected?.moves?.[trainerMode === 'practice' ? step : clampedStep];
  const nextReplyMove = trainerMode === 'learn' && selected?.moves?.[clampedStep + 1] ? selected.moves[clampedStep + 1] : null;
  // In Learn mode show the position WITH the taught move played + its green arrow (matching Image 8!)
  const learnFen = currentMove?.fenAfter || openingPositionAt(selected || { moves: [] }, clampedStep + 1);
  const currentFen = practiceStarted ? lessonFen : learnFen;
  const learnArrowUci = explorerMove?.fen === currentFen ? explorerMove.uci : (currentMove?.uci || null);
  const currentOpeningLine = selected ? selected.moves.slice(0, trainerMode === 'practice' ? (practiceStarted ? step : 0) : clampedStep + 1).map((move) => move.move).join(' ') : '';
  const filteredCourses = GUIDED_COURSES.filter((course) => `${course.name} ${course.variation} ${course.tagline}`.toLowerCase().includes(query.toLowerCase()));
  const filteredImportedOpenings = importedOpenings.filter((line) => `${line.name} ${line.variation} ${line.moves.map((move) => move.move).join(' ')}`.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="page opening-page opening-v2" data-testid="openings-page">
      {!selected && (
        <>
          <section className="hero opening-hero">
            <div>
              <span className="eyebrow">Opening trainer · Spaced repetition &amp; active recall</span>
              <h1>Learn your opening one move at a time.</h1>
              <p>Drill your repertoire with Listudy-style Leitner/SM-2 spaced repetition, import multi-chapter PGN studies, or explore guided opening plans.</p>
            </div>
            <BookOpen size={40} />
          </section>
          <div className="opening-mode-tabs" role="tablist" aria-label="Opening trainer modes">
            <button
              type="button"
              role="tab"
              data-testid="openings-tab-listudy"
              aria-selected={openingsTab === 'listudy'}
              className={openingsTab === 'listudy' ? 'is-active' : ''}
              onClick={() => setOpeningsTab('listudy')}
            >
              Spaced Repetition Studies
            </button>
            <button
              type="button"
              role="tab"
              data-testid="openings-tab-elite"
              aria-selected={openingsTab === 'elite-play'}
              className={openingsTab === 'elite-play' ? 'is-active' : ''}
              onClick={() => setOpeningsTab('elite-play')}
            >
              Play vs Elite Book
            </button>
            <button
              type="button"
              role="tab"
              data-testid="openings-tab-weakness"
              aria-selected={openingsTab === 'weakness'}
              className={openingsTab === 'weakness' ? 'is-active' : ''}
              onClick={() => setOpeningsTab('weakness')}
            >
              Weakness Finder
            </button>
            <button
              type="button"
              role="tab"
              data-testid="openings-tab-courses"
              aria-selected={openingsTab === 'courses'}
              className={openingsTab === 'courses' ? 'is-active' : ''}
              onClick={() => setOpeningsTab('courses')}
            >
              Guided Courses &amp; Studies
            </button>
          </div>
          {openingsTab === 'listudy' && <ListudyTrainer onDailyComplete={onDailyComplete} />}
          {openingsTab === 'elite-play' && <EliteOpeningPlay />}
          {openingsTab === 'weakness' && <OpeningWeaknessFinder library={library} games={games} onNavigate={onNavigate} />}
        </>
      )}

      {openingError && <div className="error" role="alert">{openingError}</div>}

      {selected ? (
        <>
          <section className="panel opening-selected-head">
            <div>
              <button className="ghost compact" onClick={() => { trainerRequest.current?.abort(); setSelected(null); resetLesson(); }}>← Opening library</button>
              <span className="eyebrow">{selected.builtIn ? `Guided course · ${selected.variation}` : `Lichess study · ${selected.lichessStudyName}`}</span>
              <h1>{selected.name}</h1>
              <p>
                {selected.builtIn
                  ? selected.tagline
                  : <>
                      {selected.lichessStudyOwner ? `Study by ${selected.lichessStudyOwner}.` : 'Lichess study chapter.'}
                      {selected.lichessAnnotator ? ` Notes by ${selected.lichessAnnotator}.` : ' Notes preserved from the original chapter.'}{' '}
                      {selected.lichessStudyUrl && <a href={selected.lichessStudyUrl} target="_blank" rel="noopener noreferrer">Open original study ↗</a>}
                    </>}
              </p>
            </div>
            {currentOpeningLine && currentOpeningLine.includes(' ') && (
              <div className="opening-line-preview">{currentOpeningLine}</div>
            )}
          </section>

          <div className="opening-mode-tabs" role="tablist" aria-label="Opening trainer mode">
            <button className={trainerMode === 'learn' ? 'is-active' : ''} role="tab" aria-selected={trainerMode === 'learn'} onClick={() => { setTrainerMode('learn'); setPracticeStarted(false); setPracticeFeedback(''); }}>Learn the plan</button>
            <button className={trainerMode === 'practice' ? 'is-active' : ''} role="tab" aria-selected={trainerMode === 'practice'} onClick={() => { setTrainerMode('practice'); setPracticeStarted(false); setSessionComplete(false); setPracticeFeedback(''); }}>Recall practice</button>
          </div>

          {trainerMode === 'learn' ? (
            <>
              {/* Image 8 Guided Opening Lesson Layout */}
              <section className="panel opening-v2-lesson" data-testid="opening-guided-lesson">
                <div className="opening-v2-lesson-grid">
                  <div
                    ref={learnBoardRef}
                    className="opening-study-board"
                    data-testid="opening-board-focus"
                    tabIndex={0}
                    role="group"
                    aria-label="Opening study board. Use Left and Right arrow keys to step through moves."
                    onClick={(event) => event.currentTarget.focus()}
                  >
                    <Board
                      fen={currentFen}
                      orientation={selected.preferredColor === 'b' ? 'b' : 'w'}
                      bestMove={learnArrowUci}
                      arrowNavigation
                      keyboardTabIndex={-1}
                    />
                  </div>

                  <div className="opening-v2-coach-col" ref={learnControlsRef}>
                    <div className="opening-v2-move-kicker" data-testid="opening-move-kicker">
                      <strong className="is-amber">
                        {moveNumberPrefix(clampedStep, currentMove)} {currentMove?.move}
                      </strong>
                      {(currentMove?.replyHint || nextReplyMove) && (
                        <span className="opening-v2-reply">
                          {currentMove?.replyHint || `${nextReplyMove.color === 'b' ? '...' : ''}${nextReplyMove.move}`}
                        </span>
                      )}
                      <span className="opening-v2-step-num">{clampedStep + 1} / {selected.moves.length}</span>
                    </div>

                    <div className="opening-coach-card" data-testid="opening-coach-card">
                      <h3>{currentMove?.headline || `Why ${currentMove?.move || 'this move'}?`}</h3>
                      <p>{currentMove?.explanation || 'Follow the core development and central control plan before launching flank attacks.'}</p>
                    </div>

                    <div className="button-row opening-v2-nav">
                      <button
                        type="button"
                        className="secondary compact"
                        disabled={clampedStep <= 0}
                        onClick={() => {
                          setStep((value) => Math.max(0, value - 1));
                          if (focusRafRef.current) window.cancelAnimationFrame(focusRafRef.current);
                          focusRafRef.current = window.requestAnimationFrame(() => { focusRafRef.current = null; learnBoardRef.current?.focus(); });
                        }}
                      >
                        <ChevronLeft size={15} aria-hidden="true" /> Previous
                      </button>
                      <button
                        type="button"
                        className="primary compact"
                        disabled={clampedStep >= selected.moves.length - 1}
                        onClick={() => {
                          setStep((value) => Math.min(selected.moves.length - 1, value + 1));
                          if (focusRafRef.current) window.cancelAnimationFrame(focusRafRef.current);
                          focusRafRef.current = window.requestAnimationFrame(() => { focusRafRef.current = null; learnBoardRef.current?.focus(); });
                        }}
                      >
                        Next move <ChevronRight size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="ghost compact"
                        onClick={() => beginPractice(selected.preferredColor || 'w')}
                      >
                        Recall practice
                      </button>
                    </div>
                  </div>
                </div>

                {/* Segmented golden step progress bar (Image 8) */}
                <div className="opening-segments" role="group" aria-label="Lesson progress steps">
                  {selected.moves.map((mv, idx) => (
                    <button
                      type="button"
                      key={`${mv.move}-${idx}`}
                      className={`opening-segment${idx <= clampedStep ? ' is-filled' : ''}${idx === clampedStep ? ' is-current' : ''}`}
                      title={`${moveNumberPrefix(idx, mv)} ${mv.move}`}
                      aria-label={`Jump to move ${idx + 1}: ${mv.move}`}
                      onClick={() => setStep(idx)}
                    />
                  ))}
                </div>
              </section>

              <OpeningExplorerPanel key={`explorer-${selected.id}-${clampedStep}`} fen={currentFen} onMoveSelected={(uci) => setExplorerMove(uci ? { fen: currentFen, uci } : null)} />
            </>
          ) : (
            <section className="panel opening-practice-panel">
              {!practiceStarted && !sessionComplete && (
                <>
                  <div className="opening-practice-intro">
                    <span className="eyebrow">Active recall</span>
                    <h3>Choose the side you want to train</h3>
                    <p>Your opponent’s moves play automatically. Make the repertoire move on the board before seeing the answer.</p>
                  </div>
                  <div className="opening-color-picker" role="group" aria-label="Choose repertoire color">
                    <button className={studentColor === 'w' ? 'active' : ''} onClick={() => setStudentColor('w')}>White</button>
                    <button className={studentColor === 'b' ? 'active' : ''} onClick={() => setStudentColor('b')}>Black</button>
                  </div>
                  <button className="primary compact" onClick={() => beginPractice(studentColor)}>Start recall practice</button>
                </>
              )}
              {practiceStarted && currentMove && (
                <div className="opening-active-practice">
                  <div className="opening-study-board">
                    <div className="opening-board-label">
                      <span>{studentColor === 'w' ? 'White' : 'Black'} to move · {selected.name}</span>
                      <span>{step + 1} / {selected.moves.length}</span>
                    </div>
                    <Board
                      fen={lessonFen}
                      orientation={studentColor === 'b' ? 'b' : 'w'}
                      resetKey={boardRevision}
                      timelineMove={timeline}
                      bestMove={practiceFeedback === 'revealed' ? currentMove.uci : null}
                      onMove={practiceFeedback ? undefined : answerOpeningMove}
                    />
                  </div>
                  <div className="opening-study-copy">
                    <span className="eyebrow">{dueMode ? `Spaced review · stage ${dueForCurrent?.stage || 0}` : 'Recall before you reveal'}</span>
                    <h3>
                      {practiceFeedback === 'correct'
                        ? 'Correct on the first try'
                        : practiceFeedback === 'retry-correct'
                          ? 'Found it after another try'
                          : practiceFeedback === 'revealed'
                            ? `The line continues ${currentMove.move}`
                            : practiceFeedback === 'wrong'
                              ? 'Not the repertoire move—try once more'
                              : 'Your move'}
                    </h3>
                    <p>
                      {practiceFeedback === 'correct' || practiceFeedback === 'retry-correct' || practiceFeedback === 'revealed'
                        ? currentMove.explanation || 'The move follows the opening plan.'
                        : `Play the move you expect for ${studentColor === 'w' ? 'White' : 'Black'} in this position.`}
                    </p>
                    {practiceFeedback === 'wrong' && (
                      <div className="button-row">
                        <button className="secondary compact" onClick={retryOpeningMove}>Try again</button>
                        <button className="ghost compact" onClick={showExpectedMove}>Show move and idea</button>
                      </div>
                    )}
                    {['correct', 'retry-correct', 'revealed'].includes(practiceFeedback) && (
                      <div className="opening-review-result">
                        <strong>
                          {practiceFeedback === 'correct'
                            ? `Next review in ${openingIntervalLabel(OPENING_INTERVALS[Math.min(Number(dueForCurrent?.stage || 0), OPENING_INTERVALS.length - 1)])}`
                            : 'This move is scheduled again in 4 hours'}
                        </strong>
                        <button className="primary compact" onClick={nextPracticeMove}>
                          {dueMode ? 'Next due position' : step >= selected.moves.length - 1 ? 'Finish practice' : 'Continue line'}
                        </button>
                      </div>
                    )}
                    {!practiceFeedback && (
                      <p className="opening-due-note">
                        {dueForCurrent
                          ? `Last reviewed ${new Date(dueForCurrent.lastReviewed).toLocaleDateString()} · ${dueForCurrent.successes} first-try recall${dueForCurrent.successes === 1 ? '' : 's'}`
                          : 'New decision: answer correctly to schedule your first spaced review.'}
                      </p>
                    )}
                  </div>
                </div>
              )}
              {sessionComplete && (
                <div className="opening-session-complete">
                  <span className="eyebrow">Session complete</span>
                  <h3>Good work. Your next reviews are scheduled.</h3>
                  <p>Come back when a move is due. Difficult decisions return sooner than moves you recalled easily.</p>
                  <button className="primary compact" onClick={() => { setTrainerMode('learn'); setPracticeStarted(false); setSessionComplete(false); setStep(0); }}>Review the lesson</button>
                </div>
              )}
            </section>
          )}

          {!selected.builtIn && (
            <section className="panel opening-video-shelf">
              <div><span className="eyebrow">Video lesson · {selected.name}</span><h3>Watch this opening</h3><p>Video links are saved locally for this study chapter.</p></div>
              {youtubeVideoId(selected.videoUrl) ? <iframe src={`https://www.youtube-nocookie.com/embed/${youtubeVideoId(selected.videoUrl)}?rel=0`} title={`${selected.name} opening video`} loading="lazy" referrerPolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowFullScreen /> : <a className="secondary compact" href={youtubeSearchUrl(selected.name)} target="_blank" rel="noopener noreferrer">Find a video for {selected.name} on YouTube ↗</a>}
              <div className="opening-video-editor"><label htmlFor="opening-video-url">YouTube video URL</label><div><input id="opening-video-url" type="url" value={videoUrl} onChange={(event) => { setVideoUrl(event.target.value); setVideoError(''); }} placeholder="https://www.youtube.com/watch?v=…" /><button className="secondary compact" type="button" onClick={saveOpeningVideo}>Save video</button></div>{videoError && <small role="alert">{videoError}</small>}</div>
            </section>
          )}
        </>
      ) : openingsTab === 'courses' ? (
        <>
          {/* Built-in Guided Opening Courses (Image 8) */}
          <section className="opening-courses-section" aria-label="Built-in guided opening courses">
            <div className="opening-section-heading">
              <div>
                <span className="eyebrow"><Sparkles size={13} aria-hidden="true" /> Built-in guided courses</span>
                <h3>Interactive move-by-move plans</h3>
              </div>
              <span>{filteredCourses.length} courses ready</span>
            </div>
            <div className="opening-courses-grid">
              {filteredCourses.map((course) => (
                <article className="panel opening-course-card" key={course.id} data-testid={`opening-course-${course.id}`}>
                  <div className="opening-course-head">
                    <span className={`opening-side-tag is-${course.preferredColor}`}>
                      {course.preferredColor === 'b' ? 'Black' : 'White'}
                    </span>
                    <span className="opening-course-moves">{course.moves.length} moves</span>
                  </div>
                  <h4>{course.name}</h4>
                  <small className="opening-course-var">{course.variation}</small>
                  <p>{course.tagline}</p>
                  <div className="button-row">
                    <button type="button" className="primary compact" onClick={() => openOpeningCourse(course)}>
                      Learn plan →
                    </button>
                    <button
                      type="button"
                      className="secondary compact"
                      onClick={() => {
                        setSelected(course);
                        setStudentColor(course.preferredColor || 'w');
                        setTrainerMode('practice');
                        setPracticeStarted(false);
                        setSessionComplete(false);
                      }}
                    >
                      Recall drill
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>

          <OpeningDrillsPanel library={library} onDailyComplete={onDailyComplete} onOpenReview={onOpenReview} />

          <section className="panel opening-library-tools">
            <div className="opening-search">
              <label htmlFor="opening-search">Find a line to study</label>
              <input id="opening-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search London, Italian, Caro-Kann…" />
            </div>
            <div className="opening-progress-summary">
              <div><strong>{dueCards.length}</strong><span>due now</span></div>
              <div><strong>{learnedCount}</strong><span>moves learned</span></div>
              <div><strong>{masteredCount}</strong><span>recalled 3+ times</span></div>
              {dueCards.length > 0 && <button className="primary compact" onClick={startDueReviews}>Review due moves</button>}
            </div>
          </section>

          <section className="panel lichess-study-panel">
            <div className="opening-section-heading">
              <div><span className="eyebrow">Lichess study library</span><h3>Import annotated Lichess studies</h3><p>Browse your own or another player’s public studies. Imported chapters and notes stay in this browser.</p></div>
            </div>
            <div className="lichess-study-controls"><label>Study author’s Lichess username<input value={studyUsername} onChange={(event) => setStudyUsername(event.target.value)} placeholder="e.g. DrNykterstein" /></label><button className="secondary compact" type="button" onClick={loadLichessStudies} disabled={studyLoading}>{studyLoading ? 'Loading studies…' : 'Browse studies'}</button><button className="primary compact" type="button" onClick={importAllStudies} disabled={!lichessStudies.length || Boolean(importingStudy)}>Import all listed studies</button></div>
            <div className="lichess-study-controls"><label>Public Lichess study URL or ID<input value={studyLink} onChange={(event) => setStudyLink(event.target.value)} placeholder="https://lichess.org/study/…" /></label><button className="secondary compact" type="button" onClick={importPublicStudy} disabled={Boolean(importingStudy)}>Import study URL</button></div>
            {studyError && <p className="error" role="alert">{studyError}</p>}
            {studyNotice && <p className="local-save-status" role="status">{studyNotice}</p>}
            {lichessStudies.length > 0 && (
              <div className="lichess-study-list">
                {lichessStudies.map((study) => {
                  const imported = importedOpenings.some((line) => line.lichessStudyId === study.id);
                  const owner = typeof study.owner === 'string' ? study.owner : study.owner?.name || study.owner?.username;
                  return (
                    <article key={study.id}>
                      <div><strong>{study.name}</strong><small>{owner ? `Study by ${owner}` : 'Lichess study'}{study.updatedAt ? ` · Updated ${new Date(study.updatedAt).toLocaleDateString()}` : ''}</small></div>
                      <button className={imported ? 'secondary compact' : 'primary compact'} type="button" onClick={() => importLichessStudy(study)} disabled={Boolean(importingStudy)}>{importingStudy === study.id ? 'Importing…' : imported ? 'Update local copy' : 'Import study'}</button>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {importedOpenings.length > 0 && (
            <section className="opening-library-section">
              <div className="opening-section-heading"><div><span className="eyebrow">Your Lichess repertoire · saved locally</span><h3>Imported study chapters</h3></div><span>{filteredImportedOpenings.length} / {importedOpenings.length} chapters</span></div>
              <div className="opening-grid">
                {filteredImportedOpenings.map((line) => (
                  <article className="panel opening-card imported-opening-card" key={line.id}>
                    <span className="eyebrow">{line.variation}</span>
                    <h3>{line.name}</h3>
                    <p>{line.moves.map((move) => move.move).join(' ')}</p>
                    <small className="opening-annotation-count">{line.moves.filter((move) => move.explanation).length} study annotations</small>
                    <div className="button-row">
                      <button className="primary compact" type="button" onClick={() => openOpeningCourse(line)}>Study this chapter →</button>
                      <a href={line.lichessStudyUrl} target="_blank" rel="noopener noreferrer">Source study ↗</a>
                      <button className="ghost compact" type="button" onClick={() => setImportedOpenings((current) => current.filter((item) => item.id !== line.id))}>Remove</button>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </>
      ) : null}
    </div>
  );
}
