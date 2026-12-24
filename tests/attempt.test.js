'use strict';
// What counts as the user's attempt in the working tree.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { setup, commit, lines, ctx, looksLikeWrite } = require('./helpers');

test('task snapshot: earlier changes and a one-line touch are not an attempt', () => {
  const s = setup();
  s.append('unrelated.js', lines(10, 'dirty before the task'));
  const started = s.prompt('/mentor:task walidacja IP');
  assert.strictEqual(started.code, 0);
  assert.match(started.json.systemMessage, /Zadanie: walidacja IP/);

  const blocked = s.prompt('pokaż mi rozwiązanie');
  assert.strictEqual(blocked.code, 2, 'pre-existing dirt does not count as an attempt');
  assert.match(blocked.stderr, /„walidacja IP” w kodzie zmieniło się 0 z wymaganych 3/);

  s.append('app.js', 'function isIp(s) {}\n');
  assert.strictEqual(s.prompt('pokaż mi rozwiązanie').code, 2, 'one line is below attempt_min_lines');
  s.append('app.js', '  // split into octets\n  // check the range\n');
  assert.strictEqual(s.prompt('pokaż mi rozwiązanie').code, 0);
});

test('attempt_min_lines is configurable', () => {
  const s = setup();
  s.env.CLAUDE_PLUGIN_OPTION_ATTEMPT_MIN_LINES = '1';
  s.prompt('/mentor:task jedna linia');
  s.append('app.js', 'fix();\n');
  assert.strictEqual(s.prompt('napraw resztę').code, 0);
});

test('generated files, lock files and build output do not open the gate', () => {
  const s = setup();
  s.prompt('/mentor:task artefakty');
  fs.mkdirSync(path.join(s.repo, 'coverage'));
  fs.writeFileSync(path.join(s.repo, 'coverage', 'coverage.json'), lines(50));
  fs.mkdirSync(path.join(s.repo, 'dist', 'js'), { recursive: true });
  fs.writeFileSync(path.join(s.repo, 'dist', 'js', 'main.js'), lines(50));
  fs.writeFileSync(path.join(s.repo, 'package-lock.json'), lines(50));
  fs.writeFileSync(path.join(s.repo, 'test.log'), lines(50));
  assert.strictEqual(s.prompt('napisz to').code, 2);

  s.env.CLAUDE_PLUGIN_OPTION_ATTEMPT_IGNORE = 'src/generated/';
  fs.mkdirSync(path.join(s.repo, 'src', 'generated'), { recursive: true });
  fs.writeFileSync(path.join(s.repo, 'src', 'generated', 'api.ts'), lines(50));
  assert.strictEqual(s.prompt('napisz to').code, 2, 'attempt_ignore adds own patterns');

  fs.writeFileSync(path.join(s.repo, 'parser.js'), lines(5));
  assert.strictEqual(s.prompt('napisz to').code, 0);
});

test('implicit task counts the work of this session, not work from before it', () => {
  const s = setup();
  s.append('app.js', lines(10, 'left from yesterday'));
  s.start();
  s.prompt('/mentor:hint utknąłem na parserze');
  assert.strictEqual(s.prompt('pokaż mi rozwiązanie').code, 2, 'changes from before the session do not count');

  const w = setup();
  w.start();
  w.append('app.js', lines(4, 'my own start'));
  w.prompt('/mentor:hint utknąłem na parserze');
  assert.strictEqual(w.prompt('pokaż mi rozwiązanie').code, 0, 'work done in this session counts');
});

test('committing work in progress during a task counts as an attempt', () => {
  const s = setup();
  s.prompt('/mentor:task walidacja');
  s.append('app.js', lines(3, 'isIp'));
  commit(s.repo, 'wip');
  assert.strictEqual(s.prompt('popraw mój kod').code, 0);
});

test('untracked files with Polish names are seen by the snapshot', () => {
  const s = setup();
  const file = 'zadanie-ż.js';
  s.append(file, 'a\n');
  s.prompt('/mentor:task polskie nazwy');
  assert.strictEqual(s.prompt('napisz to').code, 2);
  s.append(file, lines(3, 'moja próba'));
  assert.strictEqual(s.prompt('napisz to').code, 0);
});

test('/mentor:try opens the gate without touching files and needs a real sentence', () => {
  const s = setup();
  s.prompt('/mentor:task strumień się nie odświeża');
  assert.strictEqual(s.prompt('napraw to').code, 2);
  assert.strictEqual(s.prompt('/mentor:try nie wiem').code, 2);
  const tried = s.prompt('/mentor:try podejrzewam, że subskrypcja nie jest odnawiana po zmianie trasy');
  assert.match(tried.json.systemMessage, /Bramka dla „strumień się nie odświeża” otwarta/);
  assert.match(ctx(tried), /hypothesis.*subskrypcja/);
  assert.strictEqual(s.prompt('napraw to').code, 0);
  assert.match(ctx(s.prompt('/mentor:review-week')), /\/mentor:try: 1/);
});

