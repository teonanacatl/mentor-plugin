'use strict';
// Tasks, the hint ladder and /mentor:done.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { setup, commit, lines, ctx } = require('./helpers');

test('task without a title and off without a reason are refused', () => {
  const s = setup();
  assert.strictEqual(s.prompt('/mentor:task').code, 2);
  const off = s.prompt('/mentor:off');
  assert.strictEqual(off.code, 2);
  assert.match(off.stderr, /podaj powód/);
});

test('hint ladder climbs one level per call and stops at 4', () => {
  const s = setup();
  s.prompt('/mentor:task parser');
  const levels = [];
  for (let i = 0; i < 5; i++) {
    const r = s.prompt('/mentor:hint utknąłem');
    levels.push(s.state().task.hint);
    if (i === 0) assert.match(r.json.systemMessage, /Podpowiedź 1\/4 · kierunek/);
    if (i === 1) assert.match(ctx(r), /level is now 2\/4.*concept/);
    if (i === 4) assert.match(ctx(r), /already at its top/);
  }
  assert.deepStrictEqual(levels, [1, 2, 3, 4, 4]);
  assert.match(ctx(s.prompt('a teraz?')), /hint level 4\/4 \(sketch\)/);
});

test('hint without a task opens an implicit one', () => {
  const s = setup();
  s.prompt('/mentor:hint routing');
  const task = s.state().task;
  assert.strictEqual(task.title, '(untitled)', 'with log_text off the stuck description is not a title');
  assert.strictEqual(task.hint, 1);

  const t = setup();
  t.env.CLAUDE_PLUGIN_OPTION_LOG_TEXT = 'true';
  t.prompt('/mentor:hint routing');
  assert.strictEqual(t.state().task.title, 'routing');
});

test('done closes the task, writes the journal; review-week sums it up', () => {
  const s = setup();
  s.prompt('/mentor:task walidacja IP');
  s.prompt('/mentor:hint');
  s.prompt('/mentor:hint');
  s.append('app.js', '// my attempt\n');
  const done = s.prompt('/mentor:done regex nie wystarcza, trzeba sprawdzić zakres oktetów');
  assert.match(ctx(done), /Highest hint level: 2\/4.*Repo changed since the task started: yes/);
  assert.match(done.json.systemMessage, /Zamknięte: walidacja IP · podpowiedzi 2\/4/);
  assert.strictEqual(s.state().task, null);

  const journal = fs.readFileSync(path.join(s.data, 'LEARNING.md'), 'utf8');
  assert.match(journal, /— walidacja IP/);
  assert.match(journal, /in my words: regex nie wystarcza/);

  s.prompt('/mentor:off deadline');
  const review = s.prompt('/mentor:review-week');
  assert.match(ctx(review), /closed: 1/);
  assert.match(ctx(review), /2 concept: 1/);
  assert.match(ctx(review), /deadline/);
  assert.match(ctx(review), /hint 2\/4/);
});

test('done without a task says so', () => {
  const s = setup();
  const r = s.prompt('/mentor:done');
  assert.strictEqual(r.code, 0);
  assert.match(r.json.systemMessage, /Brak otwartego zadania/);
});

