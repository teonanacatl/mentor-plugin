'use strict';
// /mentor:progress: the measures of skill per topic, over the whole history.

const { localDate } = require('./io');
const { shorten } = require('./text');
const { skillData, own, hintMark } = require('./skill');

const cell = (text) => String(text).replace(/\s+/g, ' ').replace(/\|/g, '\\|');
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${' --- |'.repeat(head.length)}`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');
const day = (e) => localDate(Date.parse(e.ts));

// One entry per topic, the most recently used first.
function progress() {
  const { checkpoints, tasks, checks } = skillData();
  const last = (xs) => (xs.length ? xs[xs.length - 1].ts : '');
  return [...new Set([...checkpoints.keys(), ...tasks.keys(), ...checks.keys()])]
    .map((topic) => ({ topic, checkpoints: checkpoints.get(topic) || [], tasks: tasks.get(topic) || [], checks: checks.get(topic) || null }))
    .sort((a, b) => {
      const at = (t) => (last(t.checkpoints) > last(t.tasks) ? last(t.checkpoints) : last(t.tasks));
      return at(a) === at(b) ? 0 : at(a) > at(b) ? -1 : 1;
    });
}

// The numbers of one topic in a row, for the screen; `words` are the labels in the user's language.
function progressLine(t, words) {
  const trend = (xs) => (xs.length > 8 ? '… → ' : '') + xs.slice(-8).join(' → ');
  return `${t.topic}: ` + [
    t.checkpoints.length ? `${words.checkpoints} ${trend(t.checkpoints.map((c) => `${c.solved}/${c.total}`))}` : '',
    t.tasks.length ? `${words.hints} ${trend(t.tasks.map(hintMark))}` : '',
    t.checks ? `${words.checks} ${t.checks.ok}/${t.checks.ok + t.checks.miss}` : '',
  ].filter(Boolean).join(' · ');
}

// The tables of one topic; with `rows`, only the newest ones of each.
function progressSection(t, rows = Infinity) {
  const newestRows = (head, all) => table(head, all.slice(-rows)) +
    (all.length > rows ? `\n(… ${all.length - rows} earlier rows in the file)` : '');
  const lines = (e) => {
    const { mine, total, shared } = own(e);
    return shared ? `${mine}/${total}` : total || '';
  };
  return [
    `## ${t.topic}`,
    t.checkpoints.length ? 'Checkpoints without AI\n\n' + newestRows(['date', 'solved', 'time'],
      t.checkpoints.map((c) => [day(c), `${c.solved}/${c.total}`, `${c.minutes} min`])) : '',
    t.tasks.length ? 'Tasks\n\n' + newestRows(['date', 'task', 'highest hint', 'your lines', 'kind'],
      t.tasks.map((e) => [day(e), shorten(e.title) || '(no title)', hintMark(e), lines(e), (e.mode || 'practice') + (e.transfer ? ', transfer' : '')])) : '',
    t.checks ? `Code written by the assistant: ${t.checks.ok} of ${t.checks.ok + t.checks.miss} check questions answered right.` : '',
  ].filter(Boolean).join('\n\n');
}

const progressFile = (topics, now) => [
  '# Progress',
  `Written by /mentor:progress on ${localDate(now)} from the events log and the learning journal, and overwritten each time.`,
  'Checkpoints are the cleanest measure: the same difficulty, no help. The hint level (0 alone, 4 sketch) also falls when ' +
    'tasks get easier. `*` marks a task with code from a pause; tasks the assistant wrote entirely are left out.',
  ...topics.map((t) => progressSection(t)),
].join('\n\n') + '\n';

module.exports = { progress, progressLine, progressSection, progressFile };
