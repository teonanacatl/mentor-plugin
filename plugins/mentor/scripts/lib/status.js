'use strict';
// The status line and the hint ladder.

const { modeOf, isEnabled, isPaused } = require('./state');
const { logEvent } = require('./events');

const MAX_HINT = 4;

const LEVELS = {
  en: ['none', 'direction', 'concept', 'API', 'sketch'],
  pl: ['brak', 'kierunek', 'koncept', 'API', 'szkic'],
};
// What the assistant may reveal at each level (model-facing, English).
const LEVEL_SCOPE = [
  'no hints yet: questions about the plan only',
  'direction: where in the repo to look and which question to ask, no names of APIs or patterns',
  'concept: the idea or pattern that solves it and why, plus a link to official docs, no task-specific code',
  'API: the concrete functions, types or signatures to use and how they fit, no assembled solution',
  'sketch: a skeleton or pseudocode with the key lines left as TODO for the user, never a complete working solution',
];
const MODE_SCOPE = {
  // Code first and questions about it later scored well in the study the README links to: code is
  // fine when understanding follows.
  explain: 'explain: you may write code and edit files. With every piece of code explain why it is written this ' +
    'way, then ask one question that checks the user understands it (what it returns for a given input, why a ' +
    'condition is where it is, where it could break) and wait for the answer before the next piece. No gate',
  practice: 'practice: the user solves it; answer questions and give hints on the ladder, never the solution',
  guided: 'guided: lead step by step. Break the task into small steps and give one at a time as a question or a ' +
    'small goal; check the user\'s answer before the next step. Still no code for the user\'s task',
  debug: 'debug: teach the debugging loop. Ask for the symptom and the user\'s hypothesis, propose one experiment ' +
    '(a log, a breakpoint, a test) the user runs, analyse the result together, repeat. The fix comes from the user. ' +
    'The try-first gate opens with a hypothesis (/mentor:try) or with the user\'s own experiment in the code',
  read: 'read: understanding existing code. Explain freely and in depth, trace the flow with the user, then ask them ' +
    'to predict what a change would do or to explain a part back in their own words. No gate; edits stay blocked',
};

function levelName(cfg, n) {
  return LEVELS[cfg.lang][n];
}

function fmtTime(cfg, ms) {
  return new Date(ms).toLocaleTimeString(cfg.lang === 'pl' ? 'pl-PL' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
}

// One factual line about the current mode, injected into the assistant's context.
function statusLine(cfg, proj, state) {
  if (!isEnabled(cfg, proj, state)) {
    return '[mentor] OFF in this project (activation = marker; no .mentor file, not enabled with /mentor:enable). ' +
      'Mentor mode does not apply here: normal assistant behaviour, file edits are allowed.';
  }
  // A checkpoint comes first, but the task stays visible so nothing is lost while it runs. It
  // also holds during a pause: a test with help measures nothing.
  const checkpoint = state.checkpoint
    ? `[mentor] CHECKPOINT in progress on "${state.checkpoint.topic}": the user solves the exercises without AI. ` +
      'Do not give hints, answers or code about them; you may only clarify what an exercise asks. ' +
      'It ends with /mentor:checkpoint done <solved>/<total>.\n'
    : '';
  if (isPaused(state)) {
    const until = state.pause.indefinite ? 'the user switches back (normal mode)' : fmtTime(cfg, state.pause.until);
    return `${checkpoint}[mentor] PAUSED in this project until ${until} (reason: ${state.pause.reason}). ` +
      'Mentor mode is off for now: normal assistant behaviour, file edits are allowed.';
  }
  const task = state.task;
  const mode = modeOf(cfg, state);
  const taskPart = task
    ? `task: "${task.title}" · hint level ${task.hint}/${MAX_HINT} (${LEVELS.en[task.hint]})` +
      (task.topics && task.topics.length ? ` · topics ${task.topics.join(', ')}` : '')
    : 'no task started (/mentor:task)';
  const scope = task && task.scope && task.scope.length
    ? ` · the user's scope: ${task.scope.join(', ')}. Inside it the user writes the code: no edits by you (a hook blocks ` +
      'them) and no solution for it in chat. Outside it you may write the routine parts (configuration, wiring, ' +
      'boilerplate, helper tests); after each such change ask one question that checks the user understands it'
    : '';
  const edits = mode === 'explain' ? 'file edits are allowed in this mode'
    : scope ? 'file edits inside the scope are blocked by a hook'
      : 'file edits in the project are blocked by a hook';
  return `${checkpoint}[mentor] ACTIVE · ${taskPart} · mode ${MODE_SCOPE[mode]}${scope} · ${edits}.`;
}

const CHECKPOINT_MAX_MS = 2 * 3600000;

// A checkpoint left open for over two hours is closed as unfinished, so a forgotten one does
// not keep the assistant from helping. Returns true when the state changed.
function expireCheckpoint(proj, state, now = Date.now()) {
  const cp = state.checkpoint;
  if (!cp || now - cp.startedAt < CHECKPOINT_MAX_MS) return false;
  logEvent(proj, 'checkpoint_expired', { topic: cp.topic });
  state.checkpoint = null;
  return true;
}

module.exports = { MAX_HINT, LEVELS, LEVEL_SCOPE, MODE_SCOPE, levelName, fmtTime, statusLine, expireCheckpoint };
