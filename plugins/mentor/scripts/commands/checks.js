'use strict';
// /mentor:checkpoint, the test without AI, and /mentor:wrong, which takes back a stop of the gate.

const lib = require('../lib');
const { context } = require('./context');

// /mentor:wrong takes back a block from at most this long ago.
const WRONG_WINDOW_MS = 30 * 60000;

function wrong({ cfg, proj, state, now, save }, args) {
  // Takes back the last gate stop in this repo: logged as a false block, the next prompt passes.
  const recent = lib.readEvents(now - WRONG_WINDOW_MS).filter((e) => e.pid === proj.id);
  const takenBack = new Set(recent.filter((e) => e.type === 'false_block').map((e) => e.blockedAt));
  const last = recent.filter((e) => e.type === 'gate_block' && !takenBack.has(e.ts)).pop();
  if (!last) return context(lib.statusLine(cfg, proj, state), lib.t(cfg, 'wrongNothing'));
  state.passOnce = true;
  lib.logEvent(proj, 'false_block', { blockedAt: last.ts, ...lib.logText(cfg, args, 'why') });
  save();
  return context(lib.statusLine(cfg, proj, state), lib.t(cfg, 'wrongNoted'));
}

function checkpoint({ cfg, proj, state, now, save }, args) {
  // A short test without AI: start with a topic, finish with the score. Logged with the time,
  // so the trend per topic does not depend on how the assistant grades anything.
  const done = args.match(/^done\s+(\d+)\s*\/\s*(\d+)(?:\s+(\d+)\s*(?:min)?)?\s*$/i);
  if (done) {
    const cp = state.checkpoint;
    if (!cp) return context(lib.statusLine(cfg, proj, state), lib.t(cfg, 'checkpointNone'));
    const solved = Number(done[1]);
    const total = Number(done[2]);
    // The solving time: given by the user, else until the answers were pasted (the first long
    // prompt), not until the end of the assistant's checking.
    const minutes = done[3] ? Number(done[3]) : Math.round(((cp.answeredAt || now) - cp.startedAt) / 60000);
    lib.logEvent(proj, 'checkpoint_done', { topic: cp.topic, solved, total, minutes });
    lib.appendLearning(`## Checkpoint ${cp.topic} ${lib.localDate(now)}\n- result: ${solved}/${total} in ${minutes} min, without AI\n`);
    state.checkpoint = null;
    save();
    return context(`[mentor] Checkpoint on "${cp.topic}" finished: ${solved}/${total} in ${minutes} min, without AI. ` +
      `Recorded in the log and the journal ${lib.LEARNING_FILE}.\n${lib.statusLine(cfg, proj, state)}`,
    lib.t(cfg, 'checkpointDone', { topic: cp.topic, solved, total, min: minutes }));
  }
  const topic = args.trim().replace(/^#\s*/, '').toLowerCase(); // "#rxjs" as in /mentor:task
  if (!topic) return context(lib.statusLine(cfg, proj, state), lib.t(cfg, 'checkpointUsage'));
  state.checkpoint = { topic, startedAt: now };
  lib.logEvent(proj, 'checkpoint_start', { topic });
  save();
  const previous = lib.readEvents(0).filter((e) => e.type === 'checkpoint_done' && e.topic === topic);
  return context(`[mentor] Checkpoint started on "${topic}". ` +
    (previous.length ? `Earlier checkpoints on it: ${previous.map((p) => `${p.ts.slice(0, 10)} ${p.solved}/${p.total} in ${p.minutes} min`).join(', ')}. ` +
      'Make the exercises as hard as last time, but different.' : 'This is the first one on this topic: it is the baseline.') +
    `\n${lib.statusLine(cfg, proj, state)}`, lib.t(cfg, 'checkpointStarted', { topic }));
}

module.exports = { wrong, checkpoint };
