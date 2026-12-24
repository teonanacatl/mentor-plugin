'use strict';
// When mentor mode applies and how: /mentor:off, on, mode, enable, disable.

const fs = require('fs');
const path = require('path');
const lib = require('../lib');
const { context } = require('./context');
const { setTaskMode } = require('./tasks');

// Normal mode is a pause without an end; this stands in for "never".
const NEVER_MS = 10 * 365 * 86400000;

// The pause rule shared by /mentor:off and /mentor:mode normal: a reason, longer from the third pause of a day.
function checkPauseReason(cfg, reason, now, emptyKey) {
  if (!reason) lib.blockPrompt(lib.t(cfg, emptyKey));
  const today = lib.pausesToday(now);
  if (today >= lib.PAUSES_BEFORE_LONG_REASON && reason.length < lib.LONG_REASON) {
    lib.blockPrompt(lib.t(cfg, 'offNeedsLonger', { n: today + 1, need: lib.LONG_REASON }));
  }
  return today;
}

function off({ cfg, proj, state, now, task, save }, args) {
  const today = checkPauseReason(cfg, args, now, 'offNeedsReason');
  const until = now + cfg.offMinutes * 60000;
  lib.startPause(proj, cfg, state, args, until);
  lib.logEvent(proj, 'pause', { reason: args, minutes: cfg.offMinutes, task: task ? task.title : null, today: today + 1 });
  save();
  return context(lib.statusLine(cfg, proj, state), lib.t(cfg, 'paused', { time: lib.fmtTime(cfg, until), reason: args }));
}

function on({ cfg, proj, state, now, paused, save }) {
  if (paused) lib.endPause(proj, cfg, state, false, now);
  save();
  return context(lib.statusLine(cfg, proj, state), lib.t(cfg, paused ? 'resumed' : 'alreadyActive'));
}

function mode(ctx, args) {
  const { cfg, proj, state, now, paused, task, save } = ctx;
  const [word = '', ...restWords] = args.split(/\s+/);
  const wanted = word.toLowerCase();
  const reason = restWords.join(' ').trim();
  if (wanted === 'normal') {
    const today = checkPauseReason(cfg, reason, now, 'modeNeedsReason');
    lib.startPause(proj, cfg, state, reason, now + NEVER_MS, true);
    lib.logEvent(proj, 'pause', { reason, mode: 'normal', indefinite: true, task: task ? task.title : null, today: today + 1 });
    save();
    return context(lib.statusLine(cfg, proj, state), lib.t(cfg, 'modeNormal', { reason }));
  }
  if (!lib.MODES.includes(wanted)) {
    return context(lib.statusLine(cfg, proj, state), lib.t(cfg, 'modeUnknown', { mode: lib.modeOf(cfg, state) }));
  }
  // Explain belongs to one task, never the repo: otherwise every next task would start in it.
  if (wanted === 'explain' && !task) return context(lib.statusLine(cfg, proj, state), lib.t(cfg, 'explainNeedsTask'));
  if (paused && state.pause.indefinite) lib.endPause(proj, cfg, state, false, now);
  const explained = task ? setTaskMode(ctx, wanted) : 0;
  if (wanted !== 'explain') state.mode = wanted;
  lib.logEvent(proj, 'mode', { mode: wanted, task: task ? task.title : null, ...(explained ? { explainWork: explained } : {}) });
  save();
  return context(lib.statusLine(cfg, proj, state), lib.t(cfg, 'modeSet', { mode: wanted }) +
    (explained ? lib.t(cfg, 'explainEnded', { lines: explained }) : ''));
}

function setEnabled({ cfg, proj, state, save }, on) {
  if (cfg.activation === 'always') return context(lib.statusLine(cfg, proj, state), lib.t(cfg, 'activationAlways'));
  state.enabled = on;
  lib.logEvent(proj, on ? 'enable' : 'disable');
  save();
  const marker = fs.existsSync(path.join(proj.home, lib.MARKER));
  const msg = on ? 'enabled' : marker ? 'disabledMarker' : 'disabled';
  return context(lib.statusLine(cfg, proj, state), lib.t(cfg, msg));
}

module.exports = { off, on, mode, setEnabled };
