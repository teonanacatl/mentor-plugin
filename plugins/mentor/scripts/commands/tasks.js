'use strict';
// One task from its start to its review: /mentor:task, hint, try, done.

const lib = require('../lib');
const { context } = require('./context');

const MIN_TRY_LENGTH = 20;

// An explicit /mentor:task starts from the repo as it is now: earlier changes do not count.
// An implicit task (opened by /mentor:hint or /mentor:try) keeps the session's baseline, so the
// work done in this session counts as the attempt.
// The kind of work: given with --mode, else the repo's (/mentor:mode), else read from the title
// (a bug → debug, understanding code → read), else the default.
function newTask(ctx, title, implicit, opts = {}) {
  const { cfg, proj, state, input, now } = ctx;
  const paused = lib.isPaused(state);
  if (paused) lib.settlePause(proj, cfg, state); // what the pause left so far is not this task's
  const baseline = implicit
    ? lib.sessionBaseline(proj, cfg, state, input.session_id, now)
    : lib.compact(lib.snapshot(proj, cfg));
  const inferred = !opts.mode && !state.mode && !implicit ? lib.inferMode(title) : null;
  const mode = opts.mode || state.mode || inferred || cfg.defaultMode;
  const extra = {
    ...(opts.scope && opts.scope.length ? { scope: opts.scope } : {}),
    ...(opts.topics && opts.topics.length ? { topics: opts.topics } : {}),
    ...(opts.transfer ? { transfer: true } : {}),
  };
  lib.logEvent(proj, 'task_start', { title, mode, ...extra, ...(implicit ? { implicit: true } : {}) });
  return { title, mode, ...(inferred ? { modeInferred: true } : {}), ...extra,
    ...(implicit ? { implicit: true, session: input.session_id } : {}),
    // A task in explain mode from the start: everything written in it is counted as explainWork.
    // During a pause it is the pause's work first; explain starts when the pause ends.
    ...(mode === 'explain' && !paused ? { explainBaseline: baseline } : {}),
    startedAt: now, lastActiveAt: now, activeMs: 0, hint: 0, baseline, attempted: false };
}

// Switches the open task to another kind of work; returns the lines written in explain mode if
// that is what it leaves. During a pause explain waits for the end of the pause.
function setTaskMode({ cfg, proj, state }, mode) {
  const task = state.task;
  task.mode = mode;
  if (mode !== 'explain') return lib.endExplain(proj, cfg, task);
  if (!lib.isPaused(state)) lib.startExplain(proj, cfg, task);
  return 0;
}

const highestHint = (task) => Math.max(task.maxHint || 0, task.hint);
const sameTitle = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

// Whether /mentor:task <title> is about the task that is already open: the same title typed again
// with a topic or a scope, or a name for the task a hint opened earlier in this session.
const isOpenTask = ({ state, input }, title) => Boolean(state.task &&
  (sameTitle(state.task.title, title) || (state.task.implicit && state.task.session === input.session_id)));

// Adds what was typed to the open task. Hints, work time and the starting point stay.
function updateTask(ctx, opts) {
  const { cfg, proj, state } = ctx;
  const task = state.task;
  const inferred = task.implicit && !opts.mode && !state.mode ? lib.inferMode(opts.title) : null;
  const mode = opts.mode || inferred || task.mode || cfg.defaultMode;
  task.title = opts.title;
  if (opts.scope.length) task.scope = opts.scope;
  if (opts.topics.length) task.topics = [...new Set([...(task.topics || []), ...opts.topics])];
  if (opts.transfer) task.transfer = true;
  if (inferred) task.modeInferred = true;
  else if (opts.mode) delete task.modeInferred;
  delete task.implicit;
  delete task.session;
  if (mode !== task.mode) setTaskMode(ctx, mode);
  lib.logEvent(proj, 'task_update', {
    title: task.title, mode, ...(task.scope ? { scope: task.scope } : {}), ...(task.topics ? { topics: task.topics } : {}),
  });
}

