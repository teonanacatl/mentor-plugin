'use strict';
// Pauses and work time.

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { setup, ctx } = require('./helpers');

test('pause lifts blocks and the gate, /mentor:on brings them back', () => {
  const s = setup();
  const off = s.prompt('/mentor:off pilny hotfix na produkcji');
  assert.strictEqual(off.code, 0);
  assert.match(off.json.systemMessage, /wstrzymany w tym repo do \d\d:\d\d/);
  assert.match(ctx(off), /PAUSED/);

  assert.strictEqual(s.tool('Edit', { file_path: path.join(s.repo, 'app.js') }).stdout, '');
  assert.strictEqual(s.prompt('napisz to za mnie').code, 0);

  const on = s.prompt('/mentor:on');
  assert.match(on.json.systemMessage, /znów aktywny/);
  assert.strictEqual(s.decision('Edit', { file_path: path.join(s.repo, 'app.js') }), 'deny');
  const types = s.events().map((e) => e.type);
  assert.ok(types.includes('pause') && types.includes('resume'));
});

test('expired pause ends on its own', () => {
  const s = setup();
  s.prompt('/mentor:off rutyna');
  const st = s.state();
  st.pause.until = Date.now() - 1000;
  s.writeState(st);
  assert.strictEqual(s.decision('Edit', { file_path: path.join(s.repo, 'app.js') }), 'deny');
  assert.ok(s.events().some((e) => e.type === 'resume' && e.auto));
});

test('from the third pause of the day the reason must be longer', () => {
  const s = setup();
  assert.strictEqual(s.prompt('/mentor:off hotfix').code, 0);
  s.prompt('/mentor:on');
  assert.strictEqual(s.prompt('/mentor:off spotkanie').code, 0);
  s.prompt('/mentor:on');
  const third = s.prompt('/mentor:off zmęczenie');
  assert.strictEqual(third.code, 2);
  assert.match(third.stderr, /3\. przerwa dzisiaj.*40 znaków/);
  assert.strictEqual(s.prompt('/mentor:off produkcja leży, klient czeka na poprawkę konfiguracji DNS').code, 0);
  assert.strictEqual(s.events().filter((e) => e.type === 'pause').pop().today, 3);
});

test('a pause in one project leaves the other one blocked', () => {
  const a = setup();
  const b = setup({ root: a.root });
  assert.strictEqual(a.prompt('/mentor:off hotfix').code, 0);
  assert.strictEqual(a.tool('Edit', { file_path: path.join(a.repo, 'app.js') }).stdout, '');
  assert.strictEqual(b.decision('Edit', { file_path: path.join(b.repo, 'app.js') }), 'deny');
  assert.match(ctx(b.prompt('co dalej?')), /ACTIVE/);
  assert.match(ctx(a.prompt('co dalej?')), /PAUSED in this project/);
  assert.notStrictEqual(a.stateFile(), b.stateFile(), 'one state file per project');
});

test('work time skips the night and paused time', () => {
  const s = setup();
  s.prompt('/mentor:task na noc');
  const st = s.state();
  st.task.startedAt = st.task.lastActiveAt = Date.now() - 17 * 3600000;
  s.writeState(st);
  const done = s.prompt('/mentor:done');
  assert.match(ctx(done), /Work time: 60 min \(open for 1020 min\)/);
  const event = s.events().find((e) => e.type === 'task_done');
  assert.strictEqual(event.minutes, 60);
  assert.strictEqual(event.wallMinutes, 1020);

  const p = setup();
  p.prompt('/mentor:task z przerwą');
  const ps = p.state();
  const t0 = Date.now() - 50 * 60000;
  ps.task.startedAt = ps.task.lastActiveAt = t0;
  ps.pause = { until: t0 + 40 * 60000, reason: 'rutyna' };
  p.writeState(ps);
  assert.match(ctx(p.prompt('/mentor:done')), /Work time: 10 min/);
});
