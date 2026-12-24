'use strict';
// Session start, activation, language and the state file.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { setup, ctx } = require('./helpers');

test('session start reports active mode, commands and the journal path', () => {
  const s = setup();
  const r = s.start();
  assert.strictEqual(r.code, 0);
  assert.match(ctx(r), /\[mentor\] ACTIVE/);
  assert.match(ctx(r), /\/mentor:hint/);
  assert.match(ctx(r), /\/mentor:try/);
  assert.match(ctx(r), /Learning journal: .*LEARNING\.md \(not created yet\)/);
  assert.ok(s.state().sessions['sess-1'].baseline, 'the session baseline is taken at start');
});

test('a session opened in a subdirectory shares the task and the pause of the repo', () => {
  const s = setup();
  s.prompt('/mentor:task w korzeniu');
  fs.mkdirSync(path.join(s.repo, 'src'));
  s.env.CLAUDE_PROJECT_DIR = path.join(s.repo, 'src');
  assert.match(ctx(s.prompt('gdzie jestem?')), /task: "w korzeniu"/);
  s.prompt('/mentor:off hotfix');
  s.env.CLAUDE_PROJECT_DIR = s.repo;
  assert.match(ctx(s.prompt('co dalej?')), /PAUSED/);
});

test('state.json from 0.2 is migrated per project', () => {
  const s = setup();
  fs.mkdirSync(s.data, { recursive: true });
  const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: s.repo, encoding: 'utf8' }).trim();
  const key = path.resolve(top);
  const k = process.platform === 'win32' ? key.toLowerCase() : key;
  fs.writeFileSync(path.join(s.data, 'state.json'), JSON.stringify({
    pauses: {}, tasks: { [k]: { title: 'stare zadanie', startedAt: Date.now(), hint: 2, fingerprint: 'x', head: null } },
  }));
  assert.match(ctx(s.prompt('co dalej?')), /task: "stare zadanie" · hint level 2\/4/);
  assert.ok(s.state().task.baseline, 'a task from 0.2 gets a baseline on first use');
});

test('broken state file does not lock the user out', () => {
  const s = setup();
  s.prompt('/mentor:task x');
  fs.writeFileSync(s.stateFile(), '{not json');
  assert.strictEqual(s.prompt('jak to działa?').code, 0);
  assert.strictEqual(s.decision('Edit', { file_path: path.join(s.repo, 'app.js') }), 'deny');
});

test('english messages and the language from the locale', () => {
  const s = setup();
  s.env.CLAUDE_PLUGIN_OPTION_LANGUAGE = 'en';
  const r = s.prompt('write me the code for it');
  assert.strictEqual(r.code, 2);
  assert.match(r.stderr, /your attempt first/);

  s.env.CLAUDE_PLUGIN_OPTION_LANGUAGE = '';
  s.env.LANG = 'pl_PL.UTF-8';
  assert.match(s.prompt('napisz to').stderr, /najpierw Twoja próba/);
  s.env.LANG = 'en_US.UTF-8';
  assert.match(s.prompt('napisz to').stderr, /your attempt first/);
});

test('activation = marker: off until /mentor:enable or a .mentor file', () => {
  const s = setup();
  s.env.CLAUDE_PLUGIN_OPTION_ACTIVATION = 'marker';
  assert.match(ctx(s.start()), /OFF in this project/);
  assert.strictEqual(s.prompt('napisz to').code, 0);
  assert.strictEqual(s.tool('Edit', { file_path: path.join(s.repo, 'app.js') }).stdout, '');
  assert.match(s.prompt('/mentor:task x').json.systemMessage, /nie jest włączony/);

  assert.match(s.prompt('/mentor:enable').json.systemMessage, /włączony w tym repo/);
  assert.strictEqual(s.decision('Edit', { file_path: path.join(s.repo, 'app.js') }), 'deny');
  assert.match(s.prompt('/mentor:disable').json.systemMessage, /wyłączony w tym repo/);
  assert.strictEqual(s.tool('Edit', { file_path: path.join(s.repo, 'app.js') }).stdout, '');

  s.append('.mentor', '');
  assert.strictEqual(s.decision('Edit', { file_path: path.join(s.repo, 'app.js') }), 'deny');
  assert.match(s.prompt('/mentor:disable').json.systemMessage, /plik \.mentor/);
  assert.strictEqual(s.prompt('napisz to').code, 2, 'the .mentor file itself is not an attempt');
  assert.match(ctx(s.prompt('/mentor:review-week')), /\/mentor:disable\): 2/);

  const always = setup();
  assert.match(always.prompt('/mentor:disable').json.systemMessage, /activation = always/);
});

test('a stale state lock does not block a prompt', () => {
  const s = setup();
  s.prompt('/mentor:task lock');
  const lock = s.stateFile() + '.lock';
  fs.writeFileSync(lock, '99999');
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(lock, old, old);
  assert.match(ctx(s.prompt('co dalej?')), /task: "lock"/);
  assert.ok(!fs.existsSync(lock), 'the lock is released after the prompt');
});

test('the topic profile keeps names with parentheses and follows the newest entry of a topic', () => {
  const s = setup();
  fs.mkdirSync(s.data, { recursive: true });
  fs.writeFileSync(path.join(s.data, 'LEARNING.md'), [
    '- [ ] repeat: Observable (RxJS) (box 4, due 2999-01-01)',
    '- [x] repeat: closures (mastered 2026-01-01)',
    '- [x] repeat: DI (box 1, due 2026-02-01)',
    '- [ ] repeat: closures (box 1, due 2999-01-01)',
    '- [ ] repeat: DI (box 4, due 2999-01-01)',
    '- [ ] repeat: signals',
  ].join('\n'));
  assert.match(ctx(s.start()), /already knows Observable \(RxJS\), DI; still weak: closures, signals\./);
});

test('session start passes the topic profile from the Leitner boxes', () => {
  const s = setup();
  fs.mkdirSync(s.data, { recursive: true });
  fs.writeFileSync(path.join(s.data, 'LEARNING.md'), [
    '- [ ] repeat: RxJS switchMap (box 1, due 2999-01-01)',
    '- [ ] repeat: Angular signals (box 4, due 2999-01-01)',
    '- [x] repeat: closures (mastered 2026-01-01)',
    '- [ ] transfer: parser (due 2000-01-01)',
  ].join('\n'));
  const text = ctx(s.start());
  assert.match(text, /already knows Angular signals, closures; still weak: RxJS switchMap/);
  assert.match(text, /0 repetition topic\(s\), 1 transfer exercise\(s\)/);
});
