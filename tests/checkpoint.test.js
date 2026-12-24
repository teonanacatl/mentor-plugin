'use strict';
// Checkpoints without AI.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { setup, ctx } = require('./helpers');

test('a forgotten checkpoint expires and the task stays visible during one', () => {
  const s = setup();
  s.prompt('/mentor:task parser');
  s.prompt('/mentor:checkpoint rxjs');
  assert.match(ctx(s.prompt('co dalej?')), /CHECKPOINT in progress[\s\S]*task: "parser"/);
  const st = s.state();
  st.checkpoint.startedAt -= 3 * 3600000;
  s.writeState(st);
  const r = s.prompt('co dalej?');
  assert.match(r.json.systemMessage, /wygasł po 2 h/);
  assert.doesNotMatch(ctx(r), /CHECKPOINT/);
  assert.ok(s.events().some((e) => e.type === 'checkpoint_expired'));

  s.prompt('/mentor:checkpoint rxjs');
  const st2 = s.state();
  st2.checkpoint.startedAt -= 30 * 60000;
  s.writeState(st2);
  s.prompt('Odpowiedzi: 1) switchMap anuluje poprzedni strumień, 2) mergeMap nie, 3) wynik to [1,2,3], bo concatMap czeka na każdy.');
  assert.match(s.prompt('/mentor:checkpoint done 2/3').json.systemMessage, /2\/3 w 30 min/, 'time until the answers were pasted');
  s.prompt('/mentor:checkpoint rxjs');
  assert.match(s.prompt('/mentor:checkpoint done 3/3 18').json.systemMessage, /3\/3 w 18 min/, 'or the time the user gives');
});

test('a checkpoint without AI is timed and recorded per topic', () => {
  const s = setup();
  assert.match(s.prompt('/mentor:checkpoint').json.systemMessage, /checkpoint <temat>/);
  assert.match(s.prompt('/mentor:checkpoint done 1/3').json.systemMessage, /Nie trwa żaden sprawdzian/);
  const start = s.prompt('/mentor:checkpoint RxJS');
  assert.match(start.json.systemMessage, /Sprawdzian bez AI: rxjs/);
  assert.match(ctx(start), /first one on this topic: it is the baseline/);
  assert.match(ctx(s.prompt('pomóż mi z zadaniem 2')), /CHECKPOINT in progress on "rxjs".*Do not give hints/);
  const st = s.state();
  st.checkpoint.startedAt -= 25 * 60000;
  s.writeState(st);
  assert.match(s.prompt('/mentor:checkpoint done 2/3').json.systemMessage, /rxjs: 2\/3 w 25 min/);
  assert.match(fs.readFileSync(path.join(s.data, 'LEARNING.md'), 'utf8'), /## Checkpoint rxjs .*\n- result: 2\/3 in 25 min, without AI/);
  assert.match(ctx(s.prompt('/mentor:checkpoint rxjs')), /Earlier checkpoints on it: .* 2\/3 in 25 min/);
  assert.match(ctx(s.prompt('/mentor:review-week')), /checkpoints without AI \(the cleanest measure[^)]*\): rxjs: \d{4}-\d\d-\d\d 2\/3 in 25 min/);
});

test('the checkpoint time ends at the last long prompt, so a long question does not stop it early', () => {
  const s = setup();
  s.prompt('/mentor:checkpoint rxjs');
  const st = s.state();
  st.checkpoint.startedAt -= 40 * 60000;
  s.writeState(st);
  s.prompt('W zadaniu 2: czy „strumień zakończony” oznacza complete, czy też error? Pytam, bo od tego zależy, czy liczyć wartość z catchError jako ostatnią.');
  const s2 = s.state();
  s2.checkpoint.answeredAt -= 30 * 60000; // the question came early
  s.writeState(s2);
  s.prompt('Odpowiedzi: 1) switchMap anuluje poprzedni strumień, 2) complete i error kończą oba, 3) wynik to [1,2,3], bo concatMap czeka na każdy z nich.');
  const done = s.prompt('/mentor:checkpoint done 2/3');
  assert.match(done.json.systemMessage, /2\/3 w 40 min.*Inny czas\?/);
});

test('answers pasted in a checkpoint are not gated, and a pause does not hide the checkpoint', () => {
  const s = setup();
  s.prompt('/mentor:checkpoint rxjs');
  assert.strictEqual(s.prompt('1. mergeMap\n2. Napisz to przez switchMap, bo add the missing unsubscribe').code, 0);
  s.prompt('/mentor:off pilna poprawka na produkcji');
  const line = ctx(s.prompt('co dalej?'));
  assert.match(line, /CHECKPOINT in progress on "rxjs"/);
  assert.match(line, /PAUSED/);
  s.prompt('/mentor:on');
  s.prompt('/mentor:checkpoint done 2/3');
  assert.strictEqual(s.prompt('napisz to').code, 2, 'the gate is back');
});

test('a checkpoint and a task on the same #topic are one topic', () => {
  const s = setup();
  s.prompt('/mentor:checkpoint #RxJS');
  assert.match(s.prompt('/mentor:checkpoint done 2/3 20').json.systemMessage, /Sprawdzian rxjs: 2\/3/);
  s.prompt('/mentor:task parser #rxjs');
  s.prompt('/mentor:done');
  const progress = s.prompt('/mentor:progress').json.systemMessage;
  assert.match(progress, /^ *rxjs: sprawdziany 2\/3 · podpowiedzi 0/m);
  assert.doesNotMatch(progress, /#rxjs/);
  assert.match(s.prompt('/mentor:checkpoint #').json.systemMessage, /checkpoint <temat>/, 'a lone # is no topic');
});
