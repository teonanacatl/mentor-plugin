'use strict';
// What the user can check when something looks wrong, and what the pilot needs to be judged.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { setup, ctx } = require('./helpers');

test('/mentor:status names options that are not used as typed', () => {
  const s = setup();
  Object.assign(s.env, {
    CLAUDE_PLUGIN_OPTION_GATE_REGEX: '(unclosed', CLAUDE_PLUGIN_OPTION_DEFAULT_MODE: 'explain',
    CLAUDE_PLUGIN_OPTION_ACTIVATION: 'sometimes', CLAUDE_PLUGIN_OPTION_OFF_MINUTES: '999', CLAUDE_PLUGIN_OPTION_KEEP_DAYS: 'long',
  });
  const text = ctx(s.prompt('/mentor:status'));
  assert.match(text, /gate_regex: .*built-in pattern is used/);
  assert.match(text, /default_mode: "explain".*practice is used/);
  assert.match(text, /activation: "sometimes".*always is used/);
  assert.match(text, /off_minutes: "999".*240 is used/);
  assert.match(text, /keep_days: "long".*90 is used/);
});

test('/mentor:status shows versions and the last errors of the hooks, or that there are none', () => {
  const s = setup();
  const clean = ctx(s.prompt('/mentor:status'));
  assert.match(clean, /Plugin \d+\.\d+\.\d+ · Node v\d+/);
  assert.match(clean, /git version \d+\.\d+/);
  assert.match(clean, /Problems: none/);
  fs.writeFileSync(path.join(s.data, 'errors.log'),
    '2026-12-01T10:00:00.000Z prompt: TypeError: first\n    at x (y.js:1:1)\n2026-12-02T10:00:00.000Z pre-tool: Error: second\n    at z\n');
  const text = ctx(s.prompt('/mentor:status'));
  assert.match(text, /2 errors in .*errors\.log.*2026-12-02T10:00:00\.000Z pre-tool: Error: second/s);
  assert.doesNotMatch(text, /at z/, 'no stack traces');
});

test('the log keeps which gate rule stopped a prompt and which commands were used, without any text', () => {
  const s = setup();
  s.prompt('/mentor:task tajny projekt');
  s.prompt('napisz mi parser');
  s.prompt('/mentor:wrong');
  s.prompt('jak działa parser?'); // uses up the pass
  s.prompt('please do it');
  const block = s.events().filter((e) => e.type === 'gate_block');
  assert.deepStrictEqual(block.map((b) => b.rule), ['pl-order', 'en-do-it']);
  const commands = s.events().filter((e) => e.type === 'command');
  assert.deepStrictEqual(commands.map((c) => c.name), ['task', 'wrong']);
  assert.deepStrictEqual(Object.keys(commands[0]).sort(), ['name', 'pid', 'project', 'ts', 'type', 'v']);
  const review = ctx(s.prompt('/mentor:review-week'));
  assert.match(review, /gate stops by rule \(false ones in brackets\): pl-order 1 \(1\), en-do-it 1 \(0\)/);
  assert.match(review, /commands used: task 1, wrong 1, review-week 1; never used in the whole log: hint, try, done/);
});

test('a custom gate pattern is logged as such', () => {
  const s = setup();
  s.env.CLAUDE_PLUGIN_OPTION_GATE_REGEX = 'zrób mi kod';
  s.prompt('/mentor:task parser');
  assert.strictEqual(s.prompt('zrób mi kod').code, 2);
  assert.strictEqual(s.events().find((e) => e.type === 'gate_block').rule, 'custom');
});
