'use strict';
// What the pilot needs to be judged.

const test = require('node:test');
const assert = require('node:assert');
const { setup, ctx } = require('./helpers');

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
