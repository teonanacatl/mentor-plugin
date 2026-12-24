'use strict';
// What was recorded: /mentor:status, review-week, whats-new, forget.

const fs = require('fs');
const lib = require('../lib');
const { context } = require('./context');

function status({ cfg, proj, state, task, save }) {
  if (task) save();
  return context(`${lib.statusLine(cfg, proj, state)}\nLearning journal: ${lib.LEARNING_FILE}\n` +
    `Events log: ${lib.EVENTS_FILE} (the user's text in it: ${cfg.logText ? 'kept' : 'not kept, only lengths'})\n` +
    `Focus topics: ${cfg.focusTopics || 'none'}\n` +
    `Activation: ${cfg.activation} · mode: ${lib.modeOf(cfg, state)} · shell guard: ${cfg.bashGuard} · ` +
    `an attempt needs ${cfg.minLines} changed lines of code`);
}

function reviewWeek({ cfg, proj, state, now, task, save }, args) {
  if (task) save();
  const days = Math.max(1, parseInt(args, 10) || 7);
  const j = lib.journalStats(now);
  const rest = `\nLearning journal: ${lib.LEARNING_FILE}\n` +
    `Today is ${lib.localDate(now)}. Repetition items due today or earlier: ${lib.dueRepeats(now)}. ` +
    `Transfer exercises due: ${j.transfers.due}.\n` +
    `Focus topics set by the user: ${cfg.focusTopics || 'none'}\n${lib.statusLine(cfg, proj, state)}`;
  return context(lib.stats(days, lib.CONTEXT_LIMIT - rest.length) + rest);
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

module.exports = { status, reviewWeek, whatsNew, forget };
