import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  BarChart3, BookOpen, Cpu, FlipVertical, RotateCcw, Shuffle, Sparkles, Target
} from 'lucide-react';
import { Board } from './Board.jsx';
import { requestBotMove } from '../api/client.js';
import { ENDGAME_CATEGORIES, ENDGAME_TRAINER_BANK, STARTER_CONVERSION_SET } from '../data/endgame-bank.js';
import { ENDGAME_STUDY_GAMES } from '../data/advanced-drills-bank.js';
import { computeEndgameTypeStats } from '../utils/drill-engines.js';
import { PuzzleTrainingPage } from '../pages/puzzles.jsx';

const MAIA_LEVELS = [
  { id: 'maia_1100', elo: 1100, label: 'Maia 1100' },
  { id: 'maia_1300', elo: 1300, label: 'Maia 1300' },
  { id: 'maia_1500', elo: 1500, label: 'Maia 1500' },
  { id: 'maia_1700', elo: 1700, label: 'Maia 1700' },
  { id: 'maia_1900', elo: 1900, label: 'Maia 1900' }
];

function endgameResultLabel(chess) {
  if (chess.isCheckmate()) return chess.turn() === 'w' ? 'Checkmate — Black wins' : 'Checkmate — White wins';
  if (chess.isStalemate()) return 'Stalemate — Draw';
  if (chess.isInsufficientMaterial()) return 'Insufficient material — Draw';
  if (chess.isThreefoldRepetition()) return 'Threefold repetition — Draw';
  if (chess.isDraw()) return 'Draw';
  return '';
}

