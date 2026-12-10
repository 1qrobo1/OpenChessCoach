import { readInteractionPreferences } from '../state/appearance.js';

let sharedAudioContext = null;

export function playFeedbackTones(tones) {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    sharedAudioContext ||= new AudioContextClass();
    if (sharedAudioContext.state === 'suspended') sharedAudioContext.resume().catch(() => {});
    const context = sharedAudioContext;
    const start = context.currentTime;
    tones.forEach(([frequency, delay = 0, duration = 0.075]) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const onset = start + delay;
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(frequency, onset);
      gain.gain.setValueAtTime(0.0001, onset);
      gain.gain.exponentialRampToValueAtTime(0.11, onset + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, onset + duration);
      oscillator.connect(gain); gain.connect(context.destination);
      oscillator.onended = () => {
        try { oscillator.disconnect(); } catch (_err) { /* ignore */ }
        try { gain.disconnect(); } catch (_err) { /* ignore */ }
      };
      oscillator.start(onset); oscillator.stop(onset + duration + 0.01);
    });
  } catch (_error) { /* Audio is optional and may be unavailable or blocked by the browser. */ }
}

export function playMoveFeedback(move, check = false) {
  const preferences = readInteractionPreferences();
  if (preferences.sounds) {
    const tones = move.captured ? [[560, 0], [390, 0.055]] : [[440, 0]];
    if (check) tones.push([760, move.captured ? 0.12 : 0.06, 0.09]);
    playFeedbackTones(tones);
  }
  try { if (preferences.haptics && typeof navigator.vibrate === 'function') navigator.vibrate(move.captured ? 22 : check ? [10, 25, 10] : 8); } catch (_error) { /* Haptics are optional and may be rejected by the device. */ }
}

export function playPuzzleResultFeedback(correct) {
  const preferences = readInteractionPreferences();
  if (preferences.sounds) playFeedbackTones(correct ? [[660, 0], [880, 0.085], [1046, 0.17]] : [[260, 0], [190, 0.09]]);
  try { if (preferences.haptics && typeof navigator.vibrate === 'function') navigator.vibrate(correct ? [15, 35, 20] : 35); } catch (_error) { /* Haptics are optional and may be rejected by the device. */ }
}

export function playBrilliantSound() {
  const preferences = readInteractionPreferences();
  if (preferences.sounds) {
    playFeedbackTones([
      [523.25, 0, 0.11],
      [659.25, 0.055, 0.12],
      [783.99, 0.11, 0.14],
      [1046.5, 0.165, 0.22],
      [1174.66, 0.22, 0.26],
      [1567.98, 0.265, 0.32]
    ]);
  }
  try { if (preferences.haptics && typeof navigator.vibrate === 'function') navigator.vibrate([12, 22, 16, 20, 22]); } catch (_error) { /* Optional haptics. */ }
}

export function playReviewStepSound(record) {
  if (!record) return;
  const type = record.classification?.type;
  if (type === 'brilliant') {
    playBrilliantSound();
    return;
  }
  const san = String(record.san || '');
  const isCheck = san.includes('+') || san.includes('#');
  const isCapture = Boolean(record.captured) || san.includes('x');
  playMoveFeedback({ captured: isCapture }, isCheck);
}

export function playReviewOutcomeSound(outcome) {
  const preferences = readInteractionPreferences();
  if (!preferences.sounds) return;
  if (outcome === 'win') {
    playFeedbackTones([
      [523.25, 0, 0.1],
      [659.25, 0.085, 0.1],
      [783.99, 0.17, 0.11],
      [1046.5, 0.26, 0.24]
    ]);
  } else if (outcome === 'loss') {
    playFeedbackTones([
      [392.0, 0, 0.13],
      [349.23, 0.12, 0.14],
      [293.66, 0.25, 0.24]
    ]);
  } else if (outcome === 'draw') {
    playFeedbackTones([
      [440.0, 0, 0.11],
      [554.37, 0.1, 0.14],
      [440.0, 0.22, 0.16]
    ]);
  }
}

