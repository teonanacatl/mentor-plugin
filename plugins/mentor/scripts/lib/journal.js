'use strict';
// The learning journal.

const fs = require('fs');
const { LEARNING_FILE, ensureDir, localDate } = require('./io');

function readJournal() {
  try {
    return fs.readFileSync(LEARNING_FILE, 'utf8');
  } catch {
    return '';
  }
}

const isDue = (line, today) => {
  const due = line.match(/due (\d{4}-\d{2}-\d{2})/);
  return !due || due[1] <= today;
};

// Open repetition items due today or earlier: `- [ ] repeat: topic (box N, due YYYY-MM-DD)`;
// an item without a due date is due.
function dueRepeats(now = Date.now()) {
  const today = localDate(now);
  return readJournal().split('\n').filter((l) => /^\s*- (\[ \] )?repeat:/.test(l) && isDue(l, today)).length;
}

// Learning evidence from the journal, apart from activity: quiz scores and transfer exercises
// (`- [ ] transfer: … (due …)`, ticked as `- [x] transfer: … (solved alone|with hints|not solved YYYY-MM-DD)`).
function journalStats(sinceMs, now = Date.now()) {
  const text = readJournal();
  const since = localDate(sinceMs);
  const today = localDate(now);
  const quizzes = [];
  for (const section of text.split(/^(?=## )/m)) {
    const quiz = section.match(/^## Quiz (\d{4}-\d{2}-\d{2})/);
    const score = section.match(/^- score: (\d+\s*\/\s*\d+)/m);
    if (quiz && score && quiz[1] >= since) quizzes.push({ date: quiz[1], score: score[1].replace(/\s/g, '') });
  }
  const t = { solvedAlone: 0, withHints: 0, notSolved: 0, skipped: 0, open: 0, due: 0 };
  for (const line of text.split('\n')) {
    if (!/^\s*- \[[ x]\] transfer:/.test(line)) continue;
    if (/^\s*- \[ \]/.test(line)) {
      t.open++;
      if (isDue(line, today)) t.due++;
    } else if (/solved alone/.test(line)) t.solvedAlone++;
    else if (/with hints/.test(line)) t.withHints++;
    else if (/skipped/.test(line)) t.skipped++;
    else t.notSolved++;
  }
  return { quizzes, transfers: t };
}

// The user's explicit topic profile, read from the Leitner boxes: what they already have
// (box 4–5 or mastered) and what is still weak (box 1). The assistant adapts the size of its steps.
// The last entry of a topic counts: a mastered topic that came back as box 1 is weak again.
function topicProfile() {
  const topics = new Map();
  for (const line of readJournal().split('\n')) {
    const m = line.match(/^\s*- (?:\[([ x])\] )?repeat:\s*(.+?)\s*(?:\(([^()]*\b(?:box|due|mastered)\b[^()]*)\))?\s*$/);
    if (!m) continue;
    const key = m[2].toLowerCase();
    const box = Number(((m[3] || '').match(/box (\d)/) || [])[1] || 1);
    topics.delete(key); // so the order follows the last entries
    topics.set(key, { name: m[2], strong: m[1] === 'x' || box >= 4, weak: box <= 1 });
  }
  const all = [...topics.values()];
  const names = (list) => list.map((x) => x.name).slice(-6);
  return { strong: names(all.filter((x) => x.strong)), weak: names(all.filter((x) => !x.strong && x.weak)) };
}

function appendLearning(entry) {
  ensureDir();
  if (!fs.existsSync(LEARNING_FILE)) {
    fs.writeFileSync(LEARNING_FILE, '# Learning journal\n\nWritten by the mentor plugin (/mentor:done, /mentor:review-week).\n');
  }
  fs.appendFileSync(LEARNING_FILE, '\n' + entry.trim() + '\n');
}

module.exports = { readJournal, dueRepeats, journalStats, topicProfile, appendLearning };
