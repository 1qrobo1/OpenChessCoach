import { useEffect, useMemo, useRef, useState } from 'react';
import { askCoach, listOllamaModels } from '../api/client.js';
import { readAnalysisDepth, readCoachConfig, saveAnalysisDepth, saveCoachConfig } from '../state/library.js';
import { INTERACTION_PREFERENCES_KEY, readInteractionPreferences } from '../state/appearance.js';
import { requestLichessApi } from '../state/openings.js';
import { Bot, Settings } from 'lucide-react';

export function SettingsPage({ aiSettings, setAISettings }) {
  const [depth, setDepth] = useState(() => readAnalysisDepth());
  const [lichessToken, setLichessToken] = useState(() => localStorage.getItem('openchesscoach.lichessToken') || '');
  const [lichessUsername, setLichessUsername] = useState(() => localStorage.getItem('openchesscoach.lichessUsername') || '');
  const [lichessStatus, setLichessStatus] = useState('');
  const [lichessStatusError, setLichessStatusError] = useState(false);
  const [checkingLichess, setCheckingLichess] = useState(false);
  const [coach, setCoach] = useState(readCoachConfig);
  const [saved, setSaved] = useState(false);
  const [ollamaModels, setOllamaModels] = useState([]);
  const [ollamaStatus, setOllamaStatus] = useState('');
  const [refreshModels, setRefreshModels] = useState(0);
  const [interactionPreferences, setInteractionPreferences] = useState(readInteractionPreferences);
  useEffect(() => {
    try { localStorage.setItem(INTERACTION_PREFERENCES_KEY, JSON.stringify(interactionPreferences)); } catch (_error) { /* Keep the current session preference active if storage is unavailable. */ }
  }, [interactionPreferences]);
  const updateInteractionPreference = (key, value) => setInteractionPreferences((current) => ({ ...current, [key]: value }));
  useEffect(() => {
    if (!aiSettings.enabled || !Object.values(aiSettings.features).some(Boolean)) { setOllamaStatus('AI features are off'); return undefined; }
    if (coach.provider !== 'ollama') { setOllamaStatus(''); return undefined; }
    const controller = new AbortController();
    setOllamaStatus('Detecting Ollama models…');
    const timer = setTimeout(async () => {
      try {
        const data = await listOllamaModels(coach.baseUrl, { signal: controller.signal });
        setOllamaModels(data.models || []);
        setOllamaStatus(data.models?.length ? `${data.models.length} model${data.models.length === 1 ? '' : 's'} detected` : 'No models found. Pull a model in Ollama, then refresh.');
      } catch (error) {
        if (error.name !== 'AbortError') { setOllamaModels([]); setOllamaStatus(error.message); }
      }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [coach.provider, coach.baseUrl, refreshModels, aiSettings.enabled, aiSettings.features]);
  const save = () => {
    saveAnalysisDepth(depth);
    saveCoachConfig(coach);
    setSaved(true);
  };
  const updateProvider = (provider) => {
    setSaved(false);
    setCoach((current) => ({
      ...current,
      provider,
      model: provider === 'ollama' ? 'llama3.2' : provider === 'cloud' ? 'gpt-4o-mini' : current.model,
      baseUrl: provider === 'ollama' ? 'http://127.0.0.1:11434' : provider === 'cloud' ? 'https://api.openai.com/v1' : current.baseUrl
    }));
  };
  const connectLichessToken = async () => {
    const token = lichessToken.trim();
    if (!token) { setLichessStatusError(true); setLichessStatus('Paste a Lichess token to connect.'); return; }
    setCheckingLichess(true); setLichessStatusError(false); setLichessStatus('Checking token with Lichess…');
    try {
      const response = await requestLichessApi('/api/account', token, 'application/json');
      const account = await response.json();
      if (!account.username) throw new Error('Lichess did not return an account username.');
      localStorage.setItem('openchesscoach.lichessToken', token);
      localStorage.setItem('openchesscoach.lichessUsername', account.username);
      setLichessUsername(account.username); setLichessStatusError(false); setLichessStatus(`Connected as ${account.username}.`);
    } catch (error) { setLichessStatusError(true); setLichessStatus(error.message || 'Could not verify this Lichess token.'); }
    finally { setCheckingLichess(false); }
  };
  const removeLichessToken = () => {
    localStorage.removeItem('openchesscoach.lichessToken');
    localStorage.removeItem('openchesscoach.lichessUsername');
    setLichessToken(''); setLichessUsername(''); setLichessStatusError(false); setLichessStatus('Lichess token removed from this browser.');
  };
  const updateAIEnabled = (enabled) => setAISettings((current) => ({ ...current, setupComplete: true, enabled }));
  const updateAIFeature = (feature, enabled) => setAISettings((current) => ({
    ...current,
    setupComplete: true,
    features: { ...current.features, [feature]: enabled }
  }));
  return <div className="page"><section className="hero"><div><span className="eyebrow">Workspace settings</span><h2>Control your review and coach defaults.</h2><p>OpenCoach is optional. Its privacy, provider, and feature choices are stored in this browser.</p></div><Settings size={40} /></section><section className="panel settings-form"><label>Default engine depth<input type="number" min="4" max="30" value={depth} onChange={(event) => { setSaved(false); setDepth(event.target.value); }} /></label><div className="settings-divider" /><div className="settings-subsection"><div><span className="eyebrow">Optional · browser-to-Lichess connection</span><h3>Lichess opening suggestions and study import</h3><p className="settings-note">Your token is stored only in this browser and sent directly to Lichess, never through the OpenChessCoach API. Opening Explorer works with a token that has no scopes; importing your studies requires only <strong>study:read</strong>. Do not grant write permissions.</p></div><label>Lichess personal access token<input type="password" autoComplete="off" value={lichessToken} onChange={(event) => { setLichessStatus(''); setLichessStatusError(false); setLichessToken(event.target.value); }} placeholder="Paste Lichess token" /></label><div className="button-row"><button className="secondary compact" type="button" onClick={connectLichessToken} disabled={checkingLichess}>{checkingLichess ? 'Checking…' : 'Verify and connect'}</button>{lichessUsername && <button className="ghost compact" type="button" onClick={removeLichessToken}>Disconnect {lichessUsername}</button>}<a href="https://lichess.org/account/oauth/token" target="_blank" rel="noreferrer">Create or manage a token ↗</a>{lichessStatus && <span className={`local-save-status ${lichessStatusError ? 'lichess-status-error' : ''}`} role={lichessStatusError ? 'alert' : 'status'}>{lichessStatus}</span>}</div></div><div className="settings-divider" /><section className="settings-subsection"><div><span className="eyebrow">Optional · local interaction feedback</span><h3>Chess feedback</h3><p className="settings-note">Move and puzzle sounds are synthesized in your browser. Haptics are used only where the device supports vibration.</p></div><div className="ai-feature-list feedback-options"><label className="ai-switch"><span><strong>Move and puzzle sounds</strong><small>Play distinct tones for moves, captures, checks, and puzzle results.</small></span><input type="checkbox" role="switch" checked={interactionPreferences.sounds} onChange={(event) => updateInteractionPreference('sounds', event.target.checked)} /><i aria-hidden="true" /></label><label className="ai-switch"><span><strong>Haptic feedback</strong><small>Use brief vibration for moves and puzzle results on supported devices.</small></span><input type="checkbox" role="switch" checked={interactionPreferences.haptics} onChange={(event) => updateInteractionPreference('haptics', event.target.checked)} /><i aria-hidden="true" /></label></div></section><div className="settings-divider" /><div className="ai-settings-heading"><div><span className="eyebrow">Optional generative features</span><h3>OpenCoach AI</h3><p>Turn off the master switch to stop all OpenCoach requests. Stockfish analysis and sparring bots remain local and are not affected.</p></div><label className="ai-switch master-ai-switch"><span>Enable OpenCoach</span><input type="checkbox" role="switch" checked={aiSettings.enabled} onChange={(event) => updateAIEnabled(event.target.checked)} /><i aria-hidden="true" /></label></div>{aiSettings.enabled && <div className="ai-feature-list"><label className="ai-switch"><span><strong>Coach chat</strong><small>Ask about your reviewed games and training priorities.</small></span><input type="checkbox" role="switch" checked={aiSettings.features.coachChat} onChange={(event) => updateAIFeature('coachChat', event.target.checked)} /><i aria-hidden="true" /></label><label className="ai-switch"><span><strong>Puzzle hints</strong><small>Request a limited clue without revealing the solution.</small></span><input type="checkbox" role="switch" checked={aiSettings.features.puzzleHints} onChange={(event) => updateAIFeature('puzzleHints', event.target.checked)} /><i aria-hidden="true" /></label><label className="ai-switch"><span><strong>Puzzle explanations</strong><small>Get an explanation after solving a position.</small></span><input type="checkbox" role="switch" checked={aiSettings.features.puzzleExplanations} onChange={(event) => updateAIFeature('puzzleExplanations', event.target.checked)} /><i aria-hidden="true" /></label></div>}{!aiSettings.enabled && <p className="settings-note ai-disabled-note">OpenCoach is off. No chat, hint, or explanation requests will be sent. Turn it on to choose individual features and a provider.</p>}{aiSettings.enabled && <><div className="settings-divider" /><h3>OpenCoach provider</h3><label>Provider<select value={coach.provider} onChange={(event) => updateProvider(event.target.value)}><option value="local">Built-in local coach</option><option value="ollama">Ollama (local model)</option><option value="cloud">Cloud API (OpenAI-compatible)</option></select></label>{coach.provider !== 'local' && <><label>{coach.provider === 'ollama' ? 'Ollama URL' : 'API base URL'}<input value={coach.baseUrl} onChange={(event) => { setSaved(false); setCoach((current) => ({ ...current, baseUrl: event.target.value })); }} placeholder={coach.provider === 'ollama' ? 'http://127.0.0.1:11434' : 'https://api.openai.com/v1'} /></label>{coach.provider === 'ollama' ? <div className="ollama-model-picker"><label>Detected Ollama model<select value={coach.model} onChange={(event) => { setSaved(false); setCoach((current) => ({ ...current, model: event.target.value })); }}><option value="" disabled>Select a model</option>{coach.model && !ollamaModels.some((model) => model.name === coach.model) && <option value={coach.model}>{coach.model} · saved selection</option>}{ollamaModels.map((model) => <option key={model.name} value={model.name}>{model.name}</option>)}</select></label><button className="secondary compact" type="button" onClick={() => setRefreshModels((value) => value + 1)}>Refresh models</button><span className="ollama-model-status" role="status">{ollamaStatus}</span></div> : <label>Model name<input value={coach.model} onChange={(event) => { setSaved(false); setCoach((current) => ({ ...current, model: event.target.value })); }} placeholder="gpt-4o-mini" /></label>}{coach.provider === 'cloud' && <label>Cloud API key<input type="password" autoComplete="off" value={coach.apiKey} onChange={(event) => { setSaved(false); setCoach((current) => ({ ...current, apiKey: event.target.value })); }} placeholder="Paste API key" /></label>}</>}<p className="settings-note">Cloud requests send the game review details needed to answer your question to your configured provider. The key stays in this browser and is forwarded only when you ask. Ollama requests stay on your configured local endpoint.</p><div className="button-row"><button className="primary compact" onClick={save}>Save settings</button>{saved && <span className="local-save-status">Settings saved in this browser</span>}</div></>}</section></div>;
}

export function CoachPage({ review, library, aiSettings, onAIFeatureRequest, onOpenSettings }) {
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [selectedGameId, setSelectedGameId] = useState('');
  const requestGeneration = useRef(0);
  useEffect(() => {
    requestGeneration.current += 1;
    setMessages([]);
    setQuestion('');
    setBusy(false);
  }, [selectedGameId]);
  const config = useMemo(readCoachConfig, []);
  const selectedGame = library?.find((item) => String(item.id) === selectedGameId);
  const activeReview = selectedGame?.review || review || library?.[0]?.review;
  const activeTitle = selectedGame?.title || (review ? `${review.headers?.White || 'White'} vs ${review.headers?.Black || 'Black'}` : library?.[0]?.title);
  const ask = async () => {
    if (!aiSettings.enabled || !aiSettings.features.coachChat || !question.trim() || busy) return;
    const prompt = question.trim(); setQuestion(''); setBusy(true);
    const generation = requestGeneration.current;
    setMessages((items) => [...items, { role: 'user', text: prompt }]);
    try {
      const data = await askCoach({ question: prompt, provider: config.provider, config, review: activeReview, history: messages.map((item) => ({ role: item.role === 'coach' ? 'assistant' : 'user', content: item.text })) });
      if (generation === requestGeneration.current) setMessages((items) => [...items, { role: 'coach', text: data.reply || 'The coach returned an empty response.' }]);
    } catch (error) { if (generation === requestGeneration.current) setMessages((items) => [...items, { role: 'coach', text: error.message }]); } finally { if (generation === requestGeneration.current) setBusy(false); }
  };
  const providerLabel = config.provider === 'ollama' ? `Ollama · ${config.model}` : config.provider === 'cloud' ? `Cloud · ${config.model}` : 'Built-in local coach';
  const coachEnabled = aiSettings.enabled && aiSettings.features.coachChat;
  const enableCoach = () => { if (!onAIFeatureRequest('coachChat') && aiSettings.setupComplete) onOpenSettings(); };
  return <div className="page"><section className="hero"><div><span className="eyebrow">OpenCoach · {providerLabel}</span><h2>Ask better questions about your games.</h2><p>{activeTitle ? `Using review evidence from ${activeTitle}.` : 'Save reviewed games to give the coach your own game evidence.'} Configure the provider in Settings.</p></div><Bot size={40} /></section><section className="panel coach-panel">{!coachEnabled ? <div className="ai-feature-disabled"><span className="eyebrow">Optional AI feature</span><h3>OpenCoach chat is turned off</h3><p>Enable OpenCoach to ask game-specific questions. You can use a built-in local reply, Ollama, or a configured cloud provider.</p><button className="primary compact" onClick={enableCoach}>{aiSettings.setupComplete ? 'Manage AI in Settings' : 'Set up OpenCoach'}</button></div> : <>{library?.length > 1 && <label className="coach-game-select">Game evidence<select value={selectedGameId} onChange={(event) => setSelectedGameId(event.target.value)}><option value="">Latest saved game</option>{library.map((item) => <option value={String(item.id)} key={item.id}>{item.title}</option>)}</select></label>}<div className="chat-log">{messages.length === 0 ? <div className="empty-state">Try “What should I work on next?”, “What was my biggest mistake?” or “Explain the opening plan.”</div> : messages.map((message, index) => <div className={`chat-message ${message.role}`} key={index}><strong>{message.role === 'user' ? 'You' : 'Coach'}</strong><span>{message.text}</span></div>)}</div><div className="chat-input"><input value={question} onChange={(event) => setQuestion(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') ask(); }} placeholder="Ask about your games…" /><button className="primary compact" onClick={ask} disabled={busy || !question.trim()}>{busy ? 'Thinking…' : 'Ask'}</button></div></>}</section></div>;
}
