import { useEffect, useMemo, useRef, useState } from 'react';
import { askCoach, listOllamaModels } from '../api/client.js';
import { readAnalysisDepth, readCoachConfig, saveAnalysisDepth, saveCoachConfig } from '../state/library.js';
import { readEngineMode, saveEngineMode } from '../engine/stockfish-worker-pool.js';
import { takeCoachHandoff } from '../state/coach-handoff.js';
import {
  INTERACTION_PREFERENCES_EVENT, INTERACTION_PREFERENCES_KEY,
  readInteractionPreferences, saveInteractionPreferences
} from '../state/appearance.js';
import {
  LANDSCAPE_DESKTOP_EVENT, LANDSCAPE_DESKTOP_KEY,
  readLandscapeDesktopMode, saveLandscapeDesktopMode
} from '../state/immersive-layout.js';
import { requestLichessApi } from '../state/openings.js';
import { ArrowLeft, Bot } from 'lucide-react';
import { SettingsSubnav } from '../components/settings-subnav.jsx';
import { RatingAccountsSettings } from '../components/rating-accounts.jsx';
import { SettingsDataPanel } from '../components/settings-data.jsx';
import { SettingsGroup, SettingsRow, SettingsStepper, SettingsToggle } from '../components/settings-controls.jsx';
import { SettingsNavigationPage } from './settings-navigation.jsx';
import { StyleStudioPage } from './style-studio.jsx';
import { PieceSetSettings } from '../components/piece-set-settings.jsx';
import { SyncComputeSettings } from '../components/sync-compute-settings.jsx';

const DEPTH_PRESETS = Object.freeze([
  { label: 'Fast', value: 10 },
  { label: 'Balanced', value: 14 },
  { label: 'Deep', value: 18 }
]);

