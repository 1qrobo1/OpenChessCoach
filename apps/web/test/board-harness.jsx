import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Board } from '../src/components/Board.jsx';
import '../src/styles.css';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function Harness() {
  const params = new URLSearchParams(window.location.search);
  const initialFen = params.get('fen') || START_FEN;
  const initialOrientation = params.get('orientation') === 'b' ? 'b' : 'w';
  const legalTargets = (params.get('legalTargets') || '').split(',').filter(Boolean);
  const reviewType = params.get('reviewFeedback');
  const reviewFeedback = reviewType
    ? { type: reviewType, from: params.get('reviewFrom') || 'e2', to: params.get('reviewTo') || 'e4' }
    : undefined;
  const [fen, setFen] = useState(initialFen);
  const [orientation, setOrientation] = useState(initialOrientation);
  const [moves, setMoves] = useState([]);
  const [resetKey, setResetKey] = useState(0);
  const [mounted, setMounted] = useState(true);

  const handleMove = (move, nextFen) => {
    setMoves((current) => [...current, move.san]);
    setFen(nextFen);
  };
  const reset = () => {
    setMoves([]);
    setFen(initialFen);
    setResetKey((current) => current + 1);
  };

  return <main className="board-harness" style={{ width: '100%', maxWidth: '560px', padding: '24px' }}>
    <div className="board-harness-toolbar">
      <button type="button" data-testid="flip" onClick={() => setOrientation((current) => current === 'w' ? 'b' : 'w')}>Flip</button>
      <button type="button" data-testid="reset" onClick={reset}>Reset</button>
      <button type="button" data-testid="toggle-board" onClick={() => setMounted((current) => !current)}>{mounted ? 'Unmount' : 'Mount'}</button>
    </div>
    {mounted && <Board
      fen={fen}
      onMove={handleMove}
      interactive
      resetKey={resetKey}
      orientation={orientation}
      legalTargets={legalTargets}
      bestMove={params.get('bestMove') || undefined}
      reviewFeedback={reviewFeedback}
    />}
    <div className="board-harness-output" style={{ overflowWrap: 'anywhere' }}>
      <div data-testid="fen">{fen}</div>
      <div data-testid="move-list">{moves.join(' ')}</div>
      <div data-testid="orientation-value">{orientation}</div>
    </div>
  </main>;
}

createRoot(document.getElementById('board-harness-root')).render(<Harness />);
