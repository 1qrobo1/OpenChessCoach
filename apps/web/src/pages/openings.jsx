import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { BookOpen } from 'lucide-react';
import { START_FEN } from '../state/library.js';
import { Board } from '../components/Board.jsx';
import {
  LICHESS_OPENINGS_KEY, OPENING_EXPLORER_CACHE, OPENING_INTERVALS, OPENING_PROGRESS_KEY,
  lichessStudyIdFromInput, openingCardKey, openingIntervalLabel, openingLinesFromStudyPgn,
  openingPositionAt, playOpeningMove, readImportedOpenings, readOpeningProgress, requestLichessApi,
  youtubeSearchUrl, youtubeVideoId
} from '../state/openings.js';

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
    if (!token) { setError('Add a Lichess personal access token in Settings to load official explorer statistics.'); return; }
    const cacheKey = `${database}:${fen}`;
    const cached = OPENING_EXPLORER_CACHE.get(cacheKey);
    if (cached) { setData(cached); setError(''); return; }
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
    try {
      const response = await fetch(`https://explorer.lichess.org/${database}?${params}`, { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }, credentials: 'omit', signal: controller.signal });
      const responseText = await response.text();
      let result;
      try { result = responseText ? JSON.parse(responseText) : {}; }
      catch (_error) {
        if (response.status === 401) throw new Error('Lichess rejected this token. Check it in Settings and try again.');
        if (!response.ok) throw new Error(`Lichess Explorer returned ${response.status}.`);
        throw new Error('Lichess returned an unexpected opening response.');
      }
      if (!response.ok) throw new Error(response.status === 401 ? 'Lichess rejected this token. Check it in Settings and try again.' : result.error || `Lichess Explorer returned ${response.status}.`);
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
    const lost = turn === 'b' ? Number(move.white || 0) : Number(move.black || 0);
    const winRate = games ? Math.round(won / games * 100) : 0;
    const drawRate = games ? Math.round(Number(move.draws || 0) / games * 100) : 0;
    const lossRate = Math.max(0, 100 - winRate - drawRate);
    const popularity = total ? Math.round(games / total * 100) : 0;
    return <button type="button" className={`opening-explorer-move ${selectedMove === move.uci ? 'active' : ''}`} key={move.uci} onClick={() => { const nextMove = selectedMove === move.uci ? '' : move.uci; setSelectedMove(nextMove); onMoveSelected(nextMove); }}><span className="opening-explorer-rank">{index + 1}</span><strong>{move.san}</strong><span className="opening-explorer-games">{countLabel(games)} games · {popularity}% played</span><span className="opening-explorer-bar" aria-label={`${winRate}% wins, ${drawRate}% draws, ${lossRate}% losses`}><i style={{ width: `${winRate}%` }} /><i style={{ width: `${drawRate}%` }} /><i style={{ width: `${lossRate}%` }} /></span><span className="opening-explorer-wdl">{winRate}% · {drawRate}% · {lossRate}%</span></button>;
  }) : <div className="empty-state">No games found for this position.</div>}</div><small className="opening-explorer-legend">Results for {turn === 'b' ? 'Black' : 'White'} · win / draw / loss</small></> : <div className="opening-explorer-empty">{error && <p role="alert">{error}</p>}<p>Like Lichess, moves are ordered by games played and show outcomes—not just an engine’s favorite.</p><small className="opening-explorer-privacy">Loading sends this position to Lichess Explorer. Your PGN is not sent; this request is cached for the session.</small><button className="secondary compact" type="button" onClick={loadSuggestions} disabled={loading}>{loading ? 'Loading suggestions…' : 'Load move suggestions'}</button></div>}{data && error && <p className="error" role="alert">{error}</p>}</section>;
}