// A task replaced by another one without /mentor:done: it leaves a trace instead of vanishing.
function abandonTask({ proj, state }) {
  const task = state.task;
  lib.logEvent(proj, 'task_abandoned', {
    title: task.title, hint: highestHint(task), mode: task.mode, minutes: Math.round((task.activeMs || 0) / 60000),
    ...(task.topics ? { topics: task.topics } : {}),
  });
}

// A task opened by /mentor:hint or /mentor:try takes its title from what the user typed there,
// which may be code or a confidential detail: with log_text off it stays untitled.
const implicitTitle = (cfg, text) => (cfg.logText && text ? text.slice(0, 60) : '(untitled)');

function task(ctx, args) {
  const { cfg, proj, state, task, save } = ctx;
  const opts = lib.parseTaskArgs(cfg, args);
  if (!opts.title) lib.blockPrompt(lib.t(cfg, 'taskNeedsTitle'));
  const update = isOpenTask(ctx, opts.title);
  const left = update ? null : task;
  if (update) updateTask(ctx, opts);
  else {
    if (left) abandonTask(ctx);
    state.task = newTask(ctx, opts.title, false, opts);
  }
  save();
  const t = state.task;
  const unmatched = lib.unmatchedScope(proj, t.scope);
  const size = lib.scopeSize(proj, t.scope);
  const notes = [
    lib.t(cfg, update ? 'taskUpdated' : 'taskStarted', { task: t.title, n: t.hint }),
    left ? lib.t(cfg, 'taskAbandoned', { task: left.title, n: highestHint(left) }) : '',
    lib.t(cfg, t.modeInferred ? 'taskModeInferred' : 'taskMode', { mode: t.mode }),
    opts.badMode ? lib.t(cfg, 'taskBadMode', { mode: opts.badMode, modes: lib.MODES.join(', ') }) : '',
    t.scope ? lib.t(cfg, 'taskScope', { scope: t.scope.join(', ') }) : '',
    size ? lib.t(cfg, 'taskScopeSize', size) : '',
    unmatched.length ? lib.t(cfg, 'taskScopeNoMatch', { scope: unmatched.join(', ') }) : '',
    t.topics ? lib.t(cfg, 'taskTopics', { topics: t.topics.join(', ') }) : '',
    // Without a topic and a scope the task feeds no trend: a ready line to copy.
    !t.topics && !t.scope ? lib.t(cfg, 'taskSuggest', { title: t.title }) : '',
  ].filter(Boolean);
  return context(`[mentor] ${update ? 'Task updated' : 'New task started'}: "${t.title}". Hint level ${t.hint}/${lib.MAX_HINT}. Mode: ${t.mode}` +
    (t.modeInferred ? ' (read from the title; the user can change it with /mentor:mode)' : '') + '.' +
    (t.scope ? ` The user's scope: ${t.scope.join(', ')}${size ? ` (${size.mine} of ${size.all} files)` : ''}.` : '') +
    (unmatched.length ? ` Warning: ${unmatched.join(', ')} matches no file in the repo; tell the user it may be a typo.` : '') +
    (!t.topics && !t.scope ? ' The task has no #topic and no --mine scope: suggest a complete line to copy, ' +
      `"/mentor:task ${t.title} #<topic> --mine <glob>", with a topic and the part of the repo that fits.` : '') +
    (t.topics ? ` Topics: ${t.topics.join(', ')}.` : '') + (t.transfer ? ' This is a transfer exercise.' : '') +
    (left ? ` The previous task "${left.title}" was not closed with /mentor:done; it is recorded as abandoned.` : '') +
    `\n${lib.statusLine(cfg, proj, state)}`, notes.join(' · '));
}

