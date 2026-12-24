'use strict';
// The state of one project: its file, its lock, the questions asked about it.

const fs = require('fs');
const path = require('path');
const { DATA_DIR, STATE_DIR, MARKER, ensureDir, sleep, replaceFile } = require('./io');
const { MODES } = require('./config');
const { inScope } = require('./scope');
const { snapshot, compact, isCurrent } = require('./changes');

const LEGACY_STATE_FILE = path.join(DATA_DIR, 'state.json');
const SESSIONS_KEPT = 5;
const LOCK_WAIT_MS = 2000;
const LOCK_STALE_MS = 25000; // longer than the slowest hook (timeout 20 s), so a live lock is never taken over

// One state file per project: two sessions in different repos never overwrite each other.
function stateFile(proj) {
  return path.join(STATE_DIR, proj.id + '.json');
}

// The single state.json of 0.2 is read once per project as a migration.
function legacyState(proj) {
  try {
    const s = JSON.parse(fs.readFileSync(LEGACY_STATE_FILE, 'utf8'));
    const pick = (map) => (map ? map[proj.key] || null : null);
    return { pause: pick(s.pauses), task: pick(s.tasks) };
  } catch {
    return {};
  }
}

function loadState(proj) {
  let s;
  try {
    s = JSON.parse(fs.readFileSync(stateFile(proj), 'utf8'));
  } catch {
    s = fs.existsSync(stateFile(proj)) ? {} : legacyState(proj);
  }
  return {
    key: proj.key, pause: s.pause || null, task: s.task || null,
    sessions: s.sessions || {}, enabled: Boolean(s.enabled),
    // Explain is per task only (0.7.1): an old repo-wide explain becomes the default again.
    mode: MODES.includes(s.mode) && s.mode !== 'explain' ? s.mode : null,
    passOnce: Boolean(s.passOnce), checkpoint: s.checkpoint || null,
    tree: s.tree || '', trees: s.trees || {},
  };
}

// The open task's own kind of work wins over the repo's.
const modeOf = (cfg, state) => (state.task && state.task.mode) || state.mode || cfg.defaultMode;

function saveState(proj, state) {
  ensureDir(STATE_DIR);
  replaceFile(stateFile(proj), JSON.stringify(state, null, 2));
}

// Serialises read-modify-write of one project's state between sessions in the same repo.
// Never blocks for long: after LOCK_WAIT_MS it goes on without the lock rather than hang a prompt.
function lockState(proj) {
  const file = stateFile(proj) + '.lock';
  const deadline = Date.now() + LOCK_WAIT_MS;
  try {
    ensureDir(STATE_DIR);
  } catch {
    return () => {};
  }
  for (;;) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') return () => {};
      try {
        if (Date.now() - fs.statSync(file).mtimeMs > LOCK_STALE_MS) {
          fs.unlinkSync(file);
          continue;
        }
      } catch {
        // released in the meantime, or it cannot be removed: both end at the deadline
      }
      if (Date.now() > deadline) return () => {};
      sleep(20);
    }
  }
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    try {
      fs.unlinkSync(file);
    } catch {
      // already gone
    }
  };
  process.on('exit', release); // respond() and blockPrompt() end the process directly
  return release;
}

// Mentor mode applies here: always, or with activation = marker only after /mentor:enable or a .mentor file.
function isEnabled(cfg, proj, state) {
  return cfg.activation === 'always' || state.enabled || fs.existsSync(path.join(proj.home, MARKER));
}

function isPaused(state) {
  return Boolean(state.pause && Date.now() < state.pause.until);
}

// Mentor rules are in force: enabled for the project and not paused.
function isActive(cfg, proj, state) {
  return isEnabled(cfg, proj, state) && !isPaused(state);
}

const hasSessionBaseline = (state, sessionId) => {
  const s = state.sessions[sessionId || 'default'];
  return Boolean(s && isCurrent(s.baseline));
};

// Baseline of the current session: changes made before it do not count as an attempt.
function sessionBaseline(proj, cfg, state, sessionId, now = Date.now()) {
  const id = sessionId || 'default';
  if (hasSessionBaseline(state, id)) return state.sessions[id].baseline;
  const baseline = compact(snapshot(proj, cfg));
  state.sessions[id] = { at: now, baseline };
  const ids = Object.keys(state.sessions).sort((a, b) => state.sessions[b].at - state.sessions[a].at);
  for (const old of ids.slice(SESSIONS_KEPT)) delete state.sessions[old];
  return baseline;
}

// Whether the assistant may edit this repo-relative file in the current task: explain mode, or a file
// outside the task's scope. Everything else in the project stays the user's.
function assistAllowed(cfg, state, rel) {
  if (modeOf(cfg, state) === 'explain') return true;
  const task = state.task;
  return Boolean(task && task.scope && task.scope.length && !inScope(task.scope, rel));
}

module.exports = {
  loadState, modeOf, saveState, lockState, isEnabled, isPaused, isActive, hasSessionBaseline, sessionBaseline,
  assistAllowed,
};
