'use strict';
// What the plugin says about itself has to match what the hooks do.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { setup, ctx } = require('./helpers');

const PLUGIN = path.join(__dirname, '..', 'plugins', 'mentor');
const read = (file) => fs.readFileSync(path.join(PLUGIN, file), 'utf8');

test('an unknown --mode is reported instead of being dropped in silence', () => {
  const s = setup();
  const r = s.prompt('/mentor:task parser --mode debgu');
  assert.match(r.json.systemMessage, /nieznany tryb „debgu”/);
  assert.match(r.json.systemMessage, /practice, guided, debug, read, explain/);
  assert.strictEqual(s.state().task.mode, 'practice');
  assert.strictEqual(s.state().task.title, 'parser');
});

test('writing regression tests is feature work, chasing a regression is debugging', () => {
  const s = setup();
  for (const [title, mode] of [['Regression tests for the parser', 'practice'], ['Testy regresji API', 'practice'],
    ['Regresja w formularzu logowania', 'debug'], ['Performance regression after the upgrade', 'debug']]) {
    s.prompt(`/mentor:task ${title}`);
    assert.strictEqual(s.state().task.mode, mode, title);
  }
});

test('the debug rules name both ways through the gate', () => {
  const s = setup();
  assert.match(ctx(s.prompt('/mentor:task błąd w parserze --mode debug')), /opens with a hypothesis \(\/mentor:try\) or with the user's own experiment in the code/);
});

test('default_mode offers only modes that can be a default', () => {
  const option = JSON.parse(read('.claude-plugin/plugin.json')).userConfig.default_mode;
  for (const mode of ['practice', 'guided', 'debug', 'read', 'explain']) {
    const s = setup();
    s.env.CLAUDE_PLUGIN_OPTION_DEFAULT_MODE = mode;
    const line = ctx(s.prompt('jak to działa?'));
    const works = new RegExp(`mode ${mode}:`).test(line);
    assert.strictEqual(new RegExp(`(^|, | or )${mode} \\(`).test(option.description), works, `${mode} in the description`);
  }
});

test('the output style uses no plugin variables: they are not filled in there', () => {
  assert.doesNotMatch(read('output-styles/mentor.md'), /\$\{/);
  assert.match(ctx(setup().start()), /\[mentor\] Learning journal: .*LEARNING\.md/, 'the style takes the path from here');
});
