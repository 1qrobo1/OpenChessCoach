// Cross-page handoff for the review coach bar's Explain button.
// ReviewWorkspace queues a prefilled question here and routes to the Coach
// chat section; CoachPage consumes it on mount and fills its input. The
// handoff itself performs no I/O and nothing is ever sent automatically —
// the user presses Ask (or Enter) to send.
let queuedQuestion = null;
let queuedMeta = null;

export function queueCoachQuestion(question, meta = null) {
  queuedQuestion = typeof question === 'string' && question.trim() ? question : null;
  queuedMeta = queuedQuestion && meta && typeof meta === 'object' ? { ...meta } : null;
}

export function takeCoachQuestion() {
  const question = queuedQuestion;
  queuedQuestion = null;
  queuedMeta = null;
  return question;
}

export function takeCoachHandoff() {
  const handoff = queuedQuestion ? { question: queuedQuestion, ...(queuedMeta || {}) } : null;
  queuedQuestion = null;
  queuedMeta = null;
  return handoff;
}
