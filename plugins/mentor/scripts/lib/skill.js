'use strict';
// What the log and the journal say about skill over time. Not judged by the assistant.

const { readEvents } = require('./events');
const { readJournal } = require('./journal');

// Topics in the order of their last use, so the ones left out of a long list are the oldest.
function add(map, topic, item) {
  const list = map.get(topic) || [];
  map.delete(topic);
  map.set(topic, list.concat(item));
}

// The user's share of the changed lines, when part of them was not theirs: outside the scope,
// or written by the assistant in explain mode.
function own(e) {
  const total = e.totalLines !== undefined ? e.totalLines : (e.scopeLines || 0) + (e.otherLines || 0);
  let mine = e.scopeLines !== undefined ? e.scopeLines : total;
  if (e.explainWork > 0) mine = Math.min(mine, Math.max(0, total - e.explainWork));
  return { mine, total, shared: e.scopeLines !== undefined || e.explainWork > 0 };
}

// The highest hint level of a task; * = part of the code was written during a pause.
const hintMark = (e) => `${e.hint || 0}${e.pausedWork > 0 ? '*' : ''}`;

// Per topic, over the whole history: checkpoints (no AI, the same difficulty), the help each task
// needed, and check questions after code the assistant wrote. A task with explain mode stays with
// the user's share; only one where the assistant wrote everything leaves the trend.
function skillData() {
  const data = { checkpoints: new Map(), tasks: new Map(), checks: new Map(), transfers: [] };
  for (const e of readEvents(0)) {
    if (e.type === 'checkpoint_done') add(data.checkpoints, e.topic, e);
    if (e.type !== 'task_done') continue;
    if (e.transfer) data.transfers.push(e);
    if (e.explainWork > 0 && own(e).mine === 0) continue;
    for (const t of e.topics || []) add(data.tasks, t, e);
  }
  for (const m of readJournal().matchAll(/^\s*- check:\s*(ok|miss)\s+(.+?)\s*$/gim)) {
    const topic = m[2].toLowerCase();
    const c = data.checks.get(topic) || { ok: 0, miss: 0 };
    c[m[1].toLowerCase()]++;
    data.checks.set(topic, c);
  }
  return data;
}

module.exports = { skillData, own, hintMark };
