'use strict';
// Event log, journal and the Stop hook.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { tempRoot, setup, commit, lines, ctx, codeLines } = require('./helpers');

test('whats-new is logged and gets the journal path', () => {
  const s = setup();
  s.env.CLAUDE_PLUGIN_OPTION_FOCUS_TOPICS = 'Angular signals';
  const r = s.prompt('/mentor:whats-new angular');
  assert.match(ctx(r), /not created yet/);
  assert.match(ctx(r), /Angular signals/);
  assert.ok(s.events().some((e) => e.type === 'whats_new' && e.argChars === 7 && !('arg' in e)), 'only the length by default');
  assert.match(ctx(s.prompt('/mentor:review-week')), /what's-new checks: 1/);
});

test('Stop hook logs large code blocks in answers while mentor mode is active', () => {
  const s = setup();
  s.prompt('/mentor:task kod w czacie');
  const big = 'Here it is:\n```js\n' + lines(20) + '```\n';
  assert.strictEqual(s.stop({ last_assistant_message: 'Look at line 12 of app.js.\n```js\nconst a = 1;\n```' }).code, 0);
  assert.strictEqual(s.stop({ last_assistant_message: big }).code, 0);

  const transcript = path.join(s.root, 'transcript.jsonl');
  fs.writeFileSync(transcript, [
    { type: 'user', message: { content: 'napisz to' } },
    { type: 'assistant', message: { content: [{ type: 'text', text: '```ts\n' + lines(9, 'first') }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } },
    { type: 'assistant', message: { content: [{ type: 'text', text: lines(9, 'second') + '```' }] } },
  ].map((e) => JSON.stringify(e)).join('\n') + '\n');
  s.stop({ transcript_path: transcript });

  const logged = s.events().filter((e) => e.type === 'code_in_chat');
  assert.deepStrictEqual(logged.map((e) => e.lines), [20, 18]);
  assert.strictEqual(logged[0].task, 'kod w czacie');
  assert.match(ctx(s.prompt('/mentor:review-week')), /large block of new code while mentor mode was active: 2 \(20 lines at hint 0\/4/);

  s.prompt('/mentor:off normalny tryb na chwilę');
  s.stop({ last_assistant_message: big });
  assert.strictEqual(s.events().filter((e) => e.type === 'code_in_chat').length, 2, 'not logged during a pause');
  assert.strictEqual(codeLines('~~~\na\n```\nb\n~~~\nc'), 3, 'a ``` line inside a ~~~ block is content, not its end');
});

test('due repetition items are counted at session start and in the review', () => {
  const s = setup();
  fs.mkdirSync(s.data, { recursive: true });
  fs.writeFileSync(path.join(s.data, 'LEARNING.md'), [
    '- [ ] repeat: RxJS switchMap (box 1, due 2000-01-01)',
    '- [ ] repeat: Angular signals (box 3, due 2999-01-01)',
    '- repeat: change detection',
    '- [x] repeat: closures (mastered 2026-01-01)',
  ].join('\n'));
  assert.match(ctx(s.start()), /Due in the learning journal: 2 repetition topic\(s\), 0 transfer exercise\(s\)/);
  assert.match(ctx(s.prompt('/mentor:review-week')), /Repetition items due today or earlier: 2/);
});

test('events carry a project id; same folder names are told apart; old events are pruned', () => {
  const root = tempRoot();
  const mk = (sub) => {
    fs.mkdirSync(path.join(root, sub));
    return setup({ root: path.join(root, sub) });
  };
  const a = mk('a');
  const b = mk('b');
  // Same basename in two places: rename both repos to "app".
  for (const s of [a, b]) {
    const target = path.join(path.dirname(s.repo), 'app');
    fs.renameSync(s.repo, target);
    s.repo = target;
    s.env.CLAUDE_PROJECT_DIR = target;
  }
  b.env.CLAUDE_PLUGIN_DATA = a.data;
  b.data = a.data;
  a.prompt('/mentor:off pierwszy projekt');
  b.prompt('/mentor:off drugi projekt');
  const pauses = a.events().filter((e) => e.type === 'pause');
  assert.notStrictEqual(pauses[0].pid, pauses[1].pid);
  assert.match(ctx(a.prompt('/mentor:review-week')), /\[app#\w{4}\] pierwszy projekt[\s\S]*\[app#\w{4}\] drugi projekt/);

  const old = JSON.stringify({ ts: '2000-01-01T00:00:00.000Z', type: 'pause', project: 'x', reason: 'stare' });
  fs.appendFileSync(path.join(a.data, 'events.jsonl'), old + '\n');
  a.start();
  assert.ok(!a.events().some((e) => e.reason === 'stare'), 'events older than keep_days are removed');
});

test('code in chat: diffs, logs and quotes of the repo do not count', () => {
  const s = setup();
  const own = lines(20, 'already in the repo');
  s.append('app.js', own);
  commit(s.repo, 'own code');
  s.prompt('/mentor:task cytaty');
  s.stop({ last_assistant_message: '```diff\n' + lines(30, 'diff line') + '```' });
  s.stop({ last_assistant_message: '```text\n' + lines(30, 'log line') + '```' });
  s.stop({ last_assistant_message: 'Look at your code:\n```js\n' + own + '```' });
  assert.ok(!s.events().some((e) => e.type === 'code_in_chat'));
  s.stop({ last_assistant_message: '```js\n' + own + lines(16, 'brand new') + '```' });
  assert.strictEqual(s.events().filter((e) => e.type === 'code_in_chat')[0].lines, 16);
});

test('dates are local everywhere', () => {
  const s = setup();
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  assert.match(ctx(s.prompt('/mentor:review-week')), new RegExp(`Today is ${today}`));
  fs.mkdirSync(s.data, { recursive: true });
  fs.writeFileSync(path.join(s.data, 'LEARNING.md'), `- [ ] repeat: a (box 1, due ${today})\n`);
  assert.match(ctx(s.prompt('/mentor:review-week')), /due today or earlier: 1/);
});

test('the log keeps no user text by default; log_text keeps it; /mentor:forget cleans up', () => {
  const s = setup();
  s.prompt('napisz mi parser dla tajnego protokołu XYZ');
  s.prompt('/mentor:try podejrzewam, że pole długości ramki jest big-endian');
  let events = s.events();
  const block = events.find((e) => e.type === 'gate_block');
  assert.ok(!('prompt' in block) && block.promptChars > 20, 'only the length of the prompt');
  assert.ok(!('text' in events.find((e) => e.type === 'try')));
  assert.ok(events.every((e) => e.v === 2), 'events carry the schema version');
  assert.doesNotMatch(fs.readFileSync(path.join(s.data, 'events.jsonl'), 'utf8'), /XYZ|big-endian/);

  s.env.CLAUDE_PLUGIN_OPTION_LOG_TEXT = 'true';
  s.prompt('/mentor:try druga hipoteza: suma kontrolna liczona od złego offsetu');
  assert.match(s.events().filter((e) => e.type === 'try').pop().text, /suma kontrolna/);

  assert.match(s.prompt('/mentor:forget text').json.systemMessage, /usunięto treść z 3 zdarzeń/);
  assert.doesNotMatch(fs.readFileSync(path.join(s.data, 'events.jsonl'), 'utf8'), /suma kontrolna/);
  assert.match(s.prompt('/mentor:forget all').json.systemMessage, /usunięto \d+ zdarzeń/);
  events = fs.readFileSync(path.join(s.data, 'events.jsonl'), 'utf8').trim().split('\n').filter(Boolean);
  assert.ok(events.length <= 1, 'only what came after the forget');
  assert.match(s.prompt('/mentor:forget cokolwiek').json.systemMessage, /forget all/);
});

test('/mentor:forget text removes everything the user typed, also titles, reasons and notes', () => {
  const s = setup();
  s.prompt('/mentor:task Poufny-parser #protokoły --mine src/poufne/**');
  s.prompt('/mentor:off poufny powód przerwy');
  s.decision('Write', { file_path: path.join(s.repo, '.claude', 'rules', 'poufne.md') });
  s.prompt('/mentor:on');
  s.prompt('/mentor:done poufna notatka z zadania');
  s.prompt('/mentor:task Poufne drugie zadanie');
  s.prompt('/mentor:task Trzecie zadanie');
  assert.match(fs.readFileSync(path.join(s.data, 'events.jsonl'), 'utf8'), /poufn/i);
  fs.writeFileSync(path.join(s.data, 'errors.log'), 'SyntaxError: poufne\n');

  const msg = s.prompt('/mentor:forget text').json.systemMessage;
  assert.match(msg, /zostały typy, czasy, liczby, tematy i nazwy repo/);
  assert.doesNotMatch(fs.readFileSync(path.join(s.data, 'events.jsonl'), 'utf8'), /poufn|Trzecie/i);
  assert.ok(!fs.existsSync(path.join(s.data, 'errors.log')), 'an error may quote the input');
  const review = ctx(s.prompt('/mentor:review-week'));
  assert.match(review, /pauses \(\/mentor:off\): 1\n {2}- .* \(text removed\)/);
  assert.match(review, /protokoły: 0/, 'topics and numbers are still there');
  assert.doesNotMatch(review, /undefined/);
});

test('errors.log does not grow without a limit', () => {
  const s = setup();
  fs.mkdirSync(s.data, { recursive: true });
  const log = path.join(s.data, 'errors.log');
  fs.writeFileSync(log, 'old line\n'.repeat(60000));
  fs.writeFileSync(path.join(s.data, 'state'), 'not a directory'); // every hook fails to save its state
  s.prompt('/mentor:task parser');
  assert.ok(fs.statSync(log).size < 300000, `${fs.statSync(log).size} bytes`);
  assert.match(fs.readFileSync(log, 'utf8'), /prompt: Error: /, 'the newest error is there');
});

test('code from the chat is not written to a temporary file', () => {
  const s = setup();
  const temp = path.join(s.root, 'temp');
  fs.mkdirSync(temp);
  Object.assign(s.env, { TEMP: temp, TMP: temp, TMPDIR: temp });
  const seen = [];
  // macOS also reports the creation of the watched directory itself, under its own name.
  const watcher = fs.watch(temp, (event, file) => { if (file !== path.basename(temp)) seen.push(file); });
  s.append('app.js', lines(20, 'quoted from the repo'));
  s.stop({ last_assistant_message: '```js\n' + lines(20, 'quoted from the repo') + '```' });
  assert.ok(!fs.existsSync(path.join(s.data, 'events.jsonl')) || !s.events().some((e) => e.type === 'code_in_chat'), 'a quote');
  return new Promise((resolve) => setTimeout(resolve, 200)).then(() => {
    watcher.close();
    assert.deepStrictEqual(seen, []);
  });
});

test('code in chat is expected in explain mode and not logged there', () => {
  const s = setup();
  s.prompt('/mentor:task parser --mode explain');
  s.stop({ last_assistant_message: '```js\n' + lines(20) + '```' });
  assert.ok(!s.events().some((e) => e.type === 'code_in_chat'));
  s.prompt('/mentor:mode practice');
  s.stop({ last_assistant_message: '```js\n' + lines(20) + '```' });
  assert.strictEqual(s.events().filter((e) => e.type === 'code_in_chat').length, 1);
});

test('results stay in the log past keep_days without their text, so the trend covers the whole history', () => {
  const s = setup();
  const old = (type, more) => JSON.stringify({ v: 2, ts: '2020-01-01T10:00:00.000Z', type, project: 'x', pid: 'x', ...more });
  fs.mkdirSync(s.data, { recursive: true });
  fs.writeFileSync(path.join(s.data, 'events.jsonl'), [
    old('task_done', { title: 'poufny projekt', learned: 'notatka', scope: ['src/**'], hint: 3, topics: ['rxjs'], minutes: 5, transfer: true }),
    old('checkpoint_done', { topic: 'rxjs', solved: 1, total: 3, minutes: 20 }),
    old('edit_block', { tool: 'Edit', file: 'app.js' }),
  ].join('\n') + '\n');
  s.start();
  assert.deepStrictEqual(s.events().map((e) => e.type), ['task_done', 'checkpoint_done']);
  assert.doesNotMatch(fs.readFileSync(path.join(s.data, 'events.jsonl'), 'utf8'), /poufny|notatka|src/);
  const review = ctx(s.prompt('/mentor:review-week'));
  assert.match(review, /rxjs: 2020-01-01 1\/3 in 20 min[\s\S]*help needed per topic.*rxjs: 3/);
  assert.match(review, /transfer exercises done as tasks: "rxjs" hint 3/);
});