export function SettingsPage({ aiSettings, setAISettings, activeSection, onSelectSection, accountSync, navigation }) {
  const [internalSection, setInternalSection] = useState('review');
  const rawSection = activeSection || internalSection;
  const normalizedSection = rawSection === 'data' ? 'accounts' : rawSection;
  const validSections = ['review', 'accounts', 'appearance', 'coach', 'navigation'];
  const currentSection = validSections.includes(normalizedSection) ? normalizedSection : 'review';
  const selectSection = (id) => {
    const resolved = id === 'data' ? 'accounts' : validSections.includes(id) ? id : 'review';
    setInternalSection(resolved);
    onSelectSection?.(resolved);
    const nextPath = `/settings/${resolved}`;
    if (window.location.pathname !== nextPath) window.history.replaceState({}, '', nextPath);
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
  };
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'auto' }); }, [activeSection]);

  const [depth, setDepth] = useState(() => readAnalysisDepth());
  const [engineMode, setEngineMode] = useState(() => readEngineMode());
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
  const [landscapeDesktopMode, setLandscapeDesktopMode] = useState(readLandscapeDesktopMode);

  useEffect(() => {
    const sync = (event) => setInteractionPreferences(event?.detail || readInteractionPreferences());
    const syncLandscape = (event) => setLandscapeDesktopMode(typeof event?.detail === 'boolean' ? event.detail : readLandscapeDesktopMode());
    const onStorage = (event) => {
      if (event.key === INTERACTION_PREFERENCES_KEY) sync();
      if (event.key === LANDSCAPE_DESKTOP_KEY) syncLandscape();
    };
    window.addEventListener(INTERACTION_PREFERENCES_EVENT, sync);
    window.addEventListener(LANDSCAPE_DESKTOP_EVENT, syncLandscape);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(INTERACTION_PREFERENCES_EVENT, sync);
      window.removeEventListener(LANDSCAPE_DESKTOP_EVENT, syncLandscape);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const updateInteractionPreference = (key, value) => setInteractionPreferences(saveInteractionPreferences({ [key]: value }));
  const updateLandscapeDesktopMode = (checked) => setLandscapeDesktopMode(saveLandscapeDesktopMode(checked));

  useEffect(() => {
    if (!aiSettings.enabled || !Object.values(aiSettings.features).some(Boolean)) { setOllamaStatus('Off'); return undefined; }
    if (coach.provider !== 'ollama') { setOllamaStatus(''); return undefined; }
    const controller = new AbortController();
    setOllamaStatus('Detecting models…');
    const timer = setTimeout(async () => {
      try {
        const data = await listOllamaModels(coach.baseUrl, { signal: controller.signal });
        setOllamaModels(data.models || []);
        setOllamaStatus(data.models?.length ? `${data.models.length} detected` : 'No models found');
      } catch (error) {
        if (error.name !== 'AbortError') { setOllamaModels([]); setOllamaStatus(error.message); }
      }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [coach.provider, coach.baseUrl, refreshModels, aiSettings.enabled, aiSettings.features]);

  const handleDepthChange = (next) => {
    setSaved(false);
    setDepth(next);
    const parsed = Number(next);
    if (Number.isInteger(parsed) && parsed >= 4 && parsed <= 30) saveAnalysisDepth(parsed);
  };

  const save = () => {
    saveAnalysisDepth(depth);
    saveCoachConfig(coach);
    setSaved(true);
  };

  const removeCloudKey = () => {
    saveCoachConfig({ ...readCoachConfig(), apiKey: '' });
    setCoach((current) => ({ ...current, apiKey: '' }));
    setSaved(true);
  };

  const supportsHaptics = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function' && (navigator.maxTouchPoints > 0 || window.matchMedia?.('(pointer: coarse)').matches);

  const updateProvider = (provider) => {
    setSaved(false);
    setCoach((current) => ({
      ...current,
      provider,
      model: provider === 'ollama' ? 'llama3.2' : provider === 'cloud' ? 'gpt-4o-mini' : current.model,
      baseUrl: provider === 'ollama' ? 'http://127.0.0.1:11434' : provider === 'cloud' ? 'https://api.openai.com/v1' : current.baseUrl
    }));
  };

  const lichessControllerRef = useRef(null);
  useEffect(() => () => {
    lichessControllerRef.current?.abort();
    lichessControllerRef.current = null;
  }, []);

  const connectLichessToken = async () => {
    const token = lichessToken.trim();
    if (!token) { setLichessStatusError(true); setLichessStatus('Paste a Lichess token to connect.'); return; }
    lichessControllerRef.current?.abort();
    const controller = new AbortController();
    lichessControllerRef.current = controller;
    setCheckingLichess(true); setLichessStatusError(false); setLichessStatus('Verifying token…');
    try {
      const response = await requestLichessApi('/api/account', token, 'application/json', controller.signal);
      const account = await response.json();
      if (controller.signal.aborted) return;
      if (!account.username) throw new Error('Could not read Lichess username.');
      localStorage.setItem('openchesscoach.lichessToken', token);
      localStorage.setItem('openchesscoach.lichessUsername', account.username);
      setLichessUsername(account.username); setLichessStatusError(false); setLichessStatus(`Connected as ${account.username}.`);
    } catch (error) {
      if (controller.signal.aborted || error?.name === 'AbortError') return;
      setLichessStatusError(true);
      setLichessStatus(error.message || 'Could not verify token.');
    } finally {
      if (lichessControllerRef.current === controller) {
        lichessControllerRef.current = null;
        setCheckingLichess(false);
      }
    }
  };

  const removeLichessToken = () => {
    localStorage.removeItem('openchesscoach.lichessToken');
    localStorage.removeItem('openchesscoach.lichessUsername');
    setLichessToken(''); setLichessUsername(''); setLichessStatusError(false); setLichessStatus('Token removed.');
  };

  const clearLichessAccountState = () => {
    try {
      localStorage.removeItem('openchesscoach.lichessToken');
      localStorage.removeItem('openchesscoach.lichessUsername');
    } catch (_error) { /* Cleared in state below. */ }
    setLichessToken(''); setLichessUsername(''); setLichessStatusError(false); setLichessStatus('');
  };

  const updateAIEnabled = (enabled) => setAISettings((current) => ({ ...current, setupComplete: true, enabled }));
  const updateAIFeature = (feature, enabled) => setAISettings((current) => ({
    ...current,
    setupComplete: true,
    features: { ...current.features, [feature]: enabled }
  }));

  if (currentSection === 'navigation') {
    return (
      <div className="settings-shell settings-page">
        <SettingsSubnav active="navigation" onSelect={selectSection} />
        <SettingsNavigationPage embedded {...navigation} />
      </div>
    );
  }

  const stylesPinned = Boolean(navigation?.layout?.pinned?.includes('styles'));
  const sectionMeta = {
    review: { title: 'Review & Engine', subtitle: 'Stockfish depth, batch review size, and account sync limits.' },
    accounts: { title: 'Accounts & Data', subtitle: 'Public profiles, sync scope, backups, and Lichess studies.' },
    appearance: { title: 'Appearance', subtitle: 'Theme, navigation shell, and board feedback.' },
    coach: { title: 'OpenCoach AI', subtitle: 'Optional chat, hints, and provider settings.' }
  }[currentSection] || { title: 'Settings', subtitle: 'Workspace preferences.' };

  return (
    <div className="settings-shell settings-page">
      <SettingsSubnav active={currentSection} onSelect={selectSection} />
      <div className="settings-main">
        <header className="settings-head">
          <h1>{sectionMeta.title}</h1>
          <p>{sectionMeta.subtitle}</p>
        </header>

        <div className="settings-stack">
          <div className={`settings-section${currentSection === 'review' ? ' is-active' : ''}`} id="settings-review">
            <SettingsGroup title="Engine">
              <SettingsRow
                title="Analysis depth"
                hint="Plies searched per move in game reviews"
                control={
                  <SettingsStepper
                    value={depth}
                    min={4}
                    max={30}
                    presets={DEPTH_PRESETS}
                    ariaLabel="Default engine depth"
                    onChange={handleDepthChange}
                  />
                }
              />
              <SettingsRow
                title="Engine runtime"
                hint="Local WebWorker keeps the UI smooth offline"
                control={
                  <select
                    className="occ-set-select"
                    data-testid="engine-runtime-select"
                    aria-label="Engine runtime"
                    value={engineMode}
                    onChange={(event) => {
                      const next = saveEngineMode(event.target.value);
                      setEngineMode(next);
                    }}
                  >
                    <option value="client">Browser WebWorker (Recommended)</option>
                    <option value="server">Server API (Local Node)</option>
                  </select>
                }
              />
            </SettingsGroup>
            {currentSection === 'review' && <SyncComputeSettings depth={depth} />}
          </div>

          <div className={`settings-section${currentSection === 'accounts' ? ' is-active' : ''}`} id="settings-accounts">
            <RatingAccountsSettings accountSync={accountSync} />
            {currentSection === 'accounts' && <SyncComputeSettings depth={depth} />}
            <SettingsDataPanel accountSync={accountSync} navigation={navigation} onClearLichess={clearLichessAccountState} />
            <SettingsGroup
              title="Lichess study token"
              action={<a href="https://lichess.org/account/oauth/token" target="_blank" rel="noopener noreferrer" className="occ-set-footnote">Create token ↗</a>}
            >
              <SettingsRow
                title="Personal access token"
                hint={lichessUsername ? `Connected as ${lichessUsername}` : 'Optional · study:read scope only'}
                stacked
                control={
                  <div className="button-row" style={{ width: '100%' }}>
                    <input
                      className="occ-set-input"
                      type="password"
                      autoComplete="off"
                      aria-label="Lichess token"
                      value={lichessToken}
                      onChange={(event) => { setLichessStatus(''); setLichessStatusError(false); setLichessToken(event.target.value); }}
                      placeholder="Paste Lichess token"
                      style={{ flex: '1 1 200px' }}
                    />
                    <button className="secondary compact" type="button" onClick={connectLichessToken} disabled={checkingLichess}>
                      {checkingLichess ? 'Checking…' : 'Connect'}
                    </button>
                    {lichessUsername && (
                      <button className="ghost compact" type="button" onClick={removeLichessToken}>Disconnect</button>
                    )}
                  </div>
                }
              />
            </SettingsGroup>
            {lichessStatus && (
              <p className={`occ-set-status-banner${lichessStatusError ? ' is-error' : ''}`} role={lichessStatusError ? 'alert' : 'status'}>
                {lichessStatus}
              </p>
            )}
          </div>

          <div className={`settings-section${currentSection === 'appearance' ? ' is-active' : ''}`} id="settings-appearance">
            <StyleStudioPage
              embedded
              onNavigate={navigation?.onNavigate}
              isStylesPinned={stylesPinned}
              onToggleStylesPin={() => navigation?.onTogglePin?.('styles')}
            />
            {currentSection === 'appearance' && <PieceSetSettings />}
            <SettingsGroup title="Display & interaction">
              <SettingsToggle
                title="Desktop mode in landscape"
                hint="Switch to the desktop side-by-side layout when rotating a phone to landscape"
                checked={landscapeDesktopMode}
                testId="landscape-desktop-toggle"
                onChange={updateLandscapeDesktopMode}
              />
              <SettingsToggle
                title="Move & puzzle sounds"
                hint="Audio cues for moves, captures, and checks"
                checked={interactionPreferences.sounds}
                onChange={(checked) => updateInteractionPreference('sounds', checked)}
              />
              {supportsHaptics && (
                <SettingsToggle
                  title="Haptic feedback"
                  hint="Subtle vibration on touch devices"
                  checked={interactionPreferences.haptics}
                  onChange={(checked) => updateInteractionPreference('haptics', checked)}
                />
              )}
              <SettingsToggle
                title="External Lichess links"
                hint="Show shortcuts to lichess.org learning tools"
                checked={interactionPreferences.externalLinks}
                testId="external-links-toggle"
                onChange={(checked) => updateInteractionPreference('externalLinks', checked)}
              />
            </SettingsGroup>
          </div>

          <div className={`settings-section${currentSection === 'coach' ? ' is-active' : ''}`} id="settings-coach">
            <SettingsGroup title="Features">
              <SettingsToggle
                title="Enable OpenCoach"
                hint="Stockfish and sparring bots always stay local"
                checked={aiSettings.enabled}
                onChange={updateAIEnabled}
              />
              {aiSettings.enabled && (
                <>
                  <SettingsToggle
                    title="Coach chat"
                    hint="Discuss reviewed games and training priorities"
                    checked={aiSettings.features.coachChat}
                    onChange={(checked) => updateAIFeature('coachChat', checked)}
                  />
                  <SettingsToggle
                    title="Puzzle hints"
                    hint="Clues without revealing the solution"
                    checked={aiSettings.features.puzzleHints}
                    onChange={(checked) => updateAIFeature('puzzleHints', checked)}
                  />
                  <SettingsToggle
                    title="Puzzle explanations"
                    hint="Short recap after solving a tactic"
                    checked={aiSettings.features.puzzleExplanations}
                    onChange={(checked) => updateAIFeature('puzzleExplanations', checked)}
                  />
                </>
              )}
            </SettingsGroup>

            {aiSettings.enabled && (
              <>
                <SettingsGroup title="Provider">
                  <SettingsRow
                    title="Coach backend"
                    hint={coach.provider === 'local' ? 'Works offline with no API key' : coach.provider === 'ollama' ? 'Runs against your local Ollama endpoint' : 'Forwarded per request; key saved locally'}
                    control={
                      <select
                        className="occ-set-select"
                        aria-label="Provider"
                        value={coach.provider}
                        onChange={(event) => updateProvider(event.target.value)}
                      >
                        <option value="local">Built-in local coach</option>
                        <option value="ollama">Ollama (local model)</option>
                        <option value="cloud">Cloud API (OpenAI-compatible)</option>
                      </select>
                    }
                  />
                  {coach.provider !== 'local' && (
                    <SettingsRow
                      title={coach.provider === 'ollama' ? 'Ollama URL' : 'API base URL'}
                      control={
                        <input
                          className="occ-set-input"
                          aria-label={coach.provider === 'ollama' ? 'Ollama URL' : 'API base URL'}
                          value={coach.baseUrl}
                          onChange={(event) => { setSaved(false); setCoach((current) => ({ ...current, baseUrl: event.target.value })); }}
                          placeholder={coach.provider === 'ollama' ? 'http://127.0.0.1:11434' : 'https://api.openai.com/v1'}
                        />
                      }
                    />
                  )}
                  {coach.provider === 'ollama' && (
                    <SettingsRow
                      title="Model"
                      hint={ollamaStatus || 'Select a pulled Ollama model'}
                      control={
                        <div className="button-row">
                          <select
                            className="occ-set-select"
                            aria-label="Detected Ollama model"
                            value={coach.model}
                            onChange={(event) => { setSaved(false); setCoach((current) => ({ ...current, model: event.target.value })); }}
                          >
                            <option value="" disabled>Select a model</option>
                            {coach.model && !ollamaModels.some((model) => model.name === coach.model) && <option value={coach.model}>{coach.model}</option>}
                            {ollamaModels.map((model) => <option key={model.name} value={model.name}>{model.name}</option>)}
                          </select>
                          <button className="secondary compact" type="button" onClick={() => setRefreshModels((value) => value + 1)}>Refresh</button>
                        </div>
                      }
                    />
                  )}
                  {coach.provider === 'cloud' && (
                    <>
                      <SettingsRow
                        title="Model name"
                        control={
                          <input
                            className="occ-set-input"
                            aria-label="Model name"
                            value={coach.model}
                            onChange={(event) => { setSaved(false); setCoach((current) => ({ ...current, model: event.target.value })); }}
                            placeholder="gpt-4o-mini"
                          />
                        }
                      />
                      <SettingsRow
                        title="Cloud API key"
                        hint={coach.apiKey ? 'Stored locally until removed' : 'Optional OpenAI-compatible key'}
                        control={
                          <div className="button-row">
                            <input
                              className="occ-set-input"
                              type="password"
                              autoComplete="off"
                              aria-label="Cloud API key"
                              value={coach.apiKey}
                              onChange={(event) => { setSaved(false); setCoach((current) => ({ ...current, apiKey: event.target.value })); }}
                              placeholder="Paste API key"
                            />
                            {coach.apiKey && (
                              <button className="ghost compact" type="button" onClick={removeCloudKey}>Remove</button>
                            )}
                          </div>
                        }
                      />
                    </>
                  )}
                </SettingsGroup>
                <div className="button-row">
                  <button className="primary compact" type="button" onClick={save}>Save settings</button>
                  {saved && <span className="occ-set-footnote" role="status">Saved in this browser</span>}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function CoachPage({ review, library, aiSettings, onAIFeatureRequest, onEnableLocalCoach, onOpenSettings, onBackToReview }) {
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [selectedGameId, setSelectedGameId] = useState('');
  const [fromReview, setFromReview] = useState(false);
  const requestGeneration = useRef(0);
  const askControllerRef = useRef(null);
  useEffect(() => () => {
    askControllerRef.current?.abort();
    askControllerRef.current = null;
  }, []);
  useEffect(() => {
    askControllerRef.current?.abort();
    askControllerRef.current = null;
    requestGeneration.current += 1;
    setMessages([]);
    setQuestion('');
    setBusy(false);
  }, [selectedGameId]);
  // Explain handoff: the review coach bar queues a question and routes here.
  // Consume it by prefilling the input ONLY — nothing is sent and no request
  // is made until the user presses Ask or Enter. Runs after the reset effect
  // above, so the prefill survives the mount-time clear.
  useEffect(() => {
    const handoff = takeCoachHandoff();
    if (handoff?.question) setQuestion(handoff.question);
    if (handoff?.returnToReview) setFromReview(true);
  }, []);
  const config = readCoachConfig();
  const selectedGame = library?.find((item) => String(item.id) === selectedGameId);
  const activeReview = selectedGame?.review || review || library?.[0]?.review;
  const activeTitle = selectedGame?.title || (review ? `${review.headers?.White || 'White'} vs ${review.headers?.Black || 'Black'}` : library?.[0]?.title);
  const ask = async () => {
    if (!aiSettings.enabled || !aiSettings.features.coachChat || !question.trim() || busy) return;
    askControllerRef.current?.abort();
    const controller = new AbortController();
    askControllerRef.current = controller;
    const prompt = question.trim(); setQuestion(''); setBusy(true);
    const generation = requestGeneration.current;
    const latestConfig = readCoachConfig();
    setMessages((items) => [...items.slice(-49), { role: 'user', text: prompt }]);
    try {
      const data = await askCoach({
        question: prompt,
        provider: latestConfig.provider,
        config: latestConfig,
        review: activeReview,
        history: messages.slice(-20).map((item) => ({ role: item.role === 'coach' ? 'assistant' : 'user', content: item.text }))
      }, { signal: controller.signal });
      if (!controller.signal.aborted && generation === requestGeneration.current) {
        const toolCalls = Array.isArray(data.toolCalls) ? data.toolCalls : [];
        setMessages((items) => [...items.slice(-49), {
          role: 'coach',
          text: data.reply || 'The coach returned an empty response.',
          toolCalls
        }]);
      }
    } catch (error) {
      if (!controller.signal.aborted && error?.name !== 'AbortError' && generation === requestGeneration.current) {
        setMessages((items) => [...items.slice(-49), { role: 'coach', text: error.message, toolCalls: [] }]);
      }
    } finally {
      if (askControllerRef.current === controller) askControllerRef.current = null;
      if (generation === requestGeneration.current) setBusy(false);
    }
  };
  const providerLabel = config.provider === 'ollama' ? `Ollama · ${config.model}` : config.provider === 'cloud' ? `Cloud · ${config.model}` : 'Built-in local coach';
  const coachEnabled = aiSettings.enabled && aiSettings.features.coachChat;
  return <div className="page coach-page">
    <section className="hero">
      <div>
        <span className="eyebrow">OpenCoach · {providerLabel}</span>
        <h1>Ask better questions about your games.</h1>
        <p>
          {activeTitle ? `Using review evidence from ${activeTitle}. ` : 'Save reviewed games or paste any FEN to analyze live. '}
          Grounded with Stockfish, Move Classifier, Tactical Analyzer, ECO Openings, and Offline Puzzles.
        </p>
        {onBackToReview && (fromReview || review) && (
          <div className="button-row" style={{ marginTop: 10 }}>
            <button type="button" className="secondary compact" data-testid="coach-back-to-review" onClick={onBackToReview}>
              <ArrowLeft size={14} aria-hidden="true" /> Back to review
            </button>
          </div>
        )}
      </div>
      <Bot size={40} />
    </section>
    <section className="panel coach-panel">
      {!coachEnabled ? (
        <div className="ai-feature-disabled">
          <span className="feature-empty-icon" aria-hidden="true"><Bot size={28} /></span>
          <span className="eyebrow">Optional AI feature</span>
          <h3>OpenCoach chat is turned off</h3>
          <p>Turn it on to ask game-specific questions backed by Stockfish, Move Classifier, and your local or cloud AI model.</p>
          <div className="button-row">
            {onEnableLocalCoach && <button className="primary compact" data-testid="enable-local-coach" onClick={onEnableLocalCoach}>Enable built-in local coach</button>}
            <button className={onEnableLocalCoach ? 'secondary compact' : 'primary compact'} onClick={onOpenSettings}>Open AI settings</button>
          </div>
        </div>
      ) : (
        <>
          {library?.length > 1 && (
            <label className="coach-game-select">
              Game evidence
              <select value={selectedGameId} onChange={(event) => setSelectedGameId(event.target.value)}>
                <option value="">Latest saved game</option>
                {library.map((item) => <option value={String(item.id)} key={item.id}>{item.title}</option>)}
              </select>
            </label>
          )}
          <div className="chat-log">
            {messages.length === 0 ? (
              <div className="empty-state">
                Try “What was my biggest mistake?”, “What if I played Nf3 instead?”, or paste any FEN position to run Stockfish and the Move Classifier.
              </div>
            ) : messages.map((message, index) => (
              <div className={`chat-message ${message.role}`} key={index}>
                <strong>{message.role === 'user' ? 'You' : 'Coach'}</strong>
                <span>{message.text}</span>
                {message.role === 'coach' && Array.isArray(message.toolCalls) && message.toolCalls.length > 0 && (
                  <details className="coach-tools-disclosure" data-testid="coach-tool-badges">
                    <summary>
                      Verified with {message.toolCalls.map((t) => t.label || t.name).filter((v, i, a) => a.indexOf(v) === i).join(' · ')}
                    </summary>
                    <ul className="coach-tools-list">
                      {message.toolCalls.map((tool, toolIdx) => (
                        <li key={`${tool.name}-${toolIdx}`} className={tool.ok ? 'is-ok' : 'is-warn'}>
                          <strong>{tool.label || tool.name}</strong>
                          {tool.args ? <span className="coach-tool-args"> ({tool.args})</span> : null}
                          <span> — {tool.summary}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            ))}
          </div>
          <div className="chat-input">
            <input
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') ask(); }}
              placeholder="Ask about your games, test an alternative move, or paste a FEN…"
            />
            <button className="primary compact" onClick={ask} disabled={busy || !question.trim()}>
              {busy ? 'Checking tools…' : 'Ask'}
            </button>
          </div>
        </>
      )}
    </section>
  </div>;
}
