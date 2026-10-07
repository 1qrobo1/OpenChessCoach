import { useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import { requestBotMove } from '../api/client.js';
import { START_FEN } from '../state/library.js';
import { Board } from '../components/Board.jsx';
import { Bot } from 'lucide-react';

export const BOT_PERSONAS = [
  { id: 'kid', name: 'The Kid', family: 'Froggy Family', elo: 400, tagline: 'just got back from chess club!', taunts: ['I meant to do that. Probably.', 'Wait, I saw a tactic! Did you?', 'Coach says I should stop moving my queen.'], tiltLines: ['Okay, that one was unlucky.', 'I am absolutely not tilted.', 'Can we take that move back?'] },
  { id: 'looter', name: 'The Looter', family: 'The Crew', elo: 1050, tagline: 'keep your pieces close. i keep mine closer.', taunts: ['That piece looked lonely.', 'Material is material.', 'I saw a free pawn and took it.'], tiltLines: ['I am not even looking at the clock now.', 'That was not part of the plan.', 'Fine. I will win it back.'] },
  { id: 'fan', name: 'The Fan', family: 'Froggy Family', elo: 1450, tagline: 'I watch every tournament. it has not helped.', taunts: ['I have seen this opening on stream.', 'That is definitely theory. Probably.', 'I like the look of this position.'], tiltLines: ['I know exactly how this game is going. I think.', 'The commentators would understand.', 'One bad move does not make a trend.'] },
  { id: 'captain', name: 'The Captain', family: 'The Crew', elo: 1900, tagline: 'no safe harbour on my sea.', taunts: ['You left a file unguarded.', 'I have a plan. It has several parts.', 'Let us see if you can hold this.'], tiltLines: ['The tide will turn.', 'I should have seen that coming.', 'No safe harbour for either of us.'] },
  { id: 'ghost', name: 'The Ghost Captain', family: 'The Crew', elo: 2200, tagline: 'the deep gives nothing back.', taunts: ['You will not get that chance twice.', 'A quiet move is still a threat.', 'I have been here before.'], tiltLines: ['The deep is not as quiet as I thought.', 'Interesting. I will remember that.', 'You have earned another move.'] }
];

export function SparringPage() {
  const [fen, setFen] = useState(START_FEN);
  const [persona, setPersona] = useState(BOT_PERSONAS[1]);
  const [reply, setReply] = useState(null);
  const [thinking, setThinking] = useState(false);
  const [message, setMessage] = useState('');
  const [talk, setTalk] = useState([]);
  const [tilt, setTilt] = useState(0);
  const [timelineMove, setTimelineMove] = useState(null);
  const [failedBotFen, setFailedBotFen] = useState(null);
  const position = useMemo(() => new Chess(fen), [fen]);
  const play = async (_move, nextFen) => {
    setFen(nextFen);
    setThinking(true);
    setMessage('');
    try {
      const botPosition = new Chess(nextFen);
      if (botPosition.isGameOver()) {
        setReply({ score: '—', bestMove: 'game over', move: 'game over', imperfect: false });
        setTalk((items) => [...items.slice(-5), { id: `${Date.now()}-${Math.random()}`, text: botPosition.isCheckmate() ? 'That is checkmate. I need a rematch.' : 'A draw. I will take it.', tilted: tilt > 0 }]);
        return;
      }
      const data = await requestBotMove({ fen: nextFen, personaId: persona.id, tilt });
      const botColor = botPosition.turn();
      const botScore = Number(data.rawCp || 0) * (botColor === 'w' ? 1 : -1);
      const nextTilt = botScore < -250 ? Math.min(5, tilt + 1) : Math.max(0, tilt - 1);
      setTilt(nextTilt);
      setReply({ score: data.score, bestMove: data.bestMove, move: data.move?.san, imperfect: data.imperfect });
      setTimelineMove(data.move?.from && data.move?.to ? { id: `${Date.now()}-${data.move.uci}`, from: data.move.from, to: data.move.to } : null);
      setFen(data.fen);
      const lines = nextTilt ? persona.tiltLines : persona.taunts;
      const voice = lines[Math.floor(Math.random() * lines.length)];
      setTalk((items) => [...items.slice(-5), { id: `${Date.now()}-${Math.random()}`, text: voice, tilted: nextTilt > 0 }]);
    } catch (error) { setReply(null); setFailedBotFen(nextFen); setMessage(`Your move was played, but ${persona.name}'s reply failed: ${error.message}`); } finally { setThinking(false); }
  };
  const retryBotMove = async () => {
    if (!failedBotFen || thinking) return;
    const retryFen = failedBotFen;
    setThinking(true); setMessage('');
    try {
      const botPosition = new Chess(retryFen);
      const data = await requestBotMove({ fen: retryFen, personaId: persona.id, tilt });
      const botColor = botPosition.turn();
      const botScore = Number(data.rawCp || 0) * (botColor === 'w' ? 1 : -1);
      const nextTilt = botScore < -250 ? Math.min(5, tilt + 1) : Math.max(0, tilt - 1);
      setTilt(nextTilt);
      setReply({ score: data.score, bestMove: data.bestMove, move: data.move?.san, imperfect: data.imperfect });
      setTimelineMove(data.move?.from && data.move?.to ? { id: `${Date.now()}-${data.move.uci}`, from: data.move.from, to: data.move.to } : null);
      setFen(data.fen);
      setFailedBotFen(null);
      const lines = nextTilt ? persona.tiltLines : persona.taunts;
      const voice = lines[Math.floor(Math.random() * lines.length)];
      setTalk((items) => [...items.slice(-5), { id: `${Date.now()}-${Math.random()}`, text: voice, tilted: nextTilt > 0 }]);
    } catch (error) {
      setMessage(`Your move is still on the board, but ${persona.name}'s reply failed: ${error.message}`);
    } finally { setThinking(false); }
  };
  const choosePersona = (next) => {
    setPersona(next); setFen(START_FEN); setTimelineMove(null); setReply(null); setFailedBotFen(null); setMessage(''); setTalk([]); setTilt(0);
  };
  const reset = () => { setFen(START_FEN); setTimelineMove(null); setReply(null); setFailedBotFen(null); setMessage(''); setTalk([]); setTilt(0); };
  const gameOver = position.isGameOver();
  return <div className="page"><section className="hero"><div><span className="eyebrow">OpenCoach · Sparring</span><h2>Play an opponent with a personality.</h2><p>Choose a character. Each has a target rating, their own chatter, and a small chance of playing an imperfect legal move. Bot strength is simulated with Stockfish depth and move variation.</p></div><Bot size={40} /></section><section className="bot-roster">{BOT_PERSONAS.map((bot) => <button className={`panel bot-card ${persona.id === bot.id ? 'active' : ''}`} key={bot.id} onClick={() => choosePersona(bot)} disabled={thinking}><span className="eyebrow">{bot.family}</span><strong>{bot.name}</strong><span className="bot-elo">elo {bot.elo}</span><p>{bot.tagline}</p></button>)}</section><section className="panel sparring-layout"><div className="sparring-board"><Board fen={fen} timelineMove={timelineMove} onMove={thinking || gameOver || failedBotFen ? undefined : play} /></div><div className="sparring-controls"><div className="bot-status"><strong>{persona.name}</strong><span>{thinking ? 'thinking…' : gameOver ? 'game over' : tilt ? `tilting · ${tilt}/5` : `rating ${persona.elo}`}</span></div>{thinking && <div className="engine-thinking">{persona.name} is thinking…</div>}{reply && <div className="engine-detail"><div><span>Position score</span><strong>{reply.score}</strong></div><div><span>{persona.name} played · engine top choice</span><strong>{reply.move} · {reply.imperfect ? 'different from top line' : reply.bestMove}</strong></div></div>}{talk.length > 0 && <div className="bot-chat" aria-live="polite">{talk.map((line) => <div className={line.tilted ? 'bot-line tilted' : 'bot-line'} key={line.id}><strong>{persona.name}</strong><span>{line.text}</span></div>)}</div>}{failedBotFen ? <div className="sparring-recovery"><p className="error" role="alert">{message}</p><button className="secondary compact" onClick={retryBotMove} disabled={thinking}>{thinking ? 'Retrying bot reply…' : 'Retry bot reply'}</button></div> : message && <div className="error" role="alert">{message}</div>}{!reply && !thinking && !failedBotFen && <p>Make the first move to start a game with {persona.name}.</p>}{gameOver && <div className="success">{position.isCheckmate() ? 'Checkmate.' : 'Draw.'} {persona.name} {tilt ? 'is blaming the tide.' : 'has something to say about that.'}</div>}<button className="secondary compact" onClick={reset} disabled={thinking}>New game</button></div></section></div>;
}