function hint(ctx, args) {
  const { cfg, proj, state, task, save } = ctx;
  // `/mentor:hint 3 …` sets the level, `/mentor:hint reset` starts over, anything else climbs one step.
  const m = args.match(/^(reset|[1-4])(?![\w])\s*([\s\S]*)$/i);
  const rest = m ? m[2].trim() : args;
  const current = task || newTask(ctx, implicitTitle(cfg, rest), true);
  state.task = current;
  const before = current.hint;
  if (m && m[1].toLowerCase() === 'reset') {
    current.maxHint = Math.max(current.maxHint || 0, before);
    current.hint = 0;
    lib.logEvent(proj, 'hint', { title: current.title, level: 0, reset: true });
    save();
    return context(`[mentor] Hint ladder reset for task "${current.title}": level 0/${lib.MAX_HINT}. ` +
      `Scope: ${lib.LEVEL_SCOPE[0]}.`, lib.t(cfg, 'hintReset'));
  }
  const atMax = !m && before >= lib.MAX_HINT;
  current.hint = m ? Number(m[1]) : Math.min(lib.MAX_HINT, before + 1);
  current.maxHint = Math.max(current.maxHint || 0, before, current.hint);
  const jump = current.hint > before + 1;
  lib.logEvent(proj, 'hint', { title: current.title, level: current.hint, ...(m ? { set: true } : {}), ...(jump ? { jump: true } : {}) });
  save();
  const n = current.hint;
  const text = `[mentor] Hint requested for task "${current.title}". Hint level is now ${n}/${lib.MAX_HINT}` +
    (m ? ` (set by the user, was ${before}/${lib.MAX_HINT})` : '') + `. Scope allowed at this level: ${lib.LEVEL_SCOPE[n]}. ` +
    'Hints are cumulative: build on what you already said at the lower levels and do not repeat it.' +
    (atMax ? ' The ladder was already at its top; a complete solution stays outside mentor mode, ' +
      'only the user can pause it with /mentor:off <reason>.' : '');
  const msg = atMax ? 'hintMax' : m ? 'hintSet' : 'hintLevel';
  return context(text, lib.t(cfg, msg, { n, name: lib.levelName(cfg, n) }));
}

function tryOut(ctx, args) {
  const { cfg, proj, state, task, save } = ctx;
  if (args.length < MIN_TRY_LENGTH) lib.blockPrompt(lib.t(cfg, 'tryNeedsText'));
  const current = task || newTask(ctx, implicitTitle(cfg, args), true);
  current.attempted = true;
  state.task = current;
  lib.logEvent(proj, 'try', { title: current.title, ...lib.logText(cfg, args) });
  save();
  return context(
    `[mentor] The user describes their own attempt or hypothesis for task "${current.title}": "${args}". ` +
    `The try-first gate for this task is now open. Hint level stays ${current.hint}/${lib.MAX_HINT}. ` +
    'Respond to the hypothesis itself: is it concrete and testable, what would confirm or refute it.',
    lib.t(cfg, 'tryAccepted', { task: current.title }));
}

