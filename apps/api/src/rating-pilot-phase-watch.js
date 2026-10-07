const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const DATA_DIRECTORY = path.resolve(__dirname, '../../../packages/chess-core/data');
const PILOT_PROGRESS_PATH = path.join(DATA_DIRECTORY, 'rating-pilot-rapid-300-per-move-progress.json');
const REFERENCE_PROGRESS_PATH = path.join(DATA_DIRECTORY, 'rating-pilot-rapid-300-phase-reference-progress.json');
const WATCH_PROGRESS_PATH = path.join(DATA_DIRECTORY, 'rating-pilot-rapid-300-phase-watch-progress.json');
const REFERENCE_LOG_PATH = path.join(DATA_DIRECTORY, 'rating-pilot-rapid-300-phase-reference-runner.log');
const PROJECT_DIRECTORY = path.resolve(__dirname, '../../..');
const pilotPid = Number(process.argv[2]);

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_error) { return null; }
}

function writeProgress(fields) {
  fs.writeFileSync(WATCH_PROGRESS_PATH, JSON.stringify({ updatedAt: new Date().toISOString(), pilotPid, ...fields }));
}

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (_error) { return false; }
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForPilot() {
  while (true) {
    const pilot = readJson(PILOT_PROGRESS_PATH);
    if (pilot?.phase === 'complete') return;
    if (pilot?.phase === 'failed') throw new Error(`Pilot failed: ${pilot.error || 'see pilot checkpoint'}`);
    if (!isAlive(pilotPid)) throw new Error(`Pilot process ${pilotPid} exited before a complete checkpoint`);
    writeProgress({ phase: 'waiting-for-pilot', pilotPhase: pilot?.phase || 'checkpoint-pending', completedGames: pilot?.completedGames || 0, selectedGames: pilot?.selectedGames || 304 });
    await delay(30000);
  }
}

async function runReferences() {
  const launchedAt = Date.now();
  const output = fs.openSync(REFERENCE_LOG_PATH, 'a');
  const child = spawn(process.execPath, ['apps/api/src/rating-reference.js', '--phase'], {
    cwd: PROJECT_DIRECTORY,
    detached: true,
    stdio: ['ignore', output, output],
    windowsHide: true
  });
  child.unref();
  writeProgress({ phase: 'reference-running', referencePid: child.pid, launchedAt: new Date(launchedAt).toISOString() });

  while (true) {
    const reference = readJson(REFERENCE_PROGRESS_PATH);
    if (reference && Date.parse(reference.updatedAt) >= launchedAt) {
      if (reference.phase === 'complete') {
        writeProgress({ phase: 'complete', referencePid: child.pid, referenceCompletedGames: reference.completedGames, referenceTotalGames: reference.totalGames });
        return;
      }
      if (reference.phase === 'failed') throw new Error(`Reference validation failed: ${reference.error || 'see reference checkpoint'}`);
    }
    if (!isAlive(child.pid)) throw new Error(`Reference process ${child.pid} exited before a complete checkpoint`);
    writeProgress({ phase: 'reference-running', referencePid: child.pid, referenceCompletedGames: reference?.completedGames || 0, referenceTotalGames: reference?.totalGames || 2 });
    await delay(15000);
  }
}

async function main() {
  if (!Number.isInteger(pilotPid) || pilotPid <= 0) throw new Error('Pass the running pilot PID as the only argument');
  writeProgress({ phase: 'waiting-for-pilot', selectedGames: 304 });
  await waitForPilot();
  await runReferences();
}

main().catch((error) => {
  writeProgress({ phase: 'failed', error: error.message });
  console.error(error.message);
  process.exitCode = 1;
});