test('blank lines, whitespace and formatters are not an attempt', () => {
  const s = setup();
  s.append('app.js', 'function a() {\nreturn 1;\n}\n');
  commit(s.repo, 'code');
  s.prompt('/mentor:task białe znaki');
  s.append('app.js', '\n\n\n\n\n');
  assert.strictEqual(s.prompt('napisz to').code, 2, 'blank lines');
  fs.writeFileSync(path.join(s.repo, 'app.js'), 'console.log(1);\nfunction a() {\n    return 1;\n}\n');
  assert.strictEqual(s.prompt('napisz to').code, 2, 'reindenting');
  fs.writeFileSync(path.join(s.repo, 'empty.js'), '\n\n\n\n');
  assert.strictEqual(s.prompt('napisz to').code, 2, 'a new file with blank lines');

  for (const cmd of ['npx prettier -w .', 'npm run format', 'pnpm lint:fix', 'yarn fix', 'gofmt -w .', 'cargo fmt', 'black .',
    'ruff format src', 'dotnet format', 'npx prisma generate', 'go fmt ./...']) {
    assert.ok(looksLikeWrite(cmd), `should flag: ${cmd}`);
  }
  for (const cmd of ['black --check .', 'npm run format:check', 'ruff format --check', 'npx prettier --check .']) {
    assert.ok(!looksLikeWrite(cmd), `should pass: ${cmd}`);
  }
});

test('build/ and out/ are skipped only at the repo root', () => {
  const s = setup();
  s.prompt('/mentor:task skrypty');
  fs.mkdirSync(path.join(s.repo, 'build'));
  fs.writeFileSync(path.join(s.repo, 'build', 'bundle.js'), lines(10));
  assert.strictEqual(s.prompt('napisz to').code, 2);
  fs.mkdirSync(path.join(s.repo, 'scripts', 'build'), { recursive: true });
  fs.writeFileSync(path.join(s.repo, 'scripts', 'build', 'release.js'), lines(3, 'real code'));
  assert.strictEqual(s.prompt('napisz to').code, 0);
});

test('rewriting uncommitted lines counts line by line, reindenting them does not', () => {
  const s = setup();
  s.append('draft.js', lines(30, 'draft'));
  s.prompt('/mentor:task przepisanie');
  s.prompt('/mentor:off normalny tryb na chwilę');
  fs.writeFileSync(path.join(s.repo, 'draft.js'), lines(30, 'rewritten'));
  s.prompt('/mentor:on');
  assert.strictEqual(s.state().task.pausedWork, 60, '30 lines out, 30 lines in, as git counts them');

  const r = setup();
  r.append('draft.js', lines(30, 'draft'));
  r.append('app.js', 'if (x) {\nrun();\nstop();\nwait();\n}\n');
  r.prompt('/mentor:task białe znaki');
  fs.writeFileSync(path.join(r.repo, 'draft.js'), lines(30, 'draft').replace(/^(?=.)/gm, '    '));
  fs.writeFileSync(path.join(r.repo, 'app.js'), 'console.log(1);\nif (x) {\n  run();\n  stop();\n  wait();\n}\n');
  execFileSync('git', ['add', 'draft.js'], { cwd: r.repo });
  assert.strictEqual(r.prompt('napisz to').code, 2);
  assert.strictEqual(r.events().pop().lines, 0, 'neither whitespace nor staging a file changes code');
});

test('added lines that start with ++ or -- are code, not diff headers', () => {
  const s = setup();
  s.append('query.sql', 'select 1;\n-- old comment\n-- second comment\n-- third comment\n');
  commit(s.repo, 'sql');
  s.prompt('/mentor:task liczniki');
  s.append('app.js', '++i;\n++j;\n++k;\n');
  assert.strictEqual(s.prompt('napisz resztę').code, 0, 'three lines were added');
  fs.writeFileSync(path.join(s.repo, 'query.sql'), 'select 1;\n');
  assert.match(ctx(s.prompt('/mentor:done')), /query\.sql \| \+0 -3/);
});

test('a very dirty tree keeps the state file small', () => {
  const s = setup();
  for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(s.repo, `dump-${i}.txt`), lines(1500, `file ${i}`));
  s.prompt('/mentor:task porządki');
  assert.ok(fs.statSync(s.stateFile()).size < 250000, `${fs.statSync(s.stateFile()).size} bytes`);
  s.append('dump-39.txt', lines(3, 'more'));
  assert.strictEqual(s.prompt('napisz resztę').code, 0, 'files past the limit are still compared by their line count');
});

test('a task from an older version is measured from the update on, whichever prompt comes first', () => {
  // Versions before 0.7.4 hashed the lines in another way: their pictures cannot be compared.
  const old = (b) => ({ ...b, v: 2, files: Object.fromEntries(Object.entries(b.files).map(([f, x]) => [f, { h: 'old', n: x.n }])) });
  const outdated = () => {
    const s = setup();
    for (const f of ['a.js', 'b.js', 'c.js']) s.append(f, lines(6, 'before the task'));
    s.prompt('/mentor:task parser');
    const st = s.state();
    st.task.baseline = old(st.task.baseline);
    st.task.attemptBaseline = st.task.baseline;
    for (const x of Object.values(st.sessions)) x.baseline = old(x.baseline);
    s.writeState(st);
    return s;
  };
  assert.strictEqual(outdated().prompt('napisz to').code, 2, 'nothing was written since');
  const command = outdated();
  command.append('app.js', lines(4, 'mine'));
  command.prompt('/mentor:hint');
  assert.strictEqual(command.prompt('napisz to').code, 2, 'the start of the count is the first prompt');
  command.append('app.js', lines(4, 'mine, later'));
  assert.strictEqual(command.prompt('napisz to').code, 0);
  assert.doesNotMatch(ctx(outdated().prompt('/mentor:done')), /a\.js \|/, 'changes from before the task are not reviewed');
});