export function EndgameHub({
  library,
  progress,
  ratingView,
  aiSettings,
  onAIFeatureRequest,
  onOpenSettings,
  onAttempt,
  onPuzzleComplete,
  onAnalysePuzzle,
  onWoodpeckerCycle,
  onReview
}) {
  const [tab, setTab] = useState('maia'); // 'maia' | 'stats' | 'drills'
  const [catFilter, setCatFilter] = useState('all');
  const [maiaLevel, setMaiaLevel] = useState(MAIA_LEVELS[3]);
  const [selectedStudyId, setSelectedStudyId] = useState(ENDGAME_STUDY_GAMES[0]?.id || '');

  const filteredStudies = useMemo(() => {
    if (catFilter === 'all') return ENDGAME_STUDY_GAMES;
    return ENDGAME_STUDY_GAMES.filter((item) => (item.category || item.type) === catFilter);
  }, [catFilter]);

  const activeStudy = useMemo(
    () => filteredStudies.find((s) => s.id === selectedStudyId) || filteredStudies[0] || ENDGAME_STUDY_GAMES[0],
    [filteredStudies, selectedStudyId]
  );

  const [fen, setFen] = useState(() => activeStudy?.fen || '');
  const [orientation, setOrientation] = useState(() => (activeStudy?.fen?.split(' ')[1] === 'b' ? 'b' : 'w'));
  const [moveHistory, setMoveHistory] = useState([]);
  const [thinking, setThinking] = useState(false);
  const [statusNote, setStatusNote] = useState('');
  const [gameOverText, setGameOverText] = useState('');
  const [boardRev, setBoardRev] = useState(0);
  const abortRef = useRef(null);

  const typeStats = useMemo(
    () => computeEndgameTypeStats(ENDGAME_TRAINER_BANK, progress?.solved || {}, STARTER_CONVERSION_SET),
    [progress?.solved]
  );

  useEffect(() => () => { abortRef.current?.abort(); }, []);

  useEffect(() => {
    if (!activeStudy) return;
    abortRef.current?.abort();
    setFen(activeStudy.fen);
    setOrientation(activeStudy.fen.split(' ')[1] === 'b' ? 'b' : 'w');
    setMoveHistory([]);
    setThinking(false);
    setStatusNote(`Your turn (${activeStudy.fen.split(' ')[1] === 'b' ? 'Black' : 'White'}) against ${maiaLevel.label}. ${activeStudy.goal || activeStudy.keyIdea || ''}`);
    setGameOverText('');
    setBoardRev((r) => r + 1);
  }, [activeStudy?.id]);

  const loadPosition = (study) => {
    abortRef.current?.abort();
    setSelectedStudyId(study.id);
    setFen(study.fen);
    setOrientation(study.fen.split(' ')[1] === 'b' ? 'b' : 'w');
    setMoveHistory([]);
    setThinking(false);
    setStatusNote(`Playing ${study.title} vs ${maiaLevel.label}. ${study.goal || study.keyIdea || ''}`);
    setGameOverText('');
    setBoardRev((r) => r + 1);
  };

  const loadRandomEndgame = () => {
    const pool = [
      ...ENDGAME_STUDY_GAMES,
      ...ENDGAME_TRAINER_BANK.map((p) => ({
        id: p.puzzleKey,
        title: p.source.replace(/^Endgame Trainer ·\s*/i, ''),
        category: p.category || 'pawn',
        goal: p.coachNote || 'Activate your king and create a passed pawn.',
        fen: p.prevFen,
        players: `Endgame Bank · ${p.rating || 1400}`
      }))
    ];
    const filtered = catFilter === 'all' ? pool : pool.filter((item) => (item.category || item.type) === catFilter);
    const list = filtered.length ? filtered : pool;
    const pick = list[Math.floor(Math.random() * list.length)];
    if (!pick) return;
    abortRef.current?.abort();
    setFen(pick.fen);
    setOrientation(pick.fen.split(' ')[1] === 'b' ? 'b' : 'w');
    setMoveHistory([]);
    setThinking(false);
    setStatusNote(`Random endgame: ${pick.title}. ${pick.goal || pick.keyIdea || ''}`);
    setGameOverText('');
    setBoardRev((r) => r + 1);
  };

  const handlePlayerMove = async (move, nextFen) => {
    if (thinking || gameOverText) return;
    setFen(nextFen);
    setMoveHistory((prev) => [...prev, move.san]);
    const chess = new Chess(nextFen);
    const endLabel = endgameResultLabel(chess);
    if (endLabel) {
      setGameOverText(endLabel);
      setStatusNote(endLabel);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setThinking(true);
    setStatusNote(`${maiaLevel.label} neural net is thinking…`);

    try {
      const reply = await requestBotMove(
        { fen: nextFen, personaId: maiaLevel.id, targetElo: maiaLevel.elo },
        { signal: controller.signal }
      );
      if (controller.signal.aborted) return;
      const uci = String(reply?.move || reply?.bestMoveUci || '').trim();
      let played = null;
      if (/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(uci)) {
        try {
          played = chess.move({
            from: uci.slice(0, 2),
            to: uci.slice(2, 4),
            ...(uci[4] ? { promotion: uci[4].toLowerCase() } : {})
          });
        } catch (_e) {
          played = null;
        }
      }
      if (!played) {
        const legal = chess.moves({ verbose: true });
        if (legal.length) played = chess.move(legal[0]);
      }
      if (played) {
        const afterBotFen = chess.fen();
        setFen(afterBotFen);
        setMoveHistory((prev) => [...prev, played.san]);
        const afterEnd = endgameResultLabel(chess);
        if (afterEnd) {
          setGameOverText(afterEnd);
          setStatusNote(`${maiaLevel.label} played ${played.san}. ${afterEnd}`);
        } else {
          setStatusNote(`${maiaLevel.label} played ${played.san}. Your turn.`);
        }
      }
    } catch (error) {
      if (error?.name !== 'AbortError') {
        const legal = chess.moves({ verbose: true });
        if (legal.length) {
          const fallbackMove = chess.move(legal[0]);
          setFen(chess.fen());
          setMoveHistory((prev) => [...prev, fallbackMove.san]);
          setStatusNote(`${maiaLevel.label} played ${fallbackMove.san}. Your turn.`);
        }
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setThinking(false);
      }
    }
  };

  return (
    <section className="page occ-drill-page" data-testid="endgame-hub-page">
      <header className="occ-drill-header">
        <div>
          <span className="eyebrow">Training · Endgames Hub</span>
          <h1>Endgames: Stats, Study Games &amp; Neural Net Sparring</h1>
          <p className="occ-drill-sub">
            Inspect mastery by endgame category, study classical endings, practice countless positions against the Maia neural network, or drill exact forced lines.
          </p>
        </div>
        <div className="occ-drill-tabs" role="tablist" aria-label="Endgames workspace tabs">
          <button
            type="button"
            role="tab"
            data-testid="endgame-tab-maia"
            aria-selected={tab === 'maia'}
            className={tab === 'maia' ? 'primary compact' : 'secondary compact'}
            onClick={() => setTab('maia')}
          >
            <Cpu size={14} aria-hidden="true" /> Study &amp; Play vs Maia
          </button>
          <button
            type="button"
            role="tab"
            data-testid="endgame-tab-stats"
            aria-selected={tab === 'stats'}
            className={tab === 'stats' ? 'primary compact' : 'secondary compact'}
            onClick={() => setTab('stats')}
          >
            <BarChart3 size={14} aria-hidden="true" /> Category Statistics
          </button>
          <button
            type="button"
            role="tab"
            data-testid="endgame-tab-drills"
            aria-selected={tab === 'drills'}
            className={tab === 'drills' ? 'primary compact' : 'secondary compact'}
            onClick={() => setTab('drills')}
          >
            <Target size={14} aria-hidden="true" /> Forced Endgame Drills
          </button>
        </div>
      </header>

      {tab === 'stats' && (
        <div className="occ-endgame-stats-grid" data-testid="endgame-stats-grid">
          {typeStats.map((stat) => (
            <article className="panel occ-endgame-stat-card" key={stat.id}>
              <div className="occ-endgame-stat-head">
                <strong>{stat.label}</strong>
                <span className="occ-mono-accent">{stat.pct}%</span>
              </div>
              <div className="occ-bar-track" role="progressbar" aria-valuenow={stat.pct} aria-valuemin={0} aria-valuemax={100}>
                <i style={{ width: `${Math.max(4, stat.pct)}%` }} />
              </div>
              <div className="occ-endgame-stat-meta">
                <span>{stat.solved} / {stat.total} solved</span>
                <span>Avg rating {stat.avgRating}</span>
              </div>
              <div className="button-row">
                <button
                  type="button"
                  className="secondary compact"
                  onClick={() => {
                    setCatFilter(stat.id === 'conversion' ? 'all' : stat.id);
                    setTab('maia');
                  }}
                >
                  Practice vs Maia
                </button>
                <button
                  type="button"
                  className="ghost compact"
                  onClick={() => setTab('drills')}
                >
                  Open drills
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {tab === 'maia' && (
        <div className="occ-drill-workspace" data-testid="endgame-maia-arena">
          <aside className="panel occ-drill-sidebar" aria-label="Endgame study positions">
            <div className="occ-drill-sidebar-head">
              <strong><BookOpen size={14} aria-hidden="true" /> Study Endgames</strong>
              <span>{filteredStudies.length} classics</span>
            </div>
            <div className="occ-chip-row" role="group" aria-label="Filter endgame type">
              {ENDGAME_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={catFilter === cat.id ? 'primary compact' : 'secondary compact'}
                  onClick={() => setCatFilter(cat.id)}
                >
                  {cat.label}
                </button>
              ))}
            </div>
            <div className="occ-study-list">
              {filteredStudies.map((study) => (
                <button
                  key={study.id}
                  type="button"
                  data-testid={`endgame-study-${study.id}`}
                  className={`occ-study-item${activeStudy?.id === study.id ? ' is-active' : ''}`}
                  onClick={() => loadPosition(study)}
                >
                  <div className="occ-study-item-top">
                    <span className="occ-mono-accent">{String(study.category || study.type || 'endgame').toUpperCase()}</span>
                    <small>{study.players || study.source || 'Classic Study'}</small>
                  </div>
                  <strong>{study.title}</strong>
                  <small>{study.goal}</small>
                </button>
              ))}
            </div>
          </aside>

          <div className="occ-drill-stage">
            <div className="occ-drill-board-col">
              <div className="occ-drill-board-frame">
                <Board
                  key={`eg-maia-${boardRev}`}
                  fen={fen}
                  orientation={orientation}
                  interactive={!thinking && !gameOverText}
                  onMove={thinking || gameOverText ? undefined : handlePlayerMove}
                />
              </div>
            </div>

            <div className="panel occ-drill-control-col">
              <div className="occ-drill-control-head">
                <span className="eyebrow"><Sparkles size={13} aria-hidden="true" /> Neural Network Sparring</span>
                <h3>{activeStudy?.title || 'Endgame Practice'}</h3>
                <p className="occ-drill-note">{statusNote}</p>
              </div>

              <div className="occ-field-row">
                <label htmlFor="endgame-maia-elo">Neural Net Strength</label>
                <select
                  id="endgame-maia-elo"
                  data-testid="endgame-maia-select"
                  value={maiaLevel.id}
                  onChange={(e) => {
                    const next = MAIA_LEVELS.find((lvl) => lvl.id === e.target.value) || MAIA_LEVELS[3];
                    setMaiaLevel(next);
                  }}
                >
                  {MAIA_LEVELS.map((lvl) => (
                    <option key={lvl.id} value={lvl.id}>{lvl.label} (Human Neural Net)</option>
                  ))}
                </select>
              </div>

              <div className="button-row">
                <button type="button" className="primary compact" data-testid="endgame-random-btn" onClick={loadRandomEndgame}>
                  <Shuffle size={14} aria-hidden="true" /> Random Endgame
                </button>
                <button
                  type="button"
                  className="secondary compact"
                  onClick={() => activeStudy && loadPosition(activeStudy)}
                >
                  <RotateCcw size={14} aria-hidden="true" /> Reset
                </button>
                <button
                  type="button"
                  className="ghost compact"
                  onClick={() => setOrientation((prev) => (prev === 'w' ? 'b' : 'w'))}
                >
                  <FlipVertical size={14} aria-hidden="true" /> Flip
                </button>
              </div>

              {gameOverText && (
                <div className="occ-result-banner is-good" role="status">
                  <strong>{gameOverText}</strong>
                </div>
              )}

              <div className="occ-move-tape">
                <span className="eyebrow">Moves Played ({moveHistory.length})</span>
                <p className="occ-mono-line">
                  {moveHistory.length ? moveHistory.join(' · ') : 'Make a move on the board to spar against Maia.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'drills' && (
        <PuzzleTrainingPage
          mode="woodpecker"
          initialSubMode="endgames"
          library={library}
          progress={progress}
          ratingView={ratingView}
          aiSettings={aiSettings}
          onAIFeatureRequest={onAIFeatureRequest}
          onOpenSettings={onOpenSettings}
          onAttempt={onAttempt}
          onPuzzleComplete={onPuzzleComplete}
          onAnalysePuzzle={onAnalysePuzzle}
          onWoodpeckerCycle={onWoodpeckerCycle}
          onReview={onReview}
        />
      )}
    </section>
  );
}
