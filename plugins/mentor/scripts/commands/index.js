'use strict';
// The /mentor:* commands by name.

const tasks = require('./tasks');
const modes = require('./modes');
const checks = require('./checks');
const reports = require('./reports');

module.exports = {
  task: tasks.task,
  hint: tasks.hint,
  try: tasks.tryOut,
  done: tasks.done,
  off: modes.off,
  on: modes.on,
  mode: modes.mode,
  enable: (ctx) => modes.setEnabled(ctx, true),
  disable: (ctx) => modes.setEnabled(ctx, false),
  wrong: checks.wrong,
  checkpoint: checks.checkpoint,
  status: reports.status,
  'review-week': reports.reviewWeek,
  'whats-new': reports.whatsNew,
  progress: reports.progress,
  forget: reports.forget,
};
