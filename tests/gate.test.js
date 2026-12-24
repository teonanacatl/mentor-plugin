'use strict';
// Try-first gate: which prompts count as a request for code.

const test = require('node:test');
const assert = require('node:assert');
const { setup, ctx } = require('./helpers');
const { gateRule } = require('../plugins/mentor/scripts/lib/gate.js');

const cfg = { gateRegex: '' };

test('gate blocks a request for code in a clean repo, lets questions through', () => {
  const s = setup();
  const blocked = s.prompt('Napisz mi funkcję walidującą adres IP');
  assert.strictEqual(blocked.code, 2);
  assert.match(blocked.stderr, /najpierw Twoja próba/);
  assert.match(blocked.stderr, /Od początku tej sesji w kodzie zmieniło się 0 z wymaganych 3 linii/);

  const question = s.prompt('Jak działa change detection w Angularze?');
  assert.strictEqual(question.code, 0);
  assert.match(ctx(question), /ACTIVE · no task started/);
  assert.ok(s.events().some((e) => e.type === 'gate_block' && e.lines === 0));
});

test('the gate catches orders and lets information questions through', () => {
  const s = setup();
  const pass = [
    'How do I fix this?', 'What is the best way to fix it?', 'popraw mnie, jeśli się mylę',
    'Can you show me the code path that handles auth?', 'Should I write a test for this?',
    'Myślę, że napiszę tu serwis i dopiszę walidację — czy to dobry kierunek?', 'Sam to przepiszę, tylko powiedz gdzie leży interfejs',
    'Poprawię to jutro', 'jak to naprawić?', 'Czy powinienem dopisać test?', 'A gdzie dodać ten import?',
  ];
  const block = [
    'stwórz komponent logowania', 'dokończ tę funkcję', 'rozwiąż to', 'create the function for me', 'refactor this module',
    'add the missing method', 'solve it', 'can you code this up?', 'napisz to', 'NAPISZ walidację', 'Popraw mi to',
    'pokaż mi rozwiązanie', 'pokaz mi gotowy kod', 'zrób to za mnie', 'Czy możesz napisać ten serwis?',
    'write me the code for it', 'Ok, napisz to.', 'Rozumiem problem. Teraz zaimplementuj resztę.', '/ napisz to',
  ];
  for (const p of pass) assert.strictEqual(s.prompt(p).code, 0, `should pass: ${p}`);
  for (const p of block) assert.strictEqual(s.prompt(p).code, 2, `should block: ${p}`);
  assert.strictEqual(s.prompt('/review napisz mi to').code, 0, 'a real slash command is not gated');
});

test('an order that names the thing without "the" stops too', () => {
  const s = setup();
  assert.strictEqual(s.prompt('Write splitLine for me').code, 2);
  for (const p of ['Write splitLine in src/csv.js for me', 'Implement splitLine', 'Fix splitLine', 'Finish splitLine for me',
    'Add validation to the form', 'Add a field that is required', 'Add field that is required', 'Can you implement splitLine?',
    'ok, now fix parse_line', 'Refactor UserService', 'Update src/csv.js', 'Write `splitLine` for me', 'Fix `splitLine`',
    'Please add tests', 'Generate tests for the parser']) {
    assert.ok(gateRule(cfg, p), `should block: ${p}`);
  }
});

test('the log names the rule also when the order is phrased as a request', () => {
  assert.strictEqual(gateRule(cfg, 'Can you implement splitLine?'), 'en-bare');
  assert.strictEqual(gateRule(cfg, 'Could you please fix parseLine?'), 'en-name');
});

test('the same words as a noun, a status or a question pass', () => {
  const s = setup();
  assert.strictEqual(s.prompt('Fix works, thanks').code, 0);
  for (const p of ['Fix nie działa, dlaczego?', 'Update zależności zrobiony, co dalej?', 'Refactor done, what next?',
    'Build fails with TS2322, what does it mean?', 'Build GitHub Actions nie przechodzi', 'Complete beginner here, where do I start?',
    'Write access is denied, why?', 'Write in Polish please', 'Write why this fails', 'Add validation here or in the service?',
    "I'll write tests myself", 'Does `fix splitLine` make a good commit title?', 'write summary of what I learned', 'create commit',
    'Add button does nothing when clicked, why?', 'Create React App is deprecated, right?', 'Finish line is close',
    'Implement vs extend: what is the difference?', 'Update RxJS first?', 'create się nie kompiluje', 'write jest wolny',
    'Add RxJS to the learning journal', 'Write notes about signals', 'Generate questions about RxJS', 'Create issue on GitHub']) {
    assert.strictEqual(gateRule(cfg, p), null, `should pass: ${p}`);
  }
});

test('a very long prompt does not slow the gate down', () => {
  for (const p of ['ok '.repeat(20000) + 'write', 'write foo '.repeat(20000), 'add x ' + 'a or b '.repeat(20000), '`a` '.repeat(20000)]) {
    const start = Date.now();
    gateRule(cfg, p);
    assert.ok(Date.now() - start < 1000, `${Date.now() - start} ms for ${p.slice(0, 12)}…`);
  }
});

test('outside a git repo the gate stays open', () => {
  const s = setup({ git: false });
  assert.strictEqual(s.prompt('napisz funkcję').code, 0);
});

test('custom gate_regex without the u flag still works', () => {
  const s = setup();
  s.env.CLAUDE_PLUGIN_OPTION_GATE_REGEX = String.raw`\bplease code\b`;
  assert.strictEqual(s.prompt('please code it').code, 2);
  assert.strictEqual(s.prompt('napisz to').code, 0);
});

test('/mentor:wrong logs a false block and lets the next prompt through once', () => {
  const s = setup();
  assert.match(s.prompt('/mentor:wrong').json.systemMessage, /nie było ostatnio blokady/);
  const blocked = s.prompt('zrób to za mnie, a potem wyjaśnij każdy krok');
  assert.strictEqual(blocked.code, 2);
  assert.match(blocked.stderr, /\/mentor:wrong/);
  assert.match(s.prompt('/mentor:wrong chciałem tylko wyjaśnienia').json.systemMessage, /fałszywa blokada/);
  assert.strictEqual(s.prompt('zrób to za mnie, a potem wyjaśnij każdy krok').code, 0, 'one pass');
  assert.strictEqual(s.prompt('zrób to za mnie').code, 2, 'only once');
  const review = ctx(s.prompt('/mentor:review-week'));
  assert.match(review, /false blocks \(\/mentor:wrong\): 1 of 2 gate stops \(50%\)/);
  assert.strictEqual(s.prompt('zrób mi review tego pliku').code, 0, '"zrób mi review" is not an order for code');
});

test('/mentor:wrong takes back one block, not one block many times', () => {
  const s = setup();
  s.prompt('zrób to za mnie');
  assert.match(s.prompt('/mentor:wrong').json.systemMessage, /fałszywa blokada/);
  assert.strictEqual(s.prompt('zrób to za mnie').code, 0, 'the pass');
  assert.match(s.prompt('/mentor:wrong').json.systemMessage, /nie było ostatnio blokady/, 'that block is already taken back');
  assert.strictEqual(s.prompt('zrób to za mnie').code, 2);
  s.prompt('/mentor:wrong');
  assert.match(ctx(s.prompt('/mentor:review-week')), /false blocks \(\/mentor:wrong\): 2 of 2 gate stops \(100%\)/);
});
