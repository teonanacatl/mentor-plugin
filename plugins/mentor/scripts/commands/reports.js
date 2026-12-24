'use strict';
// What was recorded: /mentor:status, review-week, progress, whats-new, forget.

const fs = require('fs');
const path = require('path');
const lib = require('../lib');
const { context } = require('./context');

// Why something may not work as expected: versions, options not used as typed, errors of the hooks.
function diagnostics(proj, cfg) {
  const manifest = path.join(__dirname, '..', '..', '.claude-plugin', 'plugin.json');
  const git = lib.gitTry(proj.dir, ['--version']).trim();
  const errors = lib.lastErrors(3);
  const problems = [
    ...(git ? [] : ['git is not on PATH: no try-first gate, no scope and no diff for the review']),
    ...lib.optionProblems(cfg),
    ...(errors.count ? [`${errors.count} errors in ${lib.ERROR_FILE}, the last ones:\n  - ${errors.last.map((l) => lib.shorten(l, 200)).join('\n  - ')}`] : []),
  ];
  return `Plugin ${JSON.parse(fs.readFileSync(manifest, 'utf8')).version} · Node ${process.version} · ${git || 'git missing'}\n` +
    `Problems: ${problems.length ? '\n- ' + problems.join('\n- ') : 'none'}`;
}

function status({ cfg, proj, state, task, save }) {
  if (task) save();
  return context(`${lib.statusLine(cfg, proj, state)}\nLearning journal: ${lib.LEARNING_FILE}\n` +
    `Events log: ${lib.EVENTS_FILE} (the user's text in it: ${cfg.logText ? 'kept' : 'not kept, only lengths'})\n` +
    `Focus topics: ${cfg.focusTopics || 'none'}\n` +
    `Activation: ${cfg.activation} · mode: ${lib.modeOf(cfg, state)} · shell guard: ${cfg.bashGuard} · ` +
    `an attempt needs ${cfg.minLines} changed lines of code\n` + diagnostics(proj, cfg));
}

const TOPICS_SHOWN = 8;
const ROWS_SHOWN = 10; // per table in the context, so one long topic leaves room for the others

function progress({ cfg, proj, state, now, task, save }, args) {
  if (task) save();
  const all = lib.progress();
  const status = lib.statusLine(cfg, proj, state);
  if (!all.length) return context(status, lib.t(cfg, 'progressNone'));
  lib.replaceFile(lib.PROGRESS_FILE, lib.progressFile(all, now));
  const wanted = args.trim().replace(/^#/, '').toLowerCase();
  const topics = wanted ? all.filter((t) => t.topic === wanted) : all;
  if (!topics.length) {
    return context(status, lib.t(cfg, 'progressNoTopic', { topic: args.trim(), topics: all.map((t) => t.topic).join(', ') }));
  }
  const words = { checkpoints: lib.t(cfg, 'progressCheckpoints'), hints: lib.t(cfg, 'progressHints'), checks: lib.t(cfg, 'progressChecks') };
  const lines = topics.slice(0, TOPICS_SHOWN).map((t) => '  ' + lib.progressLine(t, words));
  if (topics.length > TOPICS_SHOWN) lines.push(lib.t(cfg, 'progressMore', { n: topics.length - TOPICS_SHOWN }));
  const intro = `[mentor] Progress per topic, measured by the hooks over the whole history. The user already sees a summary; the full ` +
    `tables are in ${lib.PROGRESS_FILE}. Do not grade the user and do not call a trend from fewer than three measurements.\n\n`;
  return context(intro + lib.fitList(topics.map((t) => lib.progressSection(t, ROWS_SHOWN)), lib.CONTEXT_LIMIT - intro.length - status.length - 100, 'more topics in the file', '\n\n') +
    `\n${status}`, lib.t(cfg, 'progress', { lines: lines.join('\n'), file: lib.PROGRESS_FILE }));
}

function reviewWeek({ cfg, proj, state, now, task, save, commands }, args) {
  if (task) save();
  const days = Math.max(1, parseInt(args, 10) || 7);
  const j = lib.journalStats(now);
  const rest = `\nLearning journal: ${lib.LEARNING_FILE}\n` +
    `Today is ${lib.localDate(now)}. Repetition items due today or earlier: ${lib.dueRepeats(now)}. ` +
    `Transfer exercises due: ${j.transfers.due}.\n` +
    `Focus topics set by the user: ${cfg.focusTopics || 'none'}\n${lib.statusLine(cfg, proj, state)}`;
  // Turning mentor mode on and off per repo makes sense only with activation = marker.
  const names = commands.filter((c) => cfg.activation === 'marker' || !['enable', 'disable'].includes(c));
  return context(lib.stats(days, lib.CONTEXT_LIMIT - rest.length, names) + rest);
}

function whatsNew({ cfg, proj, state, now, task, save }, args) {
  if (task) save();
  lib.logEvent(proj, 'whats_new', lib.logText(cfg, args, 'arg', 120));
  const exists = fs.existsSync(lib.LEARNING_FILE);
  return context(
    `[mentor] What's-new check requested${args ? ` for: ${args}` : ''}. Today is ${lib.localDate(now)}. ` +
    `Learning journal: ${lib.LEARNING_FILE} (${exists ? 'exists' : 'not created yet; append creates it'}). ` +
    `Focus topics set by the user: ${cfg.focusTopics || 'none'}.\n${lib.statusLine(cfg, proj, state)}`);
}

function forget({ cfg, proj, state, now }, args) {
  const what = args.toLowerCase();
  if (what === 'all' || what === 'text' || /^\d+$/.test(what)) {
    const n = lib.forgetEvents(what, now);
    return context(lib.statusLine(cfg, proj, state), lib.t(cfg, what === 'text' ? 'forgottenText' : 'forgotten', { n }));
  }
  return context(lib.statusLine(cfg, proj, state), lib.t(cfg, 'forgetUsage'));
}

module.exports = { status, reviewWeek, progress, whatsNew, forget };
