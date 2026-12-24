'use strict';
// Skill trend and outcome measures.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { setup, lines, ctx } = require('./helpers');

test('outcome measures: overridden stops, recall from quizzes, transfer results', () => {
  const s = setup();
  s.prompt('napisz to');
  s.prompt('/mentor:off deadline za godzinę');
  fs.writeFileSync(path.join(s.data, 'LEARNING.md'), [
    `## Quiz ${new Date().getFullYear()}-01-01`, '- score: 1/4',
    '## Quiz 2999-01-01', '- score: 9/9',
    '- [x] transfer: walidacja maski (solved alone 2026-11-01)',
    '- [x] transfer: parser nagłówka (with hints 2026-11-01)',
    '- [x] transfer: kata z rekurencją (skipped: za łatwe)',
    '- [ ] transfer: drugi parser (due 2000-01-01)',
    '- [ ] transfer: trzeci parser (due 2999-01-01)',
  ].join('\n'));
  const review = ctx(s.prompt('/mentor:review-week 400'));
  assert.match(review, /stops followed by a pause within 5 min: 1 \(100%\)/);
  assert.match(review, /delayed recall \(quizzes in the journal\): .*1\/4/);
  assert.match(review, /transfer exercises: 1 solved alone, 1 with hints, 0 not solved, 2 open \(1 due\)/);
  assert.match(review, /Transfer exercises due: 1/);
});

test('a quiz without a score does not take the score of the next one', () => {
  const s = setup();
  fs.mkdirSync(s.data, { recursive: true });
  fs.writeFileSync(path.join(s.data, 'LEARNING.md'), [
    '## Quiz 2999-01-01', '- rxjs: interrupted', '', '## 2999-01-02 — other entry', '- hints: 0/4', '',
    '## Quiz 2999-01-08', '- score: 3/4',
  ].join('\n'));
  assert.match(ctx(s.prompt('/mentor:review-week')), /delayed recall \(quizzes in the journal\): 2999-01-08 3\/4\n/);
});

test('comprehension checks recorded in the journal are summed per topic', () => {
  const s = setup();
  fs.mkdirSync(s.data, { recursive: true });
  fs.writeFileSync(path.join(s.data, 'LEARNING.md'), '- check: ok rxjs\n- check: miss rxjs\n- check: ok rxjs\n- check: ok di\n');
  assert.match(ctx(s.prompt('/mentor:review-week')), /understanding of code Claude wrote.*rxjs: 2 ok, 1 missed; di: 1 ok, 0 missed/);
});

test('the help each topic needs is shown task by task; transfer tasks are measured', () => {
  const s = setup();
  s.env.CLAUDE_PLUGIN_OPTION_FOCUS_TOPICS = 'RxJS, signals';
  for (const hints of [3, 2, 1]) {
    s.prompt('/mentor:task operator switchMap w RxJS');
    for (let i = 0; i < hints; i++) s.prompt('/mentor:hint');
    s.prompt('/mentor:done');
  }
  s.prompt('/mentor:task ćwiczenie: drugi strumień #transfer #rxjs');
  s.prompt('/mentor:done');
  const review = ctx(s.prompt('/mentor:review-week'));
  assert.match(review, /help needed per topic.*rxjs: 3 → 2 → 1 → 0/);
  assert.match(review, /transfer exercises done as tasks: "ćwiczenie: drugi strumień" hint 0/);
});

test('a task that used explain stays in the trend with the user\'s share of the lines', () => {
  const s = setup();
  // 1. Explain switched on and off without Claude writing anything: counted normally.
  s.prompt('/mentor:task parser 1 #parsing');
  s.append('a.js', lines(30, 'mine'));
  s.prompt('/mentor:mode explain');
  s.prompt('/mentor:mode practice');
  s.prompt('/mentor:hint');
  s.prompt('/mentor:done');
  // 2. 30 lines of the user's and 5 by Claude in explain mode: in the trend with the share.
  s.prompt('/mentor:task parser 2 #parsing');
  s.append('b.js', lines(30, 'mine too'));
  s.prompt('/mentor:mode explain');
  s.append('c.js', lines(5, 'claude'));
  s.prompt('/mentor:mode practice');
  s.prompt('/mentor:done');
  // 3. Everything by Claude: left out of the trend.
  s.prompt('/mentor:task parser 3 #parsing --mode explain');
  s.append('d.js', lines(10, 'all claude'));
  s.prompt('/mentor:done');
  const review = ctx(s.prompt('/mentor:review-week'));
  assert.match(review, /parsing: 1 → 0 \(30\/35 lines yours\)(;|\n)/);
  assert.match(review, /closed tasks by highest hint level \(without work from pauses\): 0 none: 0, 1 direction: 1/,
    'only the task without Claude\'s code counts as the user\'s own');
  assert.match(review, /closed with explain mode.*: 2 \("parser 2" 5 lines, "parser 3" 10 lines\)/);
});
