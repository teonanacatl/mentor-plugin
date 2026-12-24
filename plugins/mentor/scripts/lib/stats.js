'use strict';
// The numbers of the weekly review.

const { EVENTS_FILE, localDateTime } = require('./io');
const { MAX_HINT, LEVELS } = require('./status');
const { CONTEXT_LIMIT, newest, newestThatFit, shorten } = require('./text');
const { MODES } = require('./config');
const { readEvents } = require('./events');
const { readJournal, journalStats } = require('./journal');

// A result older than keep_days has no title any more.
const titleOf = (e) => shorten(e.title) || (e.topics || []).join(', ') || '(no title)';

// Skill over time, from the whole log rather than the review window, and not judged by the assistant:
// the help each topic needed task by task (the highest hint level, oldest first), transfer
// exercises measured as real tasks, and checkpoints solved without AI.
function skillLines() {
  const all = readEvents(0);
  const done = all.filter((e) => e.type === 'task_done');
  const lines = [];
  // Checkpoints first: fixed difficulty, no AI, so the cleanest measure.
  const cps = all.filter((e) => e.type === 'checkpoint_done');
  // Topics in the order of their last use, so the ones left out of a long list are the oldest.
  const group = (map, topic, e) => {
    const list = map.get(topic) || [];
    map.delete(topic);
    map.set(topic, list.concat(e));
  };
  const byCp = new Map();
  for (const c of cps) group(byCp, c.topic, c);
  lines.push(`  - checkpoints without AI (the cleanest measure: same difficulty, no help): ${byCp.size
    ? newest([...byCp].map(([t, xs]) =>
      `${t}: ${newest(xs.map((c) => `${c.ts.slice(0, 10)} ${c.solved}/${c.total} in ${c.minutes} min`), 6, ' → ')}`), 8, '; ')
    : 'none yet (/mentor:checkpoint <topic>)'}`);
  // The help trend second: it also moves with how hard the tasks were, and the user picks hint levels.
  // The user's share of the changed lines, when part of them was not theirs: outside the scope,
  // or written by the assistant in explain mode. A task with explain stays in the trend with its share;
  // only one where the assistant wrote everything leaves it.
  const own = (e) => {
    const total = e.totalLines !== undefined ? e.totalLines : (e.scopeLines || 0) + (e.otherLines || 0);
    let mine = e.scopeLines !== undefined ? e.scopeLines : total;
    if (e.explainWork > 0) mine = Math.min(mine, Math.max(0, total - e.explainWork));
    return { mine, total };
  };
  const share = (e) => {
    if (e.scopeLines === undefined && !(e.explainWork > 0)) return '';
    const { mine, total } = own(e);
    return ` (${mine}/${total} lines yours)`;
  };
  const mark = (e) => `${e.hint || 0}${e.pausedWork > 0 ? '*' : ''}${share(e)}`;
  const byTopic = new Map();
  for (const d of done) {
    if (d.explainWork > 0 && own(d).mine === 0) continue;
    for (const t of d.topics || []) group(byTopic, t, d);
  }
  lines.push(`  - help needed per topic, task by task (highest hint level, oldest first; * = with code from a pause; ` +
    'tasks written entirely in explain mode left out; easier tasks also lower it): ' +
    (byTopic.size ? newest([...byTopic].map(([t, ds]) => `${t}: ${newest(ds.map(mark), 8, ' → ')}`), 12, '; ') : 'no tasks with topics yet (/mentor:task <title> #topic)'));
  const transfers = done.filter((d) => d.transfer);
  lines.push(`  - transfer exercises done as tasks: ${transfers.length ? newest(transfers.map((d) => `"${titleOf(d)}" hint ${mark(d)}`), 6, ', ') : 'none yet (/mentor:task <exercise> #transfer)'}`);
  // Comprehension checks after code the assistant wrote (explain mode, outside the scope), from the journal.
  const checks = {};
  for (const m of readJournal().matchAll(/^\s*- check:\s*(ok|miss)\s+(.+?)\s*$/gim)) {
    const t = m[2].toLowerCase();
    checks[t] = checks[t] || { ok: 0, miss: 0 };
    checks[t][m[1].toLowerCase()]++;
  }
  lines.push(`  - understanding of code the assistant wrote (check questions answered): ${Object.keys(checks).length
    ? newest(Object.entries(checks).map(([t, c]) => `${t}: ${c.ok} ok, ${c.miss} missed`), 12, '; ')
    : 'none recorded yet'}`);
  return lines;
}

