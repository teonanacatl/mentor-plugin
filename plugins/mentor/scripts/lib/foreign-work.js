'use strict';
// Keeping work that is not the user's apart: pauses, explain mode, other worktrees.

const fs = require('fs');
const { config } = require('./config');
const { logEvent } = require('./events');
const { treeName, isWorkingTree, effectiveBase } = require('./repo');
const { snapshot, compact, isCurrent, diffSnapshots, attemptLines } = require('./changes');
const { hasSessionBaseline } = require('./state');

// A gap between interactions longer than this counts only up to this much as work time.
const IDLE_MS = 60 * 60000;
const TREES_KEPT = 4;

// Remembers that the task has the user's attempt, before the lines it is counted from move.
function noteAttempt(proj, cfg, task) {
  if (task && proj.git && !task.attempted && attemptLines(proj, cfg, task.attemptBaseline || task.baseline) >= cfg.minLines) {
    task.attempted = true;
  }
}

// Starts a pause. The user's work so far stays theirs (it opens the gate if it is enough), and a
// snapshot marks where the pause began, so what appears during it is told apart later.
function startPause(proj, cfg, state, reason, until, indefinite = false) {
  const task = state.task;
  // Explain stops at the pause, or the same lines would count as explainWork and pausedWork.
  if (task) endExplain(proj, cfg, task);
  noteAttempt(proj, cfg, task);
  const { baseline, lines, since } = state.pause || {};
  state.pause = {
    since: since || Date.now(), until, reason, baseline: baseline || (proj.git ? compact(snapshot(proj, cfg)) : null),
    ...(lines ? { lines } : {}), ...(indefinite ? { indefinite: true } : {}),
  };
}

// Books the code that appeared during the pause so far and moves the start of the count to now.
// It may not be the user's: it does not count as their attempt, and the open task records it as
// pausedWork so the review and the weekly stats do not credit it to the user. Called when the
// pause ends, and when a task is closed or opened inside it.
function settlePause(proj, cfg, state) {
  const pause = state.pause;
  if (!pause || !proj.git) return;
  const fresh = compact(snapshot(proj, cfg));
  let lines = 0;
  let files = [];
  if (isCurrent(pause.baseline)) {
    const d = diffSnapshots(pause.baseline, snapshot(proj, cfg, effectiveBase(proj, pause.baseline.base, pause.baseline.at).base));
    lines = d.n;
    files = d.files;
  }
  pause.baseline = fresh;
  for (const s of Object.values(state.sessions)) s.baseline = fresh;
  const task = state.task;
  if (task) task.attemptBaseline = fresh;
  if (!lines) return;
  pause.lines = (pause.lines || 0) + lines;
  if (task) {
    task.pausedWork = (task.pausedWork || 0) + lines;
    task.pausedFiles = [...new Set([...(task.pausedFiles || []), ...files])];
  }
}

// Ends a pause (`/mentor:on`, or on its own when the time is up).
function endPause(proj, cfg, state, auto, now = Date.now()) {
  const pause = state.pause;
  settlePause(proj, cfg, state);
  state.pause = null;
  const task = state.task;
  if (task) {
    task.lastActiveAt = auto ? Math.max(task.lastActiveAt || task.startedAt, pause.until) : now;
    if (task.mode === 'explain') startExplain(proj, cfg, task);
  }
  logEvent(proj, 'resume', { auto, pausedWork: pause.lines || 0, task: task ? task.title : null });
}

// Explain mode is a stretch of one task in which the assistant writes code on purpose. Like a pause, the
// code that appears during it is not the user's attempt: it is counted apart as explainWork, and
// such a task is left out of the hint levels and the skill trend.
function startExplain(proj, cfg, task) {
  if ('explainBaseline' in task) return;
  task.explainBaseline = proj.git ? compact(snapshot(proj, cfg)) : null;
}

function endExplain(proj, cfg, task) {
  if (!('explainBaseline' in task)) return 0;
  const b = task.explainBaseline;
  let lines = 0;
  let files = [];
  if (proj.git && isCurrent(b)) {
    const d = diffSnapshots(b, snapshot(proj, cfg, effectiveBase(proj, b.base, b.at).base));
    lines = d.n;
    files = d.files;
    task.attemptBaseline = compact(snapshot(proj, cfg));
  }
  delete task.explainBaseline;
  task.explainUsed = true;
  if (lines) {
    task.explainWork = (task.explainWork || 0) + lines;
    task.explainFiles = [...new Set([...(task.explainFiles || []), ...files])];
  }
  return lines;
}