function done({ cfg, proj, state, now, paused, task, save }, args) {
  if (!task) return context('[mentor] /mentor:done was typed, but no task is open in this project.', lib.t(cfg, 'noTask'));
  const minutes = Math.round((task.activeMs || 0) / 60000);
  const wallMinutes = Math.round((now - task.startedAt) / 60000);
  const mode = task.mode || lib.modeOf(cfg, state);
  // The help the task needed is the highest level it reached, not where the ladder stands now.
  const hint = highestHint(task);
  if (paused) lib.settlePause(proj, cfg, state);
  lib.endExplain(proj, cfg, task);
  const review = lib.reviewDiff(proj, cfg, task.baseline, task.pausedFiles || [], task.scope, task.explainFiles || []);
  const changed = review ? review.stat.length > 0 : null;
  const pausedWork = task.pausedWork || 0;
  const explainWork = task.explainWork || 0;
  // With a scope, how much of the change is in the user's part: 2 of 122 lines is not "solved alone".
  const split = task.scope && review ? review.scopeSplit : null;
  lib.logEvent(proj, 'task_done', {
    title: task.title, hint, mode, minutes, wallMinutes, changed, pausedWork, learned: args || '',
    ...(task.explainUsed ? { explainUsed: true, explainWork } : {}),
    ...(task.topics ? { topics: task.topics } : {}), ...(task.scope ? { scope: task.scope } : {}),
    ...(split ? { scopeLines: split.mine, otherLines: split.other } : {}),
    ...(review ? { totalLines: review.scopeSplit.mine + review.scopeSplit.other } : {}),
    ...(task.transfer ? { transfer: true } : {}),
  });
  lib.appendLearning(
    `## ${lib.localDate(now)} — ${task.title}\n` +
    `- hints: ${hint}/${lib.MAX_HINT} (${lib.LEVELS.en[hint]}) · ${minutes} min of work · mode ${mode}` +
    (task.topics ? ` · topics ${task.topics.join(', ')}` : '') + (task.transfer ? ' · transfer exercise' : '') + '\n' +
    (task.scope ? `- my part: ${task.scope.join(', ')} (the rest may be the assistant's)` +
      (split ? ` · ${split.mine} of ${split.mine + split.other} changed lines in my part` : '') + '\n' : '') +
    (pausedWork ? `- ${pausedWork} lines changed during a pause (normal mode), not counted as mine\n` : '') +
    (explainWork ? `- ${explainWork} lines written by the assistant in explain mode, not counted as mine\n` : '') +
    (args ? `- in my words: ${args}\n` : ''));
  state.task = null;
  save();
  const changedText = changed === null ? 'unknown (not a git repo)' : changed ? 'yes' : 'no';
  let text =
    `[mentor] Task closed: "${task.title}". Highest hint level: ${hint}/${lib.MAX_HINT} ` +
    `(${lib.LEVELS.en[hint]}). Mode: ${mode}. Work time: ${minutes} min (open for ${wallMinutes} min). ` +
    `Repo changed since the task started: ${changedText}. ` +
    `User's own summary: ${args ? `"${lib.shorten(args, 300)}"` : 'none given'}. An entry was appended to the learning journal ${lib.LEARNING_FILE}. ` +
    `Today is ${lib.localDate(now)}.` +
    (pausedWork
      ? ` ${pausedWork} lines in ${lib.fitList(task.pausedFiles, 400, 'more', ', ')} changed while mentor mode was paused, when you may have ` +
        'written code yourself. Do not review that part as the user\'s work, and do not call the task done alone; ' +
        'ask the user which parts are theirs.'
      : '') +
    (task.scope ? ` The user's scope was ${task.scope.join(', ')}: review the files inside it as their work; files ` +
      'outside it may be yours, so do not credit them to the user.' : '') +
    (task.explainUsed ? ` Explain mode was used in this task (${explainWork} lines${task.explainFiles ? ' in ' +
      lib.fitList(task.explainFiles, 400, 'more', ', ') : ''}): you wrote that code on purpose. Do not review it as the user's; end with ` +
      'two questions that check the user understands it, and record the answers as `- check: ok|miss <topic>`.' : '') +
    (split ? ` Changed lines: ${split.mine} in the user's scope, ${split.other} outside it.` : '');
  if (review) text += lib.renderReview(review, lib.CONTEXT_LIMIT - text.length);
  return context(text, lib.t(cfg, 'taskDone', { task: task.title, n: hint, min: minutes }) +
    (pausedWork ? lib.t(cfg, 'taskDonePaused', { lines: pausedWork }) : '') +
    (explainWork ? lib.t(cfg, 'taskDoneExplain', { lines: explainWork }) : '') +
    (split ? lib.t(cfg, 'taskDoneScope', { mine: split.mine, all: split.mine + split.other }) : ''));
}

module.exports = { task, hint, tryOut, done, setTaskMode };
