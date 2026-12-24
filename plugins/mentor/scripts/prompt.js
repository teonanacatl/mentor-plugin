'use strict';
// UserPromptSubmit: handles /mentor:* commands, gates requests for ready-made code
// and adds a one-line mentor status to Claude's context.

const lib = require('./lib');
const COMMANDS = require('./commands');
const { context } = require('./commands/context');

const COMMAND = new RegExp(`^/mentor:(${Object.keys(COMMANDS).join('|')})\\b\\s*([\\s\\S]*)$`, 'i');
// Only a real slash command skips the gate, not any prompt that happens to start with "/".
const SLASH_COMMAND = /^\/[\w:.-]+(\s|$)/;
// Commands that only make sense where mentor mode applies.
const NEEDS_ENABLED = new Set(['task', 'hint', 'try', 'done', 'off', 'on', 'mode', 'wrong', 'checkpoint']);

function handleCommand(ctx, name, args) {
  const { cfg, proj, state, now } = ctx;
  const paused = lib.isPaused(state);
  const task = state.task;
  if (task) lib.touchTask(task, paused, now);

  if (NEEDS_ENABLED.has(name) && !lib.isEnabled(cfg, proj, state)) {
    return context(lib.statusLine(cfg, proj, state), lib.t(cfg, 'inactive'));
  }
  lib.logEvent(proj, 'command', { name });
  return COMMANDS[name]({ ...ctx, paused, task, save: () => lib.saveState(proj, state), commands: Object.keys(COMMANDS) }, args);
}

// Whether the user has made an attempt: changed lines of code since the task (or else the
// session) started, or /mentor:try. In debug mode a code change is an experiment and counts too;
// the gate's message only asks for a hypothesis first. Read and explain: no gate.
function attempt(ctx) {
  const { cfg, proj, state, input } = ctx;
  const mode = lib.modeOf(cfg, state);
  const task = state.task;
  const debug = mode === 'debug';
  if (mode === 'read' || mode === 'explain') return { ok: true };
  // With a scope the edit block on the user's part does the work: a prompt cannot be mapped to
  // paths, and asking Claude for the routine rest is the point of the scope.
  if (task && task.scope && task.scope.length) return { ok: true };
  if (task && task.attempted) return { ok: true };
  if (!proj.git) return { ok: true }; // outside git there is nothing to compare against
  const session = state.sessions[input.session_id || 'default'];
  const baseline = task ? task.attemptBaseline || task.baseline : session && session.baseline;
  if (!baseline) return { ok: true };
  const n = lib.attemptLines(proj, cfg, baseline);
  return { ok: n >= cfg.minLines, n, debug };
}

function main() {
  const input = lib.readInput();
  const { text: prompt, automatic } = lib.readPrompt(input.prompt);
  const cfg = lib.config();
  const proj = lib.project(input);
  lib.lockState(proj);
  const state = lib.loadState(proj);
  const now = Date.now();
  const ctx = { cfg, proj, state, input, now };
  let changed = lib.isEnabled(cfg, proj, state) && lib.followTree(proj, cfg, state, input.session_id, now);
  if (changed) lib.saveState(proj, state);
  changed = lib.expirePause(proj, state, cfg) || changed;
  const expiredCheckpoint = state.checkpoint && state.checkpoint.topic;
  if (lib.expireCheckpoint(proj, state, now)) {
    changed = true;
    ctx.notice = lib.t(cfg, 'checkpointExpired', { topic: expiredCheckpoint, hours: 2 });
  } else if (state.checkpoint && !automatic && prompt.length >= 120 && !prompt.startsWith('/')) {
    // The last long prompt before `done` is most likely the pasted answers: solving ended there.
    // (A long clarifying question earlier is overwritten by it.)
    state.checkpoint.answeredAt = now;
    changed = true;
  }

  const cmd = prompt.match(COMMAND);
  if (cmd) return handleCommand(ctx, cmd[1].toLowerCase(), lib.withoutPasteTags(cmd[2]));

  if (!lib.isEnabled(cfg, proj, state)) {
    if (changed) lib.saveState(proj, state);
    return context(lib.statusLine(cfg, proj, state));
  }

  const paused = lib.isPaused(state);
  const task = state.task;
  if (task) {
    if (!automatic) lib.touchTask(task, paused, now);
    if (!lib.isCurrent(task.baseline)) task.baseline = lib.compact(lib.snapshot(proj, cfg)); // task from an older version
    changed = true;
  }
  if (proj.git && !lib.hasSessionBaseline(state, input.session_id)) {
    lib.sessionBaseline(proj, cfg, state, input.session_id, now);
    changed = true;
  }
  // A pass from /mentor:wrong is for the one prompt that follows it.
  const pass = state.passOnce || automatic;
  if (state.passOnce && !automatic) {
    state.passOnce = false;
    changed = true;
  }
  if (changed) lib.saveState(proj, state);

  // In a checkpoint long prompts are answers, and the status line already forbids help.
  if (!pass && !SLASH_COMMAND.test(prompt) && !paused && !state.checkpoint) {
    const rule = lib.gateRule(cfg, prompt);
    const a = rule ? attempt(ctx) : { ok: true };
    if (!a.ok) {
      lib.logEvent(proj, 'gate_block', {
        task: task ? task.title : null, mode: lib.modeOf(cfg, state), lines: a.n, rule, ...lib.logText(cfg, prompt, 'prompt', 120),
      });
      const vars = { n: a.n, need: cfg.minLines, task: task ? task.title : '' };
      const why = lib.t(cfg, a.debug ? 'whyDebug' : task ? 'whyTask' : 'whySession', vars);
      lib.blockPrompt(lib.t(cfg, 'gateBlocked', { why, min: cfg.offMinutes }));
    }
  }

  context(lib.statusLine(cfg, proj, state), ctx.notice);
}

try {
  main();
} catch (err) {
  // Fail open: a broken hook must never lock the user out of their own session.
  lib.logError('prompt', err);
  process.exit(0);
}
