'use strict';
// Work that came from elsewhere: other authors, branches, pauses.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { setup, commit, lines, ctx } = require('./helpers');

test("someone else's commits and a branch switch are not the user's attempt", () => {
  const s = setup();
  s.prompt('/mentor:task po pullu');
  s.append('colleague.js', lines(10, 'colleague'));
  execFileSync('git', ['add', '-A'], { cwd: s.repo });
  execFileSync('git', ['-c', 'user.name=k', '-c', 'user.email=kolega@firma', 'commit', '-qm', 'their work'], { cwd: s.repo });
  assert.strictEqual(s.prompt('napisz to').code, 2, 'a commit by another author does not count');
  const review = ctx(s.prompt('/mentor:done'));
  assert.doesNotMatch(review, /colleague 0/);
  assert.match(review, /moved: a commit by kolega@firma came in/);

  const b = setup();
  execFileSync('git', ['checkout', '-qb', 'feature'], { cwd: b.repo });
  b.append('feature.js', lines(10, 'old branch work'));
  commit(b.repo, 'feature from last week');
  execFileSync('git', ['checkout', '-q', '-'], { cwd: b.repo });
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2500); // the task starts seconds after the branch's commit
  b.prompt('/mentor:task na mainie');
  execFileSync('git', ['checkout', '-q', 'feature'], { cwd: b.repo });
  assert.strictEqual(b.prompt('napisz to').code, 2, 'switching to a branch with older commits is not an attempt');
  b.append('app.js', lines(3, 'my change'));
  assert.strictEqual(b.prompt('napisz to').code, 0);

  for (const cmd of ['git pull', 'git merge origin/main', 'git rebase main', 'git cherry-pick abc123']) {
    assert.strictEqual(s.decision('Bash', { command: cmd }), 'ask', `should ask: ${cmd}`);
  }
});

test('code written during a pause is not the user\'s attempt and is reported apart', () => {
  const s = setup();
  s.prompt('/mentor:task parser');
  s.prompt('/mentor:off normalny tryb na chwilę');
  s.append('parser.js', lines(12, 'written by Claude in the pause'));
  s.prompt('/mentor:on');
  assert.strictEqual(s.prompt('napisz resztę').code, 2, 'the gate stays closed after the pause');
  s.append('app.js', lines(3, 'mine'));
  assert.strictEqual(s.prompt('napisz resztę').code, 0, 'own work after the pause opens it');

  const done = s.prompt('/mentor:done');
  assert.match(done.json.systemMessage, /12 linii z pauzy/);
  assert.match(ctx(done), /12 lines in parser\.js changed while mentor mode was paused/);
  assert.match(ctx(done), /parser\.js \| \+12 -0 \(new, untracked\) \(changed during a pause/);
  assert.match(fs.readFileSync(path.join(s.data, 'LEARNING.md'), 'utf8'), /12 lines changed during a pause/);
  const review = ctx(s.prompt('/mentor:review-week'));
  assert.match(review, /hint level \(without work from pauses\): 0 none: 0/);
  assert.match(review, /closed with code written during a pause \(not counted above\): 1 \("parser" 12 lines\)/);
});

test('work before a pause still counts; commits made in the pause do not', () => {
  const s = setup();
  s.prompt('/mentor:task przed pauzą');
  s.append('app.js', lines(4, 'mine before'));
  s.prompt('/mentor:off hotfix gdzie indziej');
  s.append('claude.js', lines(10, 'pause'));
  commit(s.repo, 'committed in the pause');
  const st = s.state();
  st.pause.until = Date.now() - 1000; // the pause runs out on its own
  s.writeState(st);
  assert.strictEqual(s.prompt('napisz resztę').code, 0, 'the earlier attempt keeps the gate open');
  assert.strictEqual(s.state().task.pausedWork, 10);
  assert.ok(s.events().some((e) => e.type === 'resume' && e.auto && e.pausedWork === 10));
});

test('/mentor:done during a pause does not credit the pause to the user', () => {
  const s = setup();
  s.prompt('/mentor:task parser #parsing');
  s.prompt('/mentor:off normalny tryb na chwilę');
  s.append('parser.js', lines(100, 'written in the pause'));
  const done = s.prompt('/mentor:done');
  assert.match(done.json.systemMessage, /100 linii z pauzy/);
  const event = s.events().find((e) => e.type === 'task_done');
  assert.strictEqual(event.pausedWork, 100);
  assert.match(ctx(s.prompt('/mentor:review-week')), /hint level \(without work from pauses\): 0 none: 0/);
});

test('a task started during a pause does not inherit the work from before it', () => {
  const s = setup();
  s.prompt('/mentor:task pierwsze');
  s.prompt('/mentor:off normalny tryb na chwilę');
  s.append('pause.js', lines(80, 'before the second task'));
  s.prompt('/mentor:task drugie');
  s.prompt('/mentor:on');
  s.append('app.js', lines(5, 'mine'));
  s.prompt('/mentor:done');
  const event = s.events().filter((e) => e.type === 'task_done').pop();
  assert.deepStrictEqual([event.title, event.pausedWork, event.totalLines], ['drugie', 0, 5]);
  assert.strictEqual(s.events().find((e) => e.type === 'resume').pausedWork, 80, 'the pause as a whole still shows all of it');
});
