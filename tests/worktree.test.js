'use strict';
// A session can move to another worktree of its repository: the hooks then get a new cwd, while
// the project dir stays where the session started. Task, hints and pause go along.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { setup, commit, lines, ctx } = require('./helpers');

// Adds a worktree where the app puts them; `s.cwd` is not moved yet.
function addWorktree(s, dir = path.join(s.repo, '.claude', 'worktrees', 'wt1')) {
  execFileSync('git', ['worktree', 'add', '-q', '-b', 'wt1', dir], { cwd: s.repo, stdio: 'ignore' });
  return dir;
}

test('work in a worktree entered during the session is the attempt and gets reviewed', () => {
  const s = setup();
  s.prompt('/mentor:task parser');
  s.prompt('/mentor:hint');
  const wt = addWorktree(s);
  s.cwd = wt;
  s.stop({ last_assistant_message: 'ok' }); // the turn that entered the worktree ends
  assert.strictEqual(s.prompt('napisz to').code, 2, 'nothing written yet');
  fs.appendFileSync(path.join(wt, 'app.js'), lines(4, 'in the worktree'));
  assert.strictEqual(s.prompt('napisz resztę').code, 0);
  assert.strictEqual(fs.readdirSync(path.join(s.data, 'state')).filter((f) => f.endsWith('.json')).length, 1, 'one project');
  const done = ctx(s.prompt('/mentor:done'));
  assert.match(done, /Highest hint level: 1\/4/);
  assert.match(done, /app\.js \| \+4 -0/);
  assert.match(done, /\+\/\/ in the worktree 0/);
});

test('changes that were already in the worktree are not an attempt, own work in the first tree is', () => {
  const s = setup();
  const wt = addWorktree(s);
  fs.appendFileSync(path.join(wt, 'app.js'), lines(9, 'old'));
  s.prompt('/mentor:task parser');
  s.cwd = wt;
  assert.strictEqual(s.prompt('napisz to').code, 2);

  const r = setup();
  r.prompt('/mentor:task parser');
  r.append('app.js', lines(4, 'mine'));
  r.cwd = addWorktree(r);
  assert.strictEqual(r.prompt('napisz to').code, 0, 'noted when the session left the first tree');
});

test('coming back measures from where the first tree was left', () => {
  const s = setup();
  s.append('app.js', lines(5, 'before the task'));
  s.prompt('/mentor:task parser');
  const wt = addWorktree(s);
  s.cwd = wt;
  s.prompt('co dalej?');
  s.cwd = s.repo;
  s.append('app.js', lines(2, 'mine'));
  assert.strictEqual(s.prompt('napisz to').code, 2, 'two lines, the five from before do not count');
  assert.match(ctx(s.prompt('/mentor:done')), /app\.js \| \+7 -0/);
});

test('a pause covers the worktree too', () => {
  const s = setup();
  s.prompt('/mentor:task parser');
  s.prompt('/mentor:off normalny tryb na chwilę');
  s.append('app.js', lines(3, 'pause, first tree'));
  const wt = addWorktree(s);
  s.cwd = wt;
  assert.strictEqual(s.decision('Write', { file_path: path.join(wt, 'new.js') }), 'none');
  fs.writeFileSync(path.join(wt, 'new.js'), lines(6, 'pause, worktree'));
  s.prompt('/mentor:on');
  assert.strictEqual(s.state().task.pausedWork, 9);
  assert.strictEqual(s.prompt('napisz resztę').code, 2, 'none of it is the user\'s');
});

test('the scope is read against the worktree the file is in', () => {
  const s = setup();
  fs.mkdirSync(path.join(s.repo, 'src'));
  s.append('src/a.js', 'a();\n');
  commit(s.repo, 'src');
  s.prompt('/mentor:task parser --mine src/**');
  const wt = addWorktree(s);
  s.cwd = wt;
  assert.strictEqual(s.decision('Edit', { file_path: path.join(wt, 'src', 'a.js') }), 'deny');
  assert.strictEqual(s.decision('Edit', { file_path: path.join(wt, 'app.js') }), 'none');
  assert.strictEqual(s.decision('Edit', { file_path: path.join(s.repo, 'src', 'a.js') }), 'deny');
});

test('a cwd in another repository leaves the project where it started', () => {
  const s = setup();
  s.prompt('/mentor:task parser');
  const other = setup({ root: s.root });
  s.cwd = other.repo;
  fs.appendFileSync(path.join(other.repo, 'app.js'), lines(9, 'elsewhere'));
  assert.strictEqual(s.prompt('napisz to').code, 2);
  assert.strictEqual(s.state().task.title, 'parser');
});

test('a folder left behind by a removed worktree does not break the hooks', () => {
  for (const pause of [false, true]) {
    const s = setup();
    s.prompt('/mentor:task parser');
    const wt = addWorktree(s, path.join(s.root, 'wt-beside'));
    s.cwd = wt;
    if (pause) s.prompt('/mentor:off normalny tryb na chwilę');
    else s.prompt('/mentor:mode explain');
    s.cwd = s.repo;
    execFileSync('git', ['worktree', 'remove', '--force', wt], { cwd: s.repo });
    fs.mkdirSync(path.join(wt, 'node_modules'), { recursive: true }); // Windows often keeps the folder
    assert.strictEqual(s.decision('Read', { file_path: path.join(s.repo, 'app.js') }), 'none');
    const r = s.prompt('co dalej?');
    assert.match(ctx(r) || '', /task: "parser"|PAUSED/, 'the prompt hook answers');
    assert.strictEqual(s.state().tree, '', 'back in the first tree');
    s.append('app.js', lines(5, 'after coming back'));
    if (!pause) {
      s.prompt('/mentor:mode practice');
      assert.strictEqual(s.state().task.explainWork, 5, 'explain is counted from the return on');
    }
    assert.ok(!fs.existsSync(path.join(s.data, 'errors.log')), 'no hook error');
  }
});
