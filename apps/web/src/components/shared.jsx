import { useEffect, useState } from 'react';
import { Bot, FileText, Target } from 'lucide-react';
import { fetchEngineHealth } from '../api/client.js';

export function EngineStatus({ compact = false }) {
  const [available, setAvailable] = useState(null);
  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        const data = await fetchEngineHealth();
        if (active) setAvailable(Boolean(data.ok));
      } catch (_error) { if (active) setAvailable(false); }
    };
    check();
    const interval = window.setInterval(check, 30000);
    return () => { active = false; window.clearInterval(interval); };
  }, []);
  const state = available === null ? 'checking' : available ? 'online' : 'offline';
  const label = state === 'online' ? (compact ? 'Engine ready' : 'Engine API online') : state === 'offline' ? 'Engine offline' : 'Checking engine…';
  return compact
    ? <span className={`engine-online ${state}`} role="status" aria-live="polite"><i />{label}</span>
    : <span className={`status engine-status ${state}`} role="status" aria-live="polite"><i />{label}</span>;
}

export function NavGroup({ title, items, section, onSelect, disabled = false }) {
  return <div className={`nav-group${disabled ? ' upcoming-group' : ''}`}><span className="nav-label">{title}</span>{items.map(([id, label, Icon]) => <button className={section === id ? 'nav-item active' : 'nav-item'} key={id} aria-label={disabled ? `${label} (upcoming)` : label} title={disabled ? 'Coming soon' : undefined} disabled={disabled} onClick={() => onSelect(id)}><Icon size={18} /><span>{label}</span></button>)}</div>;
}

export function LandingSection({ section, onReview }) { return <div className="page"><section className="hero"><div><span className="eyebrow">Open-source module</span><h2>{section[0].toUpperCase() + section.slice(1)} workspace.</h2><p>This clean architecture keeps chess rules, engine work, persistence, and interface state separate. Use Game Review to create the first durable analysis artifact.</p><button className="primary" onClick={onReview}>Open Game Review</button></div><Bot size={44} /></section></div>; }

export function LibraryPage({ library, loading, loadError, onOpen, onDelete }) {
  return <div className="page"><section className="hero"><div><span className="eyebrow">Local collection</span><h2>Your game library.</h2><p>Reviews are stored in this browser only. Nothing is uploaded unless you submit a PGN for engine analysis.</p></div><FileText size={40} /></section>
    <section className="panel library-list">{library.length === 0 ? loading ? <div className="empty-state" role="status">Restoring saved reviews from this browser…</div> : loadError ? <div className="empty-state"><p>Saved reviews could not be restored.</p><small>{loadError}</small></div> : <div className="empty-state">No saved reviews yet. Completed reviews are saved here automatically.</div> : library.map((item) => <div className="library-row" key={item.id}><div><strong>{item.title}</strong><span>{item.review.records.length} plies · {item.review.summaries?.w?.accuracy}% White accuracy{item.importSource ? ` · ${item.importSource === 'chesscom' ? 'Chess.com' : 'Lichess'} · ${item.username}` : ''}</span></div><div className="button-row"><button className="secondary compact" onClick={() => onOpen(item)}>Open</button><button className="ghost compact" onClick={() => onDelete(item.id)}>Delete</button></div></div>)}</section></div>;
}

export function TrainingPage({ library, onReview }) {
  const candidates = library.flatMap((item) => (item.review.records || []).filter((record) => ['blunder', 'mistake', 'miss'].includes(record.classification?.type)).map((record) => ({ ...record, title: item.title })));
  return <div className="page"><section className="hero"><div><span className="eyebrow">Practice queue</span><h2>Turn errors into habits.</h2><p>Critical moves from saved reviews become focused positions for Retry Blunders practice.</p><button className="primary" onClick={onReview}>Open latest review</button></div><Target size={40} /></section>
    <section className="panel"><div className="panel-title"><Target size={18} /> Training candidates</div>{candidates.length === 0 ? <div className="empty-state">Save a review containing mistakes or blunders to build this queue.</div> : <div className="move-list">{candidates.map((record, index) => <div className="move-row" key={`${record.title}-${record.ply}-${index}`}><span>{record.moveNumber}{record.color === 'w' ? '.' : '...'}</span><strong>{record.san}</strong><span className={`label ${record.classification.type}`}>{record.classification.type}</span><span>{record.title}</span></div>)}</div>}</section></div>;
}

export function FeaturePage({ title, description, icon: Icon }) {
  return <div className="page"><section className="hero"><div><span className="eyebrow">OpenCoach workspace</span><h2>{title}.</h2><p>{description}</p></div><Icon size={40} /></section><section className="panel empty-state">This module is connected to the shared review, board, and engine contracts. Its dedicated content model is the next isolated implementation step.</section></div>;
}
