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
