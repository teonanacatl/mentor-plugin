'use strict';
// The user's part of a task (--mine), topics and title details.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { setup, commit, lines, ctx } = require('./helpers');

test('a learning scope: the user writes the --mine part, Claude may write the rest', () => {
  const s = setup();
  fs.mkdirSync(path.join(s.repo, 'src', 'parser'), { recursive: true });
  const started = s.prompt('/mentor:task parser nagłówków #rxjs --mine src/parser/**');
  assert.match(started.json.systemMessage, /Twoja część: src\/parser\/\*\* — resztę może pisać Claude/);
  assert.match(ctx(started), /the user's scope: src\/parser\/\*\*.*ask one question that checks/);
  assert.deepStrictEqual(s.state().task.scope, ['src/parser/**']);
  assert.deepStrictEqual(s.state().task.topics, ['rxjs']);

  assert.strictEqual(s.decision('Edit', { file_path: path.join(s.repo, 'src', 'parser', 'header.ts') }), 'deny', 'inside the scope');
  const denied = s.tool('Edit', { file_path: path.join(s.repo, 'src', 'parser', 'header.ts') });
  assert.match(denied.json.hookSpecificOutput.permissionDecisionReason, /inside the user's scope/);
  for (const f of ['app.js', path.join('src', 'config.ts'), path.join('test', 'helpers.ts'), 'webpack.config.js']) {
    assert.strictEqual(s.tool('Write', { file_path: path.join(s.repo, f), content: 'x' }).stdout, '', `outside the scope: ${f}`);
  }
  assert.strictEqual(s.decision('Write', { file_path: path.join(s.config, 'settings.json') }), 'deny', 'protection stays');
  assert.strictEqual(s.decision('mcp__fs__write_file', { path: 'src/parser/a.ts' }), 'deny');
  assert.strictEqual(s.tool('mcp__fs__write_file', { path: 'src/util.ts' }).stdout, '');
  assert.ok(s.events().filter((e) => e.type === 'assist_edit').length >= 5);

  assert.strictEqual(s.prompt('napisz konfigurację webpacka').code, 0, 'no gate with a scope');
  assert.strictEqual(s.tool('Bash', { command: 'npx prettier -w webpack.config.js' }).stdout, '', 'shell outside the scope');
  assert.strictEqual(s.decision('Bash', { command: "sed -i 's/a/b/' src/parser/header.ts" }), 'ask', 'shell naming the scope');

  s.append('src/parser/header.ts', lines(5, 'mine'));
  s.append('app.js', lines(5, 'claude wiring'));
  const done = ctx(s.prompt('/mentor:done'));
  assert.match(done, /src\/parser\/header\.ts \| \+5 -0 \(new, untracked\) \(the user's scope\)/);
  assert.match(done, /app\.js \| \+5 -0 \(outside the user's scope: may be the assistant's\)/);
  assert.match(fs.readFileSync(path.join(s.data, 'LEARNING.md'), 'utf8'), /my part: src\/parser\/\*\*/);
});

test('0.7.1 details: typos in the scope, gitignore-style globs, scope share, title signals, numeric tags', () => {
  const s = setup();
  s.env.CLAUDE_PLUGIN_OPTION_FOCUS_TOPICS = 'Go, UI';
  fs.mkdirSync(path.join(s.repo, 'src', 'parser'), { recursive: true });
  s.append('src/parser/a.ts', 'x\n');
  s.append('src/app.ts', 'x\n');
  commit(s.repo, 'files');
  const typo = s.prompt('/mentor:task parser --mine src/parsre/**');
  assert.match(typo.json.systemMessage, /src\/parsre\/\*\* nie pasuje do żadnego pliku/);
  assert.doesNotMatch(s.prompt('/mentor:task parser --mine src/parser/**').json.systemMessage, /nie pasuje/);

  s.prompt('/mentor:task typy --mine *.ts');
  assert.strictEqual(s.decision('Edit', { file_path: path.join(s.repo, 'src', 'app.ts') }), 'deny', '*.ts matches at any depth');

  s.prompt('/mentor:task parser #parsing --mine src/parser/**');
  s.append('src/parser/a.ts', 'mine();\nmine2();\n');
  s.append('src/parser-impl.js', lines(120, 'claude helper'));
  const done = s.prompt('/mentor:done');
  assert.match(done.json.systemMessage, /w Twojej części 2 z 122 linii/);
  assert.match(ctx(s.prompt('/mentor:review-week')), /parsing: 0 \(2\/122 lines yours\)/);

  for (const t of ['Add error handling to the form', 'Exception handling middleware', 'Crash reporting integration',
    'Why we need DI: refactor services', 'Obsługa błędów formularza']) {
    s.prompt(`/mentor:task ${t}`);
    assert.strictEqual(s.state().task.mode, 'practice', `not debug: ${t}`);
  }
  s.prompt('/mentor:task Fix #123 login redirect');
  assert.strictEqual(s.state().task.title, 'Fix #123 login redirect');
  assert.ok(!s.state().task.topics, '#123 is not a topic');
  s.prompt('/mentor:task Algorithm for building trees');
  assert.ok(!s.state().task.topics, '"Go" and "UI" only as whole words');
  s.prompt('/mentor:task migracja na Go');
  assert.deepStrictEqual(s.state().task.topics, ['go']);
  assert.match(s.prompt('/mentor:task bez niczego').json.systemMessage, /pełniej: \/mentor:task bez niczego #<temat> --mine/);
});

test('--mine takes the whole repo as "." and alternatives in braces', () => {
  const s = setup();
  for (const all of ['.', './', '/', '**']) {
    s.prompt(`/mentor:task całość ${all.length} --mine ${all}`);
    assert.strictEqual(s.decision('Edit', { file_path: path.join(s.repo, 'src', 'deep', 'a.ts') }), 'deny', `--mine ${all}`);
    assert.strictEqual(s.decision('Bash', { command: 'npx prettier -w src' }), 'ask', `--mine ${all}`);
  }
  s.prompt('/mentor:task dwa moduły --mine src/{parser,stream}/**,lib/*.{ts,js}');
  assert.deepStrictEqual(s.state().task.scope, ['src/parser/**', 'src/stream/**', 'lib/*.ts', 'lib/*.js']);
  assert.strictEqual(s.decision('Edit', { file_path: path.join(s.repo, 'src', 'stream', 'a.ts') }), 'deny');
  assert.strictEqual(s.decision('Edit', { file_path: path.join(s.repo, 'src', 'util', 'a.ts') }), 'none');
});

test('/mentor:task --mine says how many files the scope covers', () => {
  const s = setup();
  fs.mkdirSync(path.join(s.repo, 'src'));
  for (const f of ['a.js', 'b.js', 'c.css']) fs.writeFileSync(path.join(s.repo, 'src', f), lines(1));
  assert.match(s.prompt('/mentor:task parser --mine src/*.js').json.systemMessage, /pliki w Twojej części: 2 z 4/);
  assert.match(s.prompt('/mentor:task parser --mine .').json.systemMessage, /pliki w Twojej części: 4 z 4/);
});
