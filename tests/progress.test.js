'use strict';
// /mentor:progress: every measure over the whole history, in a file the user can open.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { setup, ctx } = require('./helpers');

function withHistory() {
  const s = setup();
  s.prompt('/mentor:status'); // creates the data directory
  const at = (day) => `2026-${day}T10:00:00.000Z`;
  const done = (day, extra) => ({ v: 2, ts: at(day), type: 'task_done', project: 'shop', pid: 'x', minutes: 40, mode: 'practice', ...extra });
  const events = [
    done('05-04', { title: 'cart totals', hint: 3, topics: ['rxjs'], totalLines: 30 }),
    { v: 2, ts: at('05-20'), type: 'checkpoint_done', project: 'shop', pid: 'x', topic: 'rxjs', solved: 1, total: 3, minutes: 25 },
    done('06-02', { hint: 1, topics: ['rxjs'], scopeLines: 12, otherLines: 40, totalLines: 52 }),
    done('06-09', { title: 'retry | backoff', hint: 0, topics: ['rxjs'], transfer: true, pausedWork: 5 }),
    { v: 2, ts: at('07-01'), type: 'checkpoint_done', project: 'shop', pid: 'x', topic: 'rxjs', solved: 3, total: 3, minutes: 18 },
    done('07-02', { title: 'tokens', hint: 2, topics: ['di'] }),
  ];
  fs.writeFileSync(path.join(s.data, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  fs.writeFileSync(path.join(s.data, 'LEARNING.md'), '- check: ok rxjs\n- check: miss rxjs\n- check: ok di\n');
  return s;
}

test('/mentor:progress shows a line per topic and writes the full tables to progress.md', () => {
  const s = withHistory();
  const r = s.prompt('/mentor:progress');
  assert.match(r.json.systemMessage, /rxjs: sprawdziany 1\/3 → 3\/3 · podpowiedzi 3 → 1 → 0\*/);
  assert.match(r.json.systemMessage, /di: podpowiedzi 2/);
  const file = fs.readFileSync(path.join(s.data, 'progress.md'), 'utf8');
  assert.match(file, /^## rxjs$/m);
  assert.match(file, /\| 2026-05-20 \| 1\/3 \| 25 min \|/);
  assert.match(file, /\| 2026-06-02 \| \(no title\) \| 1 \| 12\/52 \|/);
  assert.match(file, /\| 2026-06-09 \| retry \\\| backoff \| 0\* \|/, 'a pipe in a title does not break the table');
  assert.match(file, /1 of 2 check questions/);
  assert.match(ctx(r), /progress\.md/);
  assert.match(ctx(r), /do not grade/i);
});

test('/mentor:progress <topic> shows only that topic, and says so when it has no data', () => {
  const s = withHistory();
  const one = s.prompt('/mentor:progress DI');
  assert.match(one.json.systemMessage, /di: podpowiedzi 2/);
  assert.doesNotMatch(one.json.systemMessage, /rxjs/);
  assert.match(fs.readFileSync(path.join(s.data, 'progress.md'), 'utf8'), /^## rxjs$/m, 'the file keeps every topic');
  assert.match(s.prompt('/mentor:progress graphql').json.systemMessage, /brak danych dla „graphql”.*di, rxjs/);
  assert.match(setup().prompt('/mentor:progress').json.systemMessage, /brak danych/i);
});

test('/mentor:forget covers progress.md', () => {
  const s = withHistory();
  s.prompt('/mentor:progress');
  s.prompt('/mentor:forget text');
  assert.ok(!fs.existsSync(path.join(s.data, 'progress.md')), 'it holds titles');
});

test('a long history reaches the model as its newest rows, and the file keeps all of it', () => {
  const s = withHistory();
  const file = path.join(s.data, 'events.jsonl');
  const many = Array.from({ length: 120 }, (_, i) => JSON.stringify({ v: 2, ts: new Date(Date.UTC(2026, 7, 1) + i * 3600000).toISOString(),
    type: 'task_done', project: 'shop', pid: 'x', minutes: 40, title: `task number ${i} ${'with a long title '.repeat(5)}`, hint: 1, topics: ['rxjs'] }));
  fs.appendFileSync(file, many.join('\n') + '\n');
  const text = ctx(s.prompt('/mentor:progress'));
  assert.match(text, /task number 119 /);
  assert.match(text, /\(… \d+ earlier rows in the file\)/);
  assert.doesNotMatch(text, /task number 5 /);
  assert.match(text, /^## di$/m, 'the topics after it are there too');
  assert.match(text, /\| 2026-05-20 \| 1\/3 \|/, 'a short table is whole');
  assert.match(fs.readFileSync(path.join(s.data, 'progress.md'), 'utf8'), /task number 0 /);
});
