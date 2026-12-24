'use strict';
// Kinds of work and explain mode.

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { setup, lines, ctx } = require('./helpers');

test('modes: read has no gate, debug opens with a hypothesis or an experiment, normal is a pause without an end', () => {
  const s = setup();
  assert.match(ctx(s.prompt('co dalej?')), /mode practice:/);
  s.prompt('/mentor:mode read');
  assert.match(ctx(s.prompt('co dalej?')), /mode read: understanding existing code/);
  assert.strictEqual(s.prompt('napisz to').code, 0, 'read mode has no gate');
  assert.strictEqual(s.decision('Edit', { file_path: path.join(s.repo, 'app.js') }), 'deny', 'but edits stay blocked');

  s.prompt('/mentor:mode debug');
  s.prompt('/mentor:task strumień gubi zdarzenia');
  const blocked = s.prompt('napraw to');
  assert.strictEqual(blocked.code, 2, 'nothing tried yet');
  assert.match(blocked.stderr, /hipotezy/);
  s.prompt('/mentor:try podejrzewam, że subskrypcja jest zakładana dwa razy');
  assert.strictEqual(s.prompt('napraw to').code, 0, 'a hypothesis opens it');
  assert.strictEqual(s.state().task.mode, 'debug');
  s.prompt('/mentor:task drugi strumień też gubi');
  s.append('app.js', lines(5, 'console.log probe'));
  assert.strictEqual(s.prompt('napraw to').code, 0, 'so does an experiment in the code');

  assert.strictEqual(s.prompt('/mentor:mode normal').code, 2, 'normal needs a reason');
  assert.match(s.prompt('/mentor:mode normal rutynowa migracja konfiguracji').json.systemMessage, /bez limitu czasu/);
  assert.match(ctx(s.prompt('co dalej?')), /PAUSED in this project until the user switches back/);
  assert.strictEqual(s.tool('Edit', { file_path: path.join(s.repo, 'app.js') }).stdout, '');
  s.append('migration.js', lines(8, 'normal mode work'));
  s.prompt('/mentor:mode practice');
  assert.match(ctx(s.prompt('co dalej?')), /ACTIVE.*mode practice/);
  assert.strictEqual(s.state().task.pausedWork, 8, 'work in normal mode is recorded like work in a pause');
  assert.strictEqual(s.prompt('/mentor:mode coś').json.systemMessage.includes('practice, guided, debug, read'), true);

  s.prompt('/mentor:done');
  assert.match(ctx(s.prompt('/mentor:review-week')), /tasks closed by mode: practice 1/);
});

test('default_mode sets the kind of work for new repos', () => {
  const s = setup();
  s.env.CLAUDE_PLUGIN_OPTION_DEFAULT_MODE = 'guided';
  assert.match(ctx(s.prompt('co dalej?')), /mode guided: lead step by step/);
});

test('explain mode: per task only, its code counted apart and kept out of the trend', () => {
  const s = setup();
  assert.match(s.prompt('/mentor:mode explain').json.systemMessage, /dotyczy jednego zadania/, 'not for the whole repo');
  assert.match(ctx(s.prompt('co dalej?')), /mode practice/);

  s.prompt('/mentor:task parser nagłówków #parsing');
  s.append('app.js', lines(3, 'mine first'));
  s.prompt('/mentor:mode explain');
  assert.match(ctx(s.prompt('co dalej?')), /mode explain: you may write code.*one question that checks/);
  assert.strictEqual(s.tool('Edit', { file_path: path.join(s.repo, 'app.js') }).stdout, '');
  assert.strictEqual(s.tool('Bash', { command: "sed -i 's/a/b/' app.js" }).stdout, '', 'no shell guard either');
  s.append('parser.js', lines(40, 'written by Claude'));
  const back = s.prompt('/mentor:mode practice');
  assert.match(back.json.systemMessage, /Explain zakończony: 40 linii Claude'a/);
  assert.strictEqual(s.prompt('napisz resztę').code, 2, 'Claude\'s 40 lines are not the user\'s attempt');
  const done = s.prompt('/mentor:done');
  assert.match(done.json.systemMessage, /40 linii z trybu explain/);
  assert.match(ctx(done), /parser\.js .*\(written in explain mode: the assistant's code\)/);
  assert.match(ctx(done), /record the answers as `- check: ok\|miss <topic>`/);

  s.prompt('/mentor:task drugi parser #parsing --mode explain');
  s.append('second.js', lines(10, 'all Claude'));
  s.prompt('/mentor:done');
  const review = ctx(s.prompt('/mentor:review-week'));
  assert.match(review, /closed tasks by highest hint level \(without work from pauses\): 0 none: 0/);
  assert.match(review, /closed with explain mode.*: 2 \("parser nagłówków" 40 lines, "drugi parser" 10 lines\)/);
  assert.match(review, /parsing: 0 \(3\/43 lines yours\)(;|\n)/, 'the mixed task stays with its share; the all-Claude one leaves');
  assert.strictEqual(s.state().mode, 'practice', 'the next task does not start in explain');
});

test('the kind of work is read from the task title unless given', () => {
  const s = setup();
  const bug = s.prompt('/mentor:task błąd: strumień gubi zdarzenia po reconnect');
  assert.match(bug.json.systemMessage, /tryb debug \(z tytułu/);
  assert.strictEqual(s.state().task.mode, 'debug');
  s.prompt('/mentor:task jak działa moduł routingu');
  assert.strictEqual(s.state().task.mode, 'read');
  s.prompt('/mentor:task formularz rejestracji');
  assert.strictEqual(s.state().task.mode, 'practice');
  s.prompt('/mentor:task naprawa crasha --mode practice');
  assert.strictEqual(s.state().task.mode, 'practice', '--mode wins over the title');
  s.prompt('/mentor:mode guided');
  s.prompt('/mentor:task kolejny bug w parserze');
  assert.strictEqual(s.state().task.mode, 'guided', 'a repo mode set with /mentor:mode wins over the title');
});

test('Polish word order and phrasing in the title signals', () => {
  const s = setup();
  for (const t of ['Aplikacja się wysypuje przy starcie', 'Wysypuje się po zalogowaniu', 'Błąd przy zapisie formularza',
    'Logowanie nie działa', 'Ekran się zawiesza']) {
    s.prompt(`/mentor:task ${t}`);
    assert.strictEqual(s.state().task.mode, 'debug', `debug: ${t}`);
  }
  s.prompt('/mentor:task Obsługa błędów formularza');
  assert.strictEqual(s.state().task.mode, 'practice');
});

test('a pause inside explain mode counts its lines once, and explain goes on after it', () => {
  const s = setup();
  s.prompt('/mentor:task parser #parsing --mode explain');
  s.append('explained.js', lines(10, 'explained'));
  s.prompt('/mentor:off pilny hotfix');
  s.append('paused.js', lines(20, 'in the pause'));
  s.prompt('/mentor:on');
  s.append('again.js', lines(5, 'explained again'));
  s.prompt('/mentor:done');
  const event = s.events().find((e) => e.type === 'task_done');
  assert.deepStrictEqual([event.explainWork, event.pausedWork, event.totalLines], [15, 20, 35]);

  s.prompt('/mentor:task drugi --mode explain');
  s.prompt('/mentor:mode normal rutynowa migracja');
  s.append('normal.js', lines(7, 'normal mode'));
  s.prompt('/mentor:on');
  s.append('late.js', lines(4, 'explained after normal mode'));
  s.prompt('/mentor:done');
  const second = s.events().filter((e) => e.type === 'task_done').pop();
  assert.deepStrictEqual([second.explainWork, second.pausedWork], [4, 7]);
});
