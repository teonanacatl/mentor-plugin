'use strict';
// Odd surroundings: a lock that cannot be removed, a state file someone holds open, a long
// prompt, a git set up differently.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { SCRIPTS, setup, ctx, lines } = require('./helpers');

test('a stale lock that cannot be removed does not hang the prompt', () => {
  const s = setup();
  s.prompt('/mentor:task parser');
  const lock = s.stateFile() + '.lock';
  fs.mkdirSync(lock); // unlink fails on a directory, as on a file another program holds
  const old = new Date(Date.now() - 3600000);
  fs.utimesSync(lock, old, old);
  const r = spawnSync('node', [path.join(SCRIPTS, 'prompt.js')], {
    input: JSON.stringify({ cwd: s.repo, session_id: s.session, hook_event_name: 'UserPromptSubmit', prompt: 'jak to działa?' }),
    env: s.env, encoding: 'utf8', timeout: 8000,
  });
  assert.strictEqual(r.status, 0, `ended by ${r.signal || 'itself'}`);
  assert.match(r.stdout, /ACTIVE/);
});

test('the state is saved while another program reads the state file', () => {
  const s = setup();
  s.prompt('/mentor:task parser');
  const fd = fs.openSync(s.stateFile(), 'r');
  try {
    s.prompt('/mentor:hint 3');
  } finally {
    fs.closeSync(fd);
  }
  assert.strictEqual(s.state().task.hint, 3);
});

test('a long prompt does not take seconds in the gate', () => {
  const s = setup();
  const lib = path.join(SCRIPTS, 'lib.js');
  const script = `const lib = require(${JSON.stringify(lib)}); const cfg = lib.config();
    for (const p of ['I' + ' '.repeat(50000) + 'write the code', 'I need to ' + 'really '.repeat(8000) + 'write the code',
      '\\n'.repeat(20000) + 'napisz to', ' \\n'.repeat(20000) + 'napisz to', 'ERROR at foo.ts:12 cannot add the item\\n'.repeat(5000)]) {
      const t = process.hrtime.bigint(); lib.asksForCode(cfg, p); console.log(Number((process.hrtime.bigint() - t) / 1000000n));
    }`;
  const times = execFileSync('node', ['-e', script], { env: s.env, encoding: 'utf8' }).trim().split('\n').map(Number);
  assert.ok(Math.max(...times) < 1500, `ms per prompt: ${times.join(', ')}`);
});

test('the scope and the review work with diff.mnemonicPrefix and diff.noprefix in git', () => {
  for (const option of ['diff.mnemonicPrefix', 'diff.noprefix']) {
    const s = setup();
    execFileSync('git', ['config', option, 'true'], { cwd: s.repo });
    s.prompt('/mentor:task parser --mine app.js');
    s.append('app.js', lines(4));
    const out = ctx(s.prompt('/mentor:done'));
    assert.match(out, /^ {2}app\.js \| \+4 -0 \(the user's scope\)/m, option);
    assert.strictEqual(s.events().find((e) => e.type === 'task_done').scopeLines, 4, option);
  }
});