// Pictures taken by an older version cannot be compared with new ones: the task, explain mode and
// the pause are measured from now on. Without it every file would count as changed.
function renewBaselines(proj, cfg, state) {
  const { task, pause } = state;
  const outdated = (owner, key) => Boolean(owner && owner[key]) && !isCurrent(owner[key]);
  const noStart = Boolean(task) && !isCurrent(task.baseline);
  if (!proj.git || !(noStart || outdated(task, 'attemptBaseline') || outdated(task, 'explainBaseline') || outdated(pause, 'baseline'))) return false;
  const fresh = compact(snapshot(lastTree(proj, state) || proj, cfg));
  if (noStart) task.baseline = fresh;
  for (const [owner, key] of [[task, 'attemptBaseline'], [task, 'explainBaseline'], [pause, 'baseline']]) {
    if (outdated(owner, key)) owner[key] = fresh;
  }
  return true;
}

const hasMoved = (proj, state) => proj.git && treeName(proj) !== state.tree;

// The project in the working tree the state was last measured in; null when that tree is gone.
function lastTree(proj, state) {
  const dir = state.tree || proj.home;
  return isWorkingTree(dir) ? { ...proj, dir } : null;
}

function followTree(proj, cfg, state, sessionId, now = Date.now()) {
  if (!hasMoved(proj, state)) return false;
  const { task, pause } = state;
  const explaining = Boolean(task && 'explainBaseline' in task);
  const left = lastTree(proj, state);
  if (left) {
    if (explaining) endExplain(left, cfg, task);
    settlePause(left, cfg, state);
    if (!pause) noteAttempt(left, cfg, task);
    state.trees[state.tree] = {
      at: now, sessions: state.sessions, pause: pause && { since: pause.since, baseline: pause.baseline },
      task: task && { startedAt: task.startedAt, baseline: task.baseline, attemptBaseline: task.attemptBaseline },
    };
  } else if (explaining) {
    delete task.explainBaseline; // what it was compared with is gone
    task.explainUsed = true;
  }
  state.tree = treeName(proj);
  const saved = state.trees[state.tree] || {};
  delete state.trees[state.tree];
  const kept = Object.entries(state.trees).filter(([dir]) => !dir || fs.existsSync(dir)).sort((a, b) => b[1].at - a[1].at);
  state.trees = Object.fromEntries(kept.slice(0, TREES_KEPT));

  const fresh = compact(snapshot(proj, cfg));
  state.sessions = saved.sessions || {};
  if (task) {
    const known = saved.task && saved.task.startedAt === task.startedAt ? saved.task : { baseline: fresh };
    task.baseline = known.baseline;
    if (known.attemptBaseline) task.attemptBaseline = known.attemptBaseline;
    else delete task.attemptBaseline;
    if (explaining) startExplain(proj, cfg, task);
  }
  if (pause) pause.baseline = saved.pause && saved.pause.since === pause.since ? saved.pause.baseline : fresh;
  if (!hasSessionBaseline(state, sessionId)) state.sessions[sessionId || 'default'] = { at: now, baseline: fresh };
  return true;
}

// Ends an expired pause. Returns true when the state changed.
function expirePause(proj, state, cfg) {
  const pause = state.pause;
  if (!pause || Date.now() < pause.until) return false;
  endPause(proj, cfg || config(), state, true);
  return true;
}

// Adds the time since the last interaction to the task's work time, capped at IDLE_MS
// so a task left open overnight does not count the night. Paused time is not counted.
function touchTask(task, paused, now = Date.now()) {
  const last = task.lastActiveAt || task.startedAt;
  if (!paused) task.activeMs = (task.activeMs || 0) + Math.min(Math.max(0, now - last), IDLE_MS);
  task.lastActiveAt = now;
}

module.exports = {
  IDLE_MS, startPause, settlePause, endPause, startExplain, endExplain, renewBaselines, hasMoved, followTree, expirePause, touchTask,
};