test('done shows new files with their content, commits, and leaves lock files out', () => {
  const s = setup();
  s.append('old-dirt.js', 'before the task\n');
  s.prompt('/mentor:task review');
  s.append('app.js', 'const committed = 1;\n');
  commit(s.repo, 'wip');
  fs.writeFileSync(path.join(s.repo, 'feature.js'), 'export function feature() {\n  return 42;\n}\n');
  fs.writeFileSync(path.join(s.repo, 'package-lock.json'), '{"lockfileVersion": 3}\n');
  const text = ctx(s.prompt('/mentor:done'));
  assert.match(text, /app\.js \| \+1 -0/);
  assert.match(text, /feature\.js \| \+3 -0 \(new, untracked\)/);
  assert.match(text, /\+const committed = 1;/);
  assert.match(text, /\+export function feature\(\) \{\n\+ {2}return 42;/);
  assert.match(text, /git status --short:\n.*\?\? feature\.js/s);
  assert.match(text, /commits during the task included/);
  assert.doesNotMatch(text, /lockfileVersion/);
  assert.doesNotMatch(text, /before the task\n/, 'old dirt is left out of the diff');
});

test('done fits whole files into the budget and lists the rest', () => {
  const s = setup();
  s.prompt('/mentor:task duży diff');
  fs.writeFileSync(path.join(s.repo, 'a-small.js'), 'small();\n');
  fs.writeFileSync(path.join(s.repo, 'b-big.js'), 'x'.repeat(20000) + '\n');
  fs.writeFileSync(path.join(s.repo, 'c-small.js'), 'also();\n');
  const text = ctx(s.prompt('/mentor:done'));
  assert.match(text, /\+small\(\);/);
  assert.match(text, /\+also\(\);/);
  assert.match(text, /Not included, no room left: b-big\.js/);

  const one = setup();
  one.prompt('/mentor:task jeden wielki plik');
  one.append('app.js', 'y'.repeat(20000) + '\n');
  assert.match(ctx(one.prompt('/mentor:done')), /app\.js cut here, \d+ of 20\d+ characters shown/);
});

// Longer hook output reaches the model as a file path with a 2,000 character preview.
const HOOK_LIMIT = 10000;

test('done stays under the hook output limit and keeps the instructions, the list and the own files', () => {
  const s = setup();
  s.prompt('/mentor:task duża zmiana --mine src/**');
  fs.mkdirSync(path.join(s.repo, 'src'));
  for (let i = 0; i < 150; i++) fs.writeFileSync(path.join(s.repo, `a-generated-file-with-a-long-name-${i}.js`), lines(30, `g${i}`));
  fs.writeFileSync(path.join(s.repo, 'src', 'mine.js'), 'ownWork();\n' + lines(5, 'own'));
  const text = ctx(s.prompt(`/mentor:done ${'długie podsumowanie '.repeat(400)}`));
  assert.ok(text.length < HOOK_LIMIT, `${text.length} characters`);
  assert.match(text, /src\/mine\.js \| \+6 -0/);
  assert.match(text, /\+ownWork\(\);/, 'the user\'s part comes before the rest');
  assert.match(text, /… and \d+ more files/);
  assert.match(text, /Not included, no room left: .*and \d+ more/);
  assert.match(text, /Run git diff [0-9a-f]{7} -- <file>/);
});

test('the hint ladder can be set and reset', () => {
  const s = setup();
  s.prompt('/mentor:task parser');
  const set = s.prompt('/mentor:hint 3 nie wiem, jakiego API użyć');
  assert.match(set.json.systemMessage, /Podpowiedź ustawiona na 3\/4 · API/);
  assert.match(ctx(set), /level is now 3\/4 \(set by the user, was 0\/4\).*cumulative/);
  assert.ok(s.events().some((e) => e.type === 'hint' && e.level === 3 && e.jump));
  assert.match(s.prompt('/mentor:hint reset').json.systemMessage, /Drabina od zera/);
  assert.strictEqual(s.state().task.hint, 0);
  s.prompt('/mentor:hint');
  assert.strictEqual(s.state().task.hint, 1);
  assert.strictEqual(s.state().task.title, 'parser');
});

test('done records the highest hint level, also after a reset or a lower one', () => {
  const s = setup();
  s.prompt('/mentor:task parser');
  s.prompt('/mentor:hint 3');
  s.prompt('/mentor:hint reset');
  s.prompt('/mentor:hint 1');
  const done = s.prompt('/mentor:done');
  assert.match(ctx(done), /Highest hint level: 3\/4 \(API\)/);
  assert.match(done.json.systemMessage, /podpowiedzi 3\/4/);
  assert.match(fs.readFileSync(path.join(s.data, 'LEARNING.md'), 'utf8'), /hints: 3\/4 \(API\)/);
  assert.strictEqual(s.events().find((e) => e.type === 'task_done').hint, 3);
});

test('the same title updates the open task, a new title records the old one as abandoned', () => {
  const s = setup();
  s.prompt('/mentor:task Parser nagłówków');
  s.prompt('/mentor:hint 2');
  s.append('app.js', lines(4, 'mine'));
  const updated = s.prompt('/mentor:task parser nagłówków #parsing --mine src/** --mode guided');
  assert.match(updated.json.systemMessage, /Zadanie uzupełnione: parser nagłówków/);
  assert.match(ctx(updated), /Task updated: "parser nagłówków"\. Hint level 2\/4/);
  const task = s.state().task;
  assert.deepStrictEqual([task.hint, task.topics, task.scope, task.mode], [2, ['parsing'], ['src/**'], 'guided']);
  assert.strictEqual(s.events().filter((e) => e.type === 'task_start').length, 1, 'still one task');

  const next = s.prompt('/mentor:task coś zupełnie innego');
  assert.match(next.json.systemMessage, /Poprzednie zadanie „parser nagłówków” porzucone \(podpowiedzi 2\/4\)/);
  const left = s.events().find((e) => e.type === 'task_abandoned');
  assert.deepStrictEqual([left.title, left.hint, left.topics], ['parser nagłówków', 2, ['parsing']]);
  assert.match(ctx(s.prompt('/mentor:review-week')), /tasks started: 2, closed: 0, abandoned: 1/);
});

test('naming the task a hint opened in this session keeps its hints and work', () => {
  const s = setup();
  s.start();
  s.append('app.js', lines(4, 'mine'));
  s.prompt('/mentor:hint utknąłem');
  const named = s.prompt('/mentor:task parser #parsing');
  assert.match(named.json.systemMessage, /Zadanie uzupełnione: parser/);
  assert.strictEqual(s.state().task.hint, 1);
  assert.strictEqual(s.prompt('napisz resztę').code, 0, 'work from before naming the task still counts');
  assert.ok(!s.events().some((e) => e.type === 'task_abandoned'));

  s.prompt('/mentor:done');
  s.prompt('/mentor:hint utknąłem na czymś innym');
  s.session = 'sess-2';
  s.prompt('/mentor:task nowy dzień, nowe zadanie');
  assert.strictEqual(s.state().task.hint, 0, 'a leftover from another session is not this task');
  assert.ok(s.events().some((e) => e.type === 'task_abandoned'));
});

test('updating the open task adds topics and keeps the ones it had', () => {
  const s = setup();
  s.env.CLAUDE_PLUGIN_OPTION_FOCUS_TOPICS = 'Angular';
  s.prompt('/mentor:task Angular form #rxjs');
  s.prompt('/mentor:task Angular form --mine app.js');
  assert.deepStrictEqual(s.state().task.topics, ['rxjs', 'angular']);
  s.prompt('/mentor:task Angular form #forms #rxjs');
  assert.deepStrictEqual(s.state().task.topics, ['rxjs', 'angular', 'forms']);
});
