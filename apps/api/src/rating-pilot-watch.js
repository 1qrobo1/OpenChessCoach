const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PROJECT_ROOT = path.resolve(__dirname, '../../..');
const DATA_DIRECTORY = path.join(PROJECT_ROOT, 'packages/chess-core/data');
const PILOT_PROGRESS = path.join(DATA_DIRECTORY, 'rating-pilot-rapid-300-progress.json');
const REFERENCE_PROGRESS = path.join(DATA_DIRECTORY, 'rating-pilot-rapid-300-reference-progress.json');
const WATCH_PROGRESS = path.join(DATA_DIRECTORY, 'rating-pilot-rapid-300-watch-progress.json');

function writeProgress(value) {
  fs.writeFileSync(WATCH_PROGRESS, JSON.stringify({ updatedAt: new Date().toISOString(), ...value }));
}

function poll() {
  let pilot;
  try { pilot = JSON.parse(fs.readFileSync(PILOT_PROGRESS, 'utf8')); }
  catch (_error) { writeProgress({ phase: 'waiting-for-pilot-checkpoint' }); return; }

  if (pilot.phase === 'failed') {
    writeProgress({ phase: 'pilot-failed', pilotError: pilot.error || null });
    clearInterval(timer);
    return;
  }
  if (pilot.phase !== 'complete') {
    writeProgress({ phase: 'waiting-for-pilot-completion', pilotPhase: pilot.phase, completedGames: pilot.completedGames || 0, selectedGames: pilot.selectedGames || 304 });
    return;
  }

  if (fs.existsSync(REFERENCE_PROGRESS)) {
    try {
      const reference = JSON.parse(fs.readFileSync(REFERENCE_PROGRESS, 'utf8'));
      if (reference.phase === 'complete' || reference.phase === 'reviewing') {
        writeProgress({ phase: 'reference-run-already-started', referencePhase: reference.phase });
        clearInterval(timer);
        return;
      }
    } catch (_error) { /* Replace an incomplete watcher checkpoint and start the reference pass. */ }
  }

  const child = spawn(process.execPath, ['apps/api/src/rating-reference.js'], {
    cwd: PROJECT_ROOT,
    detached: true,
    stdio: 'ignore',
    windowsHide: true
  });
  child.unref();
  writeProgress({ phase: 'reference-run-started', pid: child.pid });
  clearInterval(timer);
}

const timer = setInterval(poll, 30000);
poll();
