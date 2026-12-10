import { useRef, useState } from 'react';
import { ArrowRight, Loader2, ShieldCheck, Sparkles, X } from 'lucide-react';
import { askCoach } from '../api/client.js';
import { readCoachConfig } from '../state/library.js';
import { queueCoachQuestion } from '../state/coach-handoff.js';
import { isAiExplainAvailable } from './ai-explain-utils.js';

/**
 * Reusable AI-gated inline explainer.
 * Strict AI divide: renders NOTHING when AI is disabled so deterministic UI
 * stays 100% pure and uncluttered. When AI is enabled, offers an inline
 * grounded explanation backed by our Stockfish + Move Classifier coach tools
 * plus one-click continuation in Coach Chat.
 */
export function AiExplainButton({
  aiSettings,
  prompt,
  review = null,
  label = 'Explain more with AI',
  testId = 'ai-explain-more',
  compact = false,
  className = ''
}) {
  const enabled = isAiExplainAvailable(aiSettings);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [reply, setReply] = useState('');
  const [toolCalls, setToolCalls] = useState([]);
  const [error, setError] = useState('');
  const controllerRef = useRef(null);

  if (!enabled) return null;

  const handleExplain = async (event) => {
    event?.stopPropagation?.();
    if (open && reply && !error) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (reply && !error) return;

    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoading(true);
    setError('');

    try {
      const config = readCoachConfig();
      const data = await askCoach({
        question: prompt,
        provider: config.provider,
        config,
        review
      }, { signal: controller.signal });
      if (!controller.signal.aborted) {
        setReply(data?.reply || 'The AI coach returned an empty explanation.');
        setToolCalls(Array.isArray(data?.toolCalls) ? data.toolCalls : []);
      }
    } catch (err) {
      if (!controller.signal.aborted && err?.name !== 'AbortError') {
        setError(err?.message || 'Could not reach the AI coach.');
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const openInCoachChat = (event) => {
    event?.stopPropagation?.();
    queueCoachQuestion(prompt, { returnToReview: Boolean(review) });
    window.history.pushState({}, '', '/coach');
    window.dispatchEvent(new Event('popstate'));
  };

  return (
    <div
      className={`ai-explain-wrap${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className={`ai-explain-trigger${compact ? ' is-compact' : ''}${open ? ' is-open' : ''}`}
        data-testid={testId}
        onClick={handleExplain}
        disabled={loading}
      >
        {loading ? <Loader2 size={13} className="gr-spin" aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}
        <span>{loading ? 'Analyzing with AI…' : label}</span>
      </button>

      {open && (
        <div className="ai-explain-drawer" data-testid={`${testId}-drawer`} role="region" aria-label="AI Coach explanation">
          <div className="ai-explain-drawer-head">
            <span className="ai-explain-kicker">
              <Sparkles size={12} aria-hidden="true" /> AI Coach deep-dive
            </span>
            <button
              type="button"
              className="ai-explain-close"
              onClick={() => setOpen(false)}
              aria-label="Close AI explanation"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
          {loading && <p className="ai-explain-status">Running engine-grounded explanation…</p>}
          {!loading && error && (
            <div className="ai-explain-error">
              <p>{error}</p>
              <button type="button" className="ai-explain-link" onClick={handleExplain}>Retry</button>
            </div>
          )}
          {!loading && !error && reply && (
            <>
              <p className="ai-explain-body">{reply}</p>
              {toolCalls.length > 0 && (
                <div className="ai-explain-tools">
                  <ShieldCheck size={12} aria-hidden="true" />
                  <span>Verified with {toolCalls.map((tc) => tc.label || tc.name).join(' · ')}</span>
                </div>
              )}
              <div className="ai-explain-foot">
                <button type="button" className="ai-explain-link" onClick={openInCoachChat}>
                  Continue in Coach Chat <ArrowRight size={12} aria-hidden="true" />
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