// Plain-text summary of the last `days` days for the weekly review, in at most `room` characters.
function stats(days, room = CONTEXT_LIMIT) {
  const events = readEvents(Date.now() - days * 86400000);
  // Two repos with the same folder name get a short id so they do not blend together.
  const ids = {};
  for (const e of events) if (e.pid) (ids[e.project] = ids[e.project] || new Set()).add(e.pid);
  const label = (e) => (e.pid && ids[e.project] && ids[e.project].size > 1 ? `${e.project}#${e.pid.slice(0, 4)}` : e.project);

  const done = events.filter((e) => e.type === 'task_done');
  const pauses = events.filter((e) => e.type === 'pause');
  const chat = events.filter((e) => e.type === 'code_in_chat');
  // A task with code from a pause is not counted at any hint level: part of it may be the assistant's.
  // Explain-mode tasks are not either: there the assistant writes the code on purpose.
  const withPause = done.filter((e) => e.pausedWork > 0);
  // Hint levels count only tasks the user did without code from a pause or from explain mode;
  // explain switched on and off without the assistant writing anything does not matter.
  const counts = (e) => !(e.pausedWork > 0) && !(e.explainWork > 0);
  const explained = done.filter((e) => e.explainWork > 0);
  const byLevel = [0, 0, 0, 0, 0];
  for (const e of done) if (counts(e)) byLevel[Math.min(MAX_HINT, e.hint || 0)]++;
  const count = (type) => events.filter((e) => e.type === type).length;
  const workMinutes = done.reduce((sum, d) => sum + (d.minutes || 0), 0);
  const own = done.filter(counts);
  const median = (xs) => {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };
  const blocks = events.filter((e) => e.type === 'gate_block');
  // A block followed within five minutes by a pause in the same repo: the user went around it.
  const overridden = blocks.filter((b) => pauses.some((p) => p.pid === b.pid &&
    Date.parse(p.ts) >= Date.parse(b.ts) && Date.parse(p.ts) - Date.parse(b.ts) <= 5 * 60000)).length;
  const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : 'n/a');
  const j = journalStats(Date.now() - days * 86400000);
  const lines = [
    `[mentor] Stats for the last ${days} days (from ${EVENTS_FILE}):`,
    `- tasks started: ${count('task_start')}, closed: ${done.length}, abandoned: ${count('task_abandoned')}, work time on closed tasks: ${workMinutes} min`,
    `- outcome measures:`,
    ...skillLines(),
    `  - median work time per closed task: ${median(done.map((d) => d.minutes || 0)) ?? 'n/a'} min; ` +
      `mean highest hint level (own work only): ${own.length ? (own.reduce((s, d) => s + (d.hint || 0), 0) / own.length).toFixed(1) : 'n/a'}`,
    `  - false blocks (/mentor:wrong): ${count('false_block')} of ${blocks.length} gate stops (${pct(count('false_block'), blocks.length)}); ` +
      `stops followed by a pause within 5 min: ${overridden} (${pct(overridden, blocks.length)})`,
    `  - pauses per closed task: ${done.length ? (pauses.length / done.length).toFixed(1) : 'n/a'}`,
    `  - delayed recall (quizzes in the journal): ${j.quizzes.length ? newest(j.quizzes.map((q) => `${q.date} ${q.score}`), 8, ', ') : 'none'}`,
    `  - transfer exercises: ${j.transfers.solvedAlone} solved alone, ${j.transfers.withHints} with hints, ` +
      `${j.transfers.notSolved} not solved, ${j.transfers.open} open (${j.transfers.due} due)`,
    `- tasks closed by mode: ${MODES.map((m) => `${m} ${done.filter((d) => (d.mode || 'practice') === m).length}`).join(', ')}`,
    `- closed tasks by highest hint level (without work from pauses): ` +
      byLevel.map((n, i) => `${i} ${LEVELS.en[i]}: ${n}`).join(', '),
    `- closed with code written during a pause (not counted above): ${withPause.length}` +
      (withPause.length ? ` (${newest(withPause.map((e) => `"${titleOf(e)}" ${e.pausedWork} lines`), 6, ', ')})` : ''),
    `- closed with explain mode, the assistant writing on purpose (not counted above): ${explained.length}` +
      (explained.length ? ` (${newest(explained.map((e) => `"${titleOf(e)}" ${e.explainWork || 0} lines`), 6, ', ')})` : ''),
    `- hints requested: ${count('hint')}`,
    `- attempts described with /mentor:try: ${count('try')}`,
    `- "ready-made code" prompts stopped by the gate: ${count('gate_block')}`,
    `- file edits blocked: ${count('edit_block')}, attempts to change mentor's own state or settings blocked: ${count('tamper_block')}`,
    `- edits the assistant made outside the user's scope or in explain mode: ${count('assist_edit')}`,
    `- answers with a large block of new code while mentor mode was active: ${chat.length}` +
      (chat.length ? ` (${newest(chat.map((c) => `${c.lines} lines at hint ${c.hint}/${MAX_HINT}`), 6, ', ')})` : ''),
    `- what's-new checks: ${count('whats_new')}`,
    `- mentor mode disabled for a repo (/mentor:disable): ${count('disable')}`,
    `- pauses (/mentor:off): ${pauses.length}`,
  ];
  const at = (e) => localDateTime(Date.parse(e.ts));
  const left = room - lines.join('\n').length - 200; // for the lists below, the headings included
  if (pauses.length) lines.push(newestThatFit(pauses.map((p) => `  - ${at(p)} [${label(p)}] ${shorten(p.reason || '(text removed)')}`), left * 0.35));
  const persist = events.filter((e) => e.type === 'persist_write');
  if (persist.length) {
    lines.push(`- files with lasting instructions for the assistant written during pauses: ${persist.length}`);
    lines.push(newestThatFit(persist.map((p) => `  - ${at(p)} [${label(p)}] ${p.tool} ${p.file || '(name removed)'}`), left * 0.15));
  }
  if (done.length) {
    lines.push('- closed tasks:', newestThatFit(done.map((d) =>
      `  - ${at(d).slice(0, 10)} [${label(d)}] "${titleOf(d)}" · hint ${d.hint}/${MAX_HINT} · ${d.minutes} min` +
      (d.learned ? ` · user's note: ${shorten(d.learned, 300)}` : '')), left * 0.5));
  }
  return lines.join('\n');
}

module.exports = { stats };