export function OpeningsPage({ onDailyComplete }) {
  const [query, setQuery] = useState('');
  const [importedOpenings, setImportedOpenings] = useState(readImportedOpenings);
  const [lichessStudies, setLichessStudies] = useState([]);
  const [studyUsername, setStudyUsername] = useState(() => localStorage.getItem('openchesscoach.lichessUsername') || '');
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
  const resultRecorded = useRef(false);
  const dueCards = useMemo(() => Object.entries(openingProgress)
    .filter(([, card]) => card?.lichessStudyId && Number(card?.dueAt) <= Date.now() && Array.isArray(card?.moves) && Number.isInteger(card?.ply))
    .map(([key, card]) => ({ ...card, key }))
    .sort((a, b) => Number(a.dueAt) - Number(b.dueAt)), [openingProgress]);
  const learnedCount = Object.values(openingProgress).filter((card) => card.lichessStudyId).length;
  const masteredCount = Object.values(openingProgress).filter((card) => card.lichessStudyId && Number(card.stage) >= 3).length;


  useEffect(() => () => { trainerRequest.current?.abort(); studiesRequest.current?.abort(); }, []);
  useEffect(() => { setExplorerMove(null); }, [selected?.id, step, trainerMode]);
  useEffect(() => { setVideoUrl(selected?.videoUrl || ''); setVideoError(''); }, [selected?.id]);
  useEffect(() => { try { localStorage.setItem(OPENING_PROGRESS_KEY, JSON.stringify(openingProgress)); } catch (_error) { /* Keep the active lesson usable if browser storage is unavailable. */ } }, [openingProgress]);
  useEffect(() => { try { localStorage.setItem(LICHESS_OPENINGS_KEY, JSON.stringify(importedOpenings)); } catch (_error) { setStudyError('Could not save imported studies in this browser.'); } }, [importedOpenings]);

  const loadLichessStudies = async () => {
    const token = localStorage.getItem('openchesscoach.lichessToken')?.trim();
    const username = studyUsername.trim();
    if (!token) { setStudyError('Connect a Lichess token in Settings first. Study access requires the study:read permission.'); return; }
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
      if (!studies.length) setStudyNotice(`No accessible studies were found for ${username}.`);
    } catch (error) { if (error.name !== 'AbortError') setStudyError(error.message || 'Could not load Lichess studies.'); }
    finally { if (studiesRequest.current === controller) { studiesRequest.current = null; setStudyLoading(false); } }
  };
  const importLichessStudy = async (study) => {
    const token = localStorage.getItem('openchesscoach.lichessToken')?.trim();
    if (!token) { setStudyError('Connect a Lichess token in Settings first.'); return false; }
    if (importingStudy) return false;
    setImportingStudy(study.id); setStudyError(''); setStudyNotice('');
    try {
      const response = await requestLichessApi(`/api/study/${encodeURIComponent(study.id)}.pgn?clocks=false&comments=true&variations=false`, token, 'application/x-chess-pgn');
      const pgn = await response.text();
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
    } catch (error) { setStudyError(error.message || 'Could not import this study.'); return false; }
    finally { setImportingStudy(''); }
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
  const openImportedLine = (opening) => {
    trainerRequest.current?.abort();
    setSelected(opening); setOpeningError(''); resetLesson();
  };
  const resetLesson = () => {
    setTrainerMode('learn'); setPracticeStarted(false); setPracticeFeedback(''); setFirstTry(true);
    setStep(0); setSessionComplete(false); setDueMode(false); setDueQueue([]); setTimeline(null);
  };
  const openTrainer = openImportedLine;
  const openDueCard = (card, queue) => {
    const opening = { id: card.openingId, name: card.openingName, variation: card.variation, moves: card.moves, startFen: card.startFen, personalized: Boolean(card.personalized), lichessStudyId: card.lichessStudyId, lichessStudyName: card.lichessStudyName, lichessStudyOwner: card.lichessStudyOwner, lichessStudyUrl: card.lichessStudyUrl, videoUrl: card.videoUrl };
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
    const move = selected.moves[step];
    const key = openingCardKey(selected, studentColor, step);
    setOpeningProgress((current) => {
      const previous = current[key] || {};
      const stage = firstTryCorrect ? Math.min(Number(previous.stage || 0) + 1, OPENING_INTERVALS.length) : 0;
      const delay = firstTryCorrect ? OPENING_INTERVALS[Math.min(Number(previous.stage || 0), OPENING_INTERVALS.length - 1)] : OPENING_INTERVALS[0];
      const card = {
        key, openingId: selected.id || `${selected.name}-${selected.variation}`, openingName: selected.name,
        variation: selected.variation, moves: selected.moves, startFen: selected.startFen || START_FEN,
        personalized: Boolean(selected.personalized), studentColor, ply: step, stage,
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
      onDailyComplete();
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
      if (selected.personalized) onDailyComplete();
      return;
    }
    resultRecorded.current = false;
    setStep(nextIndex); setLessonFen(position.fen()); setPracticeFeedback(''); setFirstTry(true);
    setTimeline(lastMove ? { id: `${Date.now()}-${lastMove.from}-${lastMove.to}`, from: lastMove.from, to: lastMove.to } : null);
    setBoardRevision((revision) => revision + 1);
  };
  const retryOpeningMove = () => { setPracticeFeedback(''); setBoardRevision((revision) => revision + 1); };
  const dueForCurrent = selected && selected.moves?.[step] ? openingProgress[openingCardKey(selected, studentColor, step)] : null;
  const currentMove = selected?.moves?.[step];
  const currentFen = practiceStarted ? lessonFen : currentMove?.fenBefore || openingPositionAt(selected || { moves: [] }, step);
  const currentOpeningLine = selected ? selected.moves.slice(0, trainerMode === 'practice' ? (practiceStarted ? step : 0) : step + 1).map((move) => move.move).join(' ') : '';
  const filteredImportedOpenings = importedOpenings.filter((line) => `${line.name} ${line.variation} ${line.moves.map((move) => move.move).join(' ')}`.toLowerCase().includes(query.toLowerCase()));

  return <div className="page opening-page">
    <section className="hero opening-hero"><div><span className="eyebrow">Opening trainer · recall, plans, and review</span><h2>Know what to play—and why.</h2><p>Learn the idea first, then find your moves from memory. Missed decisions come back sooner; known moves get spaced out.</p></div><BookOpen size={40} /></section>
    {openingError && <div className="error" role="alert">{openingError}</div>}
    {selected ? <>
      <section className="panel opening-selected-head"><div><button className="ghost compact" onClick={() => { trainerRequest.current?.abort(); setSelected(null); resetLesson(); }}>← Opening library</button><span className="eyebrow">Lichess study · {selected.lichessStudyName}</span><h2>{selected.name}</h2><p>{selected.lichessStudyOwner ? `Study by ${selected.lichessStudyOwner}.` : 'Lichess study chapter.'}{selected.lichessAnnotator ? ` Notes by ${selected.lichessAnnotator}.` : ' Notes are preserved from the original chapter.'} <a href={selected.lichessStudyUrl} target="_blank" rel="noreferrer">Open original study ↗</a></p></div><div className="opening-line-preview">{currentOpeningLine}</div></section>
      <div className="opening-mode-tabs" role="tablist" aria-label="Opening trainer mode">
        <button className={trainerMode === 'learn' ? 'active' : ''} role="tab" aria-selected={trainerMode === 'learn'} onClick={() => { setTrainerMode('learn'); setPracticeStarted(false); setPracticeFeedback(''); }}>Learn the plan</button>
        <button className={trainerMode === 'practice' ? 'active' : ''} role="tab" aria-selected={trainerMode === 'practice'} onClick={() => { setTrainerMode('practice'); setPracticeStarted(false); setSessionComplete(false); setPracticeFeedback(''); }}>Recall practice</button>
      </div>
      {trainerMode === 'learn' ? <><section className="panel opening-study-grid" key={`learn-${selected.id}-${step}`}>
        <div className="opening-study-board"><div className="opening-board-label"><span>{currentMove ? `Position before ${step + 1}. ${currentMove.color === 'w' ? 'White' : 'Black'} move` : 'Line complete'}</span><span>{Math.min(step + 1, selected.moves.length)} / {selected.moves.length}</span></div><Board key={`learn-${selected.id}-${step}`} fen={currentFen} bestMove={explorerMove?.fen === currentFen ? explorerMove.uci : null} /></div>
        <div className="opening-study-copy"><span className="eyebrow">{currentMove ? `Move ${step + 1} · ${currentMove.color === 'w' ? 'White' : 'Black'}` : 'Finished'}</span><h3>{currentMove?.move || 'Line complete'}</h3>{currentMove?.explanation ? <div className="lichess-annotation"><span>Study annotation{selected.lichessAnnotator ? ` · ${selected.lichessAnnotator}` : ' · Lichess contributors'}</span><p>{currentMove.explanation}</p></div> : <p>{currentMove ? 'No comment was attached to this move in the source study.' : 'You have reached the end of this line. Try recall practice to test what stuck.'}</p>}<div className="opening-recall-prompt"><strong>Ask before revealing</strong><span>What does this move improve? Which opponent reply would change the plan?</span></div><div className="button-row"><button className="secondary compact" disabled={step <= 0} onClick={() => setStep((value) => value - 1)}>Previous</button><button className="primary compact" disabled={step >= selected.moves.length} onClick={() => setStep((value) => Math.min(selected.moves.length, value + 1))}>{step >= selected.moves.length - 1 ? 'Finish line' : 'Next idea'}</button><button className="ghost compact" onClick={() => beginPractice(selected.preferredColor || 'w')}>Practice this line</button></div></div>
      </section><OpeningExplorerPanel key={`explorer-${selected.id}-${step}`} fen={currentFen} onMoveSelected={(uci) => setExplorerMove(uci ? { fen: currentFen, uci } : null)} /></> : <section className="panel opening-practice-panel">
        {!practiceStarted && !sessionComplete && <><div className="opening-practice-intro"><span className="eyebrow">Active recall</span><h3>Choose the side you want to train</h3><p>Your opponent’s moves play automatically. Make the repertoire move on the board before seeing the answer.</p></div><div className="opening-color-picker" role="group" aria-label="Choose repertoire color"><button className={studentColor === 'w' ? 'active' : ''} onClick={() => setStudentColor('w')}>White</button><button className={studentColor === 'b' ? 'active' : ''} onClick={() => setStudentColor('b')}>Black</button></div><button className="primary compact" onClick={() => beginPractice(studentColor)}>Start recall practice</button></>}
        {practiceStarted && currentMove && <div className="opening-active-practice" key={`practice-${selected.id}-${step}-${boardRevision}`}><div className="opening-study-board"><div className="opening-board-label"><span>{studentColor === 'w' ? 'White' : 'Black'} to move · {selected.name}</span><span>{step + 1} / {selected.moves.length}</span></div><Board key={`practice-${selected.id}-${step}-${boardRevision}`} fen={lessonFen} timelineMove={timeline} bestMove={practiceFeedback === 'revealed' ? currentMove.uci : null} onMove={practiceFeedback ? undefined : answerOpeningMove} /></div><div className="opening-study-copy"><span className="eyebrow">{dueMode ? `Spaced review · stage ${dueForCurrent?.stage || 0}` : 'Recall before you reveal'}</span><h3>{practiceFeedback === 'correct' ? 'Correct on the first try' : practiceFeedback === 'retry-correct' ? 'Found it after another try' : practiceFeedback === 'revealed' ? `The line continues ${currentMove.move}` : practiceFeedback === 'wrong' ? 'Not the repertoire move—try once more' : 'Your move'}</h3><p>{practiceFeedback === 'correct' || practiceFeedback === 'retry-correct' || practiceFeedback === 'revealed' ? currentMove.explanation || 'The source study has no written annotation for this move. Open the original Lichess chapter for its full discussion.' : `Play the move you expect for ${studentColor === 'w' ? 'White' : 'Black'} in this position. The move stays hidden until you answer.`}</p>{practiceFeedback === 'wrong' && <div className="button-row"><button className="secondary compact" onClick={retryOpeningMove}>Try again</button><button className="ghost compact" onClick={showExpectedMove}>Show move and idea</button></div>}{['correct', 'retry-correct', 'revealed'].includes(practiceFeedback) && <div className="opening-review-result"><strong>{practiceFeedback === 'correct' ? `Next review in ${openingIntervalLabel(OPENING_INTERVALS[Math.min(Number(dueForCurrent?.stage || 0), OPENING_INTERVALS.length - 1)])}` : 'This move is scheduled again in 4 hours'}</strong><button className="primary compact" onClick={nextPracticeMove}>{dueMode ? 'Next due position' : step >= selected.moves.length - 1 ? 'Finish practice' : 'Continue line'}</button></div>}{practiceFeedback !== 'wrong' && !['correct', 'retry-correct', 'revealed'].includes(practiceFeedback) && <p className="opening-due-note">{dueForCurrent ? `Last reviewed ${new Date(dueForCurrent.lastReviewed).toLocaleDateString()} · ${dueForCurrent.successes} first-try recall${dueForCurrent.successes === 1 ? '' : 's'} · ${dueForCurrent.lapses} lapse${dueForCurrent.lapses === 1 ? '' : 's'}` : 'New decision: answer correctly to schedule the first review.'}</p>}</div></div>}
        {sessionComplete && <div className="opening-session-complete"><span className="eyebrow">Session complete</span><h3>Good work. Your next reviews are scheduled.</h3><p>Come back when a move is due. Difficult decisions return sooner than moves you recalled easily.</p><button className="primary compact" onClick={() => { setTrainerMode('learn'); setPracticeStarted(false); setSessionComplete(false); setStep(0); }}>Review the lesson</button></div>}
      </section>}
      <section className="panel opening-video-shelf"><div><span className="eyebrow">Video lesson · {selected.name}</span><h3>Watch this opening</h3><p>Video links are saved locally for this study chapter. Search YouTube for a lesson or paste a specific video URL.</p></div>{youtubeVideoId(selected.videoUrl) ? <iframe src={`https://www.youtube-nocookie.com/embed/${youtubeVideoId(selected.videoUrl)}?rel=0`} title={`${selected.name} opening video`} loading="lazy" referrerPolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowFullScreen /> : <a className="secondary compact" href={youtubeSearchUrl(selected.name)} target="_blank" rel="noreferrer">Find a video for {selected.name} on YouTube ↗</a>}<div className="opening-video-editor"><label htmlFor="opening-video-url">YouTube video URL</label><div><input id="opening-video-url" type="url" value={videoUrl} onChange={(event) => { setVideoUrl(event.target.value); setVideoError(''); }} placeholder="https://www.youtube.com/watch?v=…" /><button className="secondary compact" type="button" onClick={saveOpeningVideo}>Save video</button></div>{videoError && <small role="alert">{videoError}</small>}</div></section>
    </> : <>
      <section className="panel opening-library-tools"><div className="opening-search"><label htmlFor="opening-search">Find a line to study</label><input id="opening-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search Italian, Sicilian, London…" /></div><div className="opening-progress-summary"><div><strong>{dueCards.length}</strong><span>due now</span></div><div><strong>{learnedCount}</strong><span>moves learned</span></div><div><strong>{masteredCount}</strong><span>recalled 3+ times</span></div>{dueCards.length > 0 && <button className="primary compact" onClick={startDueReviews}>Review due moves</button>}</div></section>
      <section className="panel lichess-study-panel"><div className="opening-section-heading"><div><span className="eyebrow">Lichess study library</span><h3>Learn from annotated human games</h3><p>Browse your own or another player’s public studies. Imported chapters, notes, and video links are kept in this browser.</p></div></div><div className="lichess-study-controls"><label>Study author’s Lichess username<input value={studyUsername} onChange={(event) => setStudyUsername(event.target.value)} placeholder="e.g. DrNykterstein" /></label><button className="secondary compact" type="button" onClick={loadLichessStudies} disabled={studyLoading}>{studyLoading ? 'Loading studies…' : 'Browse studies'}</button><button className="primary compact" type="button" onClick={importAllStudies} disabled={!lichessStudies.length || Boolean(importingStudy)}>Import all listed studies</button></div><div className="lichess-study-controls"><label>Public Lichess study URL or ID<input value={studyLink} onChange={(event) => setStudyLink(event.target.value)} placeholder="https://lichess.org/study/…" /></label><button className="secondary compact" type="button" onClick={importPublicStudy} disabled={Boolean(importingStudy)}>Import study URL</button></div>{studyError && <p className="error" role="alert">{studyError}</p>}{studyNotice && <p className="local-save-status" role="status">{studyNotice}</p>}{lichessStudies.length > 0 && <div className="lichess-study-list">{lichessStudies.map((study) => { const imported = importedOpenings.some((line) => line.lichessStudyId === study.id); const owner = typeof study.owner === 'string' ? study.owner : study.owner?.name || study.owner?.username; return <article key={study.id}><div><strong>{study.name}</strong><small>{owner ? `Study by ${owner}` : 'Lichess study'}{study.updatedAt ? ` · Updated ${new Date(study.updatedAt).toLocaleDateString()}` : ''}</small></div><button className={imported ? 'secondary compact' : 'primary compact'} type="button" onClick={() => importLichessStudy(study)} disabled={Boolean(importingStudy)}>{importingStudy === study.id ? 'Importing…' : imported ? 'Update local copy' : 'Import study'}</button></article>; })}</div>}</section>
      <section className="opening-library-section"><div className="opening-section-heading"><div><span className="eyebrow">Your Lichess repertoire · saved locally</span><h3>Choose a study chapter</h3></div><span>{filteredImportedOpenings.length} / {importedOpenings.length} chapters</span></div>{filteredImportedOpenings.length ? <div className="opening-grid">{filteredImportedOpenings.map((line) => <article className="panel opening-card imported-opening-card" key={line.id}><span className="eyebrow">{line.variation}</span><h3>{line.name}</h3><p>{line.moves.map((move) => move.move).join(' ')}</p><small className="opening-annotation-count">{line.moves.filter((move) => move.explanation).length} study annotations · {line.lichessStudyOwner ? `study by ${line.lichessStudyOwner}` : 'Lichess contributors'} · {youtubeVideoId(line.videoUrl) ? 'video attached' : 'video search available'}</small><div className="button-row"><button className="primary compact" type="button" onClick={() => openImportedLine(line)}>Study this chapter →</button><a href={line.lichessStudyUrl} target="_blank" rel="noreferrer">Source study ↗</a><a href={youtubeVideoId(line.videoUrl) ? line.videoUrl : youtubeSearchUrl(line.name)} target="_blank" rel="noreferrer">{youtubeVideoId(line.videoUrl) ? 'Watch video ↗' : 'Find video ↗'}</a><button className="ghost compact" type="button" onClick={() => setImportedOpenings((current) => current.filter((item) => item.id !== line.id))}>Remove</button></div></article>)}</div> : <div className="empty-state">{importedOpenings.length ? 'No imported chapters match that search.' : 'Import a Lichess study to start a repertoire. Only study chapters and their authored annotations appear here.'}</div>}</section>
      <section className="opening-method-card"><div><span className="eyebrow">A better way to learn</span><h3>Recall, space, and understand</h3></div><div className="opening-method-grid"><article><strong>1 · Retrieve</strong><p>Try the move on the board before you reveal the line. Recognition is easier than recall, so practice recall.</p></article><article><strong>2 · Explain</strong><p>Connect each move to a plan—center control, development, king safety, piece placement, or a pawn break.</p></article><article><strong>3 · Space reviews</strong><p>Correct first tries return later; missed moves return sooner. Each move has its own schedule saved locally.</p></article></div><div className="opening-source-links"><a href="https://support.chessable.com/en/articles/9043598-how-does-the-spaced-repetition-scheduling-work" target="_blank" rel="noreferrer">Chessable spaced repetition ↗</a><a href="https://www.chessable.com/movetrainer/" target="_blank" rel="noreferrer">Chessable MoveTrainer ↗</a><a href="https://www.chess.com/article/view/learn-chess-opening-principles" target="_blank" rel="noreferrer">Chess.com opening principles ↗</a></div></section>
      
    </>}
  </div>;
}
