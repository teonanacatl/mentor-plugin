'use strict';
// The numbers of the weekly review.

const { EVENTS_FILE, localDateTime } = require('./io');
const { MAX_HINT, LEVELS } = require('./status');
const { CONTEXT_LIMIT, newest, newestThatFit, shorten } = require('./text');
const { MODES } = require('./config');
const { readEvents } = require('./events');
const { journalStats } = require('./journal');
const { skillData, own, hintMark } = require('./skill');

// A result older than keep_days has no title any more.
const titleOf = (e) => shorten(e.title) || (e.topics || []).join(', ') || '(no title)';

// Skill over time, from the whole log rather than the review window.
function skillLines() {
  const { checkpoints, tasks, checks, transfers } = skillData();
  const share = (e) => {
    const { mine, total, shared } = own(e);
    return shared ? ` (${mine}/${total} lines yours)` : '';
  };
  const mark = (e) => hintMark(e) + share(e);
  return [
    // Checkpoints first: fixed difficulty, no AI, so the cleanest measure.
    `  - checkpoints without AI (the cleanest measure: same difficulty, no help): ${checkpoints.size
      ? newest([...checkpoints].map(([t, xs]) =>
        `${t}: ${newest(xs.map((c) => `${c.ts.slice(0, 10)} ${c.solved}/${c.total} in ${c.minutes} min`), 6, ' → ')}`), 8, '; ')
      : 'none yet (/mentor:checkpoint <topic>)'}`,
    // The help trend second: it also moves with how hard the tasks were, and the user picks hint levels.
    '  - help needed per topic, task by task (highest hint level, oldest first; * = with code from a pause; ' +
      'tasks written entirely in explain mode left out; easier tasks also lower it): ' + (tasks.size
      ? newest([...tasks].map(([t, ds]) => `${t}: ${newest(ds.map(mark), 8, ' → ')}`), 12, '; ')
      : 'no tasks with topics yet (/mentor:task <title> #topic)'),
    `  - transfer exercises done as tasks: ${transfers.length
      ? newest(transfers.map((d) => `"${titleOf(d)}" hint ${mark(d)}`), 6, ', ') : 'none yet (/mentor:task <exercise> #transfer)'}`,
    `  - understanding of code the assistant wrote (check questions answered): ${checks.size
      ? newest([...checks].map(([t, c]) => `${t}: ${c.ok} ok, ${c.miss} missed`), 12, '; ') : 'none recorded yet'}`,
  ];
}

// What the pilot of a rule or a command is judged by: which gate rule stops wrongly, and which
// commands nobody uses.
function usageLines(events, commands) {
  const tally = (list, key) => {
    const n = new Map();
    for (const e of list) n.set(e[key], (n.get(e[key]) || 0) + 1);
    return n;
  };
  const show = (map, text) => [...map].sort((a, b) => b[1] - a[1]).map(text).join(', ');
  const stops = events.filter((e) => e.type === 'gate_block' && e.rule);
  const takenBack = new Set(events.filter((e) => e.type === 'false_block').map((e) => e.blockedAt));
  const wrong = tally(stops.filter((e) => takenBack.has(e.ts)), 'rule');
  const ever = tally(readEvents(0).filter((e) => e.type === 'command'), 'name');
  const never = commands.filter((c) => !ever.has(c));
  return {
    rules: stops.length ? [`  - gate stops by rule (false ones in brackets): ${show(tally(stops, 'rule'), ([r, n]) => `${r} ${n} (${wrong.get(r) || 0})`)}`] : [],
    commands: commands.length ? [`- commands used: ${show(tally(events.filter((e) => e.type === 'command'), 'name'), ([c, n]) => `${c} ${n}`) || 'none'}` +
      (never.length ? `; never used in the whole log: ${never.join(', ')}` : '')] : [],
  };
}

// Plain-text summary of the last `days` days for the weekly review, in at most `room` characters.
function stats(days, room = CONTEXT_LIMIT, commands = []) {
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
  const alone = done.filter(counts);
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
  const usage = usageLines(events, commands);
  const lines = [
    `[mentor] Stats for the last ${days} days (from ${EVENTS_FILE}):`,
    `- tasks started: ${count('task_start')}, closed: ${done.length}, abandoned: ${count('task_abandoned')}, work time on closed tasks: ${workMinutes} min`,
    `- outcome measures:`,
    ...skillLines(),
    `  - median work time per closed task: ${median(done.map((d) => d.minutes || 0)) ?? 'n/a'} min; ` +
      `mean highest hint level (own work only): ${alone.length ? (alone.reduce((s, d) => s + (d.hint || 0), 0) / alone.length).toFixed(1) : 'n/a'}`,
    `  - false blocks (/mentor:wrong): ${count('false_block')} of ${blocks.length} gate stops (${pct(count('false_block'), blocks.length)}); ` +
      `stops followed by a pause within 5 min: ${overridden} (${pct(overridden, blocks.length)})`,
    ...usage.rules,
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
    ...usage.commands,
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
