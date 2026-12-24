'use strict';
// PreToolUse: edit blocking, shell guard, protected places, MCP tools.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { setup, ctx, looksLikeWrite, isTamper } = require('./helpers');

test('edits in the project are denied; plans, todos, memory and the journal stay writable', () => {
  const s = setup();
  assert.strictEqual(s.decision('Edit', { file_path: path.join(s.repo, 'app.js'), old_string: 'a', new_string: 'b' }), 'deny');
  assert.strictEqual(s.decision('Write', { file_path: 'relative/new.ts', content: 'x' }), 'deny');
  assert.strictEqual(s.decision('NotebookEdit', { notebook_path: path.join(s.repo, 'n.ipynb') }), 'deny');
  assert.strictEqual(s.decision('Write', { file_path: path.join(os.tmpdir(), 'elsewhere.js') }), 'deny', 'outside the project is not a loophole');

  for (const ok of [
    path.join(s.config, 'plans', 'plan.md'),
    path.join(s.config, 'todos', 'x.json'),
    path.join(s.config, 'projects', 'my-proj', 'memory', 'MEMORY.md'),
    path.join(s.data, 'LEARNING.md'),
  ]) {
    assert.strictEqual(s.tool('Write', { file_path: ok, content: 'x' }).stdout, '', `should allow: ${ok}`);
  }
  assert.strictEqual(s.tool('Read', { file_path: path.join(s.repo, 'app.js') }).stdout, '');
  assert.ok(s.events().some((e) => e.type === 'edit_block' && e.file === 'app.js'));
});

test("Claude cannot switch mentor off from the inside, not even during a pause", () => {
  const s = setup();
  s.prompt('/mentor:task x');
  const protectedFiles = [
    s.stateFile(),
    path.join(s.data, 'events.jsonl'),
    path.join(s.config, 'settings.json'),
    path.join(s.config, 'settings.local.json'),
    path.join(s.config, 'plugins', 'cache', 'mentor', 'scripts', 'pre-tool.js'),
    path.join(s.repo, '.claude', 'settings.local.json'),
  ];
  for (const f of protectedFiles) assert.strictEqual(s.decision('Write', { file_path: f, content: '{}' }), 'deny', `should deny: ${f}`);
  for (const cmd of ['claude plugin disable mentor@mentor-plugin', `echo {} > ${path.join(s.config, 'settings.json')}`,
    "jq '.enabledPlugins = {}' ~/.claude/settings.json > /tmp/s && mv /tmp/s ~/.claude/settings.json", 'rm .mentor',
    `node -e "require('fs').writeFileSync('${s.stateFile().replace(/\\/g, '/')}', '{}')"`]) {
    assert.strictEqual(s.decision('Bash', { command: cmd }), 'deny', `should deny: ${cmd}`);
  }
  assert.strictEqual(s.tool('Bash', { command: 'cat ~/.claude/settings.json' }).stdout, '', 'reading settings is fine');

  s.prompt('/mentor:off pilny hotfix na produkcji');
  assert.strictEqual(s.tool('Edit', { file_path: path.join(s.repo, 'app.js') }).stdout, '', 'the pause lifts project blocks');
  assert.strictEqual(s.decision('Write', { file_path: s.stateFile(), content: '{}' }), 'deny', 'but not the protection of the state');
  assert.strictEqual(s.decision('Bash', { command: 'claude plugin uninstall mentor' }), 'deny');
  assert.ok(s.events().filter((e) => e.type === 'tamper_block').length >= protectedFiles.length);
});

test('MCP tools: writes into the project are denied, other MCP tools pass', () => {
  const s = setup();
  assert.strictEqual(s.decision('mcp__filesystem__write_file', { path: path.join(s.repo, 'app.js'), content: 'x' }), 'deny');
  assert.strictEqual(s.decision('mcp__filesystem__edit_file', { path: 'app.js', edits: [] }), 'deny', 'relative to the project');
  assert.strictEqual(s.decision('mcp__fs__move_file', { source: path.join(s.config, 'plans', 'a.md'), destination: path.join(s.repo, 'b.js') }), 'deny');
  assert.strictEqual(s.decision('mcp__filesystem__write_file', { path: path.join(s.config, 'settings.json') }), 'deny');
  assert.strictEqual(s.tool('mcp__filesystem__read_file', { path: path.join(s.repo, 'app.js') }).stdout, '');
  assert.strictEqual(s.tool('mcp__calendar__create_event', { title: 'standup', start: '10:00' }).stdout, '', 'no path, no file write');
  assert.strictEqual(s.tool('mcp__filesystem__write_file', { path: path.join(s.config, 'plans', 'p.md') }).stdout, '');
  assert.ok(s.events().some((e) => e.type === 'edit_block' && e.tool === 'mcp__filesystem__write_file'));
});

test('shell guard: ask by default, deny or off on request', () => {
  const s = setup();
  assert.strictEqual(s.decision('Bash', { command: "sed -i 's/a/b/' app.js" }), 'ask');
  assert.strictEqual(s.tool('Bash', { command: 'git diff HEAD' }).stdout, '');
  s.env.CLAUDE_PLUGIN_OPTION_BASH_GUARD_DENY = 'true';
  assert.strictEqual(s.decision('Bash', { command: "sed -i 's/a/b/' app.js" }), 'deny');
  assert.ok(s.events().some((e) => e.type === 'shell_block'));
  s.env.CLAUDE_PLUGIN_OPTION_BASH_GUARD = 'false';
  assert.strictEqual(s.tool('Bash', { command: "sed -i 's/a/b/' app.js" }).stdout, '');
});

test('looksLikeWrite heuristics', () => {
  for (const cmd of ['echo x > out.txt', 'cat a >> b', 'echo x >| f', "sed -i 's/a/b/' f", 'perl -pi -e s/a/b/ f', 'cat x | tee y',
    'git apply fix.patch', 'git checkout -- app.js', 'git checkout app.js', 'git switch main', 'git stash', 'git stash pop',
    'git clean -fd', 'mv a b', 'ln -s a b', 'dd if=/dev/zero of=f bs=1k count=1', 'install -m 644 a /usr/local/bin/a',
    'Set-Content -Path a -Value b', 'npx prettier --write .', 'npx eslint --fix src', 'ng g c button',
    "node -e \"require('fs').writeFileSync('a','b')\""]) {
    assert.ok(looksLikeWrite(cmd), `should flag: ${cmd}`);
  }
  for (const cmd of ['git diff', 'npm test 2>&1', 'ls > /dev/null', 'ls 2>/dev/null', 'git log --oneline | head -5',
    "node -e \"[1].map(x => x)\"", 'grep -rn "foo" src', 'npx ng test --watch=false', 'Get-Content app.js',
    'grep -- "--fix" CHANGELOG.md', 'git stash list', 'npm install', 'git log --grep="--write"']) {
    assert.ok(!looksLikeWrite(cmd), `should pass: ${cmd}`);
  }
});

test('quoted text is data unless an interpreter runs it', () => {
  for (const cmd of ['git commit -m "add touch support"', "git commit -m 'rm the old parser; cp the new one'", 'grep -rn "rm " scripts',
    'grep -rn "writeFileSync" src', 'rg "git checkout" docs | head', 'git merge-base main HEAD', 'echo "tee and sponge"', 'cat src/tee.js',
    'git log --grep="touch " && npm test', "git commit -F - <<'EOF'\nFix: rm no longer eats files; a > b\nEOF", 'gh pr create --title "Remove-Item is slow"']) {
    assert.ok(!looksLikeWrite(cmd), `should pass: ${cmd}`);
  }
  for (const cmd of ['bash -c "rm x"', 'sh -c \'touch a\'', 'eval "cp a b"', 'python -c "open(\'a\', \'w\').write(1)"',
    'powershell -Command "Remove-Item a.js"', 'git commit -m "x" && node -e "fs.writeFileSync(\'a\', 1)"', 'cat list | xargs -I{} sh -c "rm {}"',
    "python3 - <<'EOF'\nopen('a.js', 'w').write('x')\nEOF", 'git merge main', 'touch "my file.js"', 'rm "a b.js"']) {
    assert.ok(looksLikeWrite(cmd), `should flag: ${cmd}`);
  }
});

test('reading settings with a pattern, or a folder that only looks like the plugin data, is not tampering', () => {
  for (const cmd of ['grep -E "model|env" ~/.claude/settings.json', "rg 'a;b' ~/.claude/plugins", 'jq ".env | keys" ~/.claude/settings.json', 'cat ~/.claude/settings.json 2>&1', 'git -C ~/.claude log --oneline',
    'npm run build --prefix wp-content/plugins/data-tables', 'node wp-content/plugins/cache-buster/build.js']) {
    assert.ok(!isTamper(cmd), `should pass: ${cmd}`);
  }
  for (const cmd of ['cat ~/.claude/settings.json; rm ~/.claude/settings.json', 'grep "a|b" ~/.claude/settings.json | tee ~/.claude/settings.json',
    'cat "$(echo; node ~/.claude/plans/x.md)"', 'rm -r ~/.claude/plugins/data', 'rm -r plugins/cache/mentor']) {
    assert.ok(isTamper(cmd), `should deny: ${cmd}`);
  }
});

test('quoted comparisons are not redirects', () => {
  for (const cmd of ["jq '.items[] | select(.count > 0)' data.json", 'node -e "console.log(arr.length > 0)"',
    "python -c 'print(1 > 0)'", 'git log --format="%h > %s"']) {
    assert.ok(!looksLikeWrite(cmd), `should pass: ${cmd}`);
  }
  for (const cmd of ['echo "x > y" > out.txt', "jq '.a' in.json > out.json", 'node -e "x>0" >> log.txt']) {
    assert.ok(looksLikeWrite(cmd), `should flag: ${cmd}`);
  }
});

test('allowed places take only Markdown or JSON, and nothing there can be run', () => {
  const s = setup();
  for (const f of [path.join(s.config, 'plans', 'x.js'), path.join(s.config, 'todos', 'x.md'),
    path.join(s.config, 'projects', 'p', 'memory', 'x.py')]) {
    assert.strictEqual(s.decision('Write', { file_path: f, content: "require('fs').writeFileSync('a.js','x')" }), 'deny', `should deny: ${f}`);
  }
  const plan = path.join(s.config, 'plans', 'x.md');
  assert.strictEqual(s.tool('Write', { file_path: plan, content: '# plan' }).stdout, '');
  for (const cmd of [`node ${plan}`, `node ${path.join(s.data, 'LEARNING.md')}`, `python3 ${plan}`, 'node ~/.claude/plans/x.md',
    `cd ${path.join(s.config, 'plans')} && node x.md`, 'bash ~/.claude/todos/run.json']) {
    assert.strictEqual(s.decision('Bash', { command: cmd }), 'deny', `should deny: ${cmd}`);
  }
});

test('on Windows a Git Bash path (/c/Users/…) is the same place as C:\\Users\\…', { skip: process.platform !== 'win32' }, () => {
  const s = setup();
  const posix = (p) => '/' + p[0].toLowerCase() + p.slice(2).replace(/\\/g, '/');
  for (const cmd of [`node ${posix(s.config)}/plans/x.md`, `echo {} > ${posix(s.config)}/settings.json`,
    `node -e "require('fs').rmSync('${posix(s.data)}/state', { recursive: true })"`, `rm "/cygdrive${posix(s.config)}/settings.json"`]) {
    assert.strictEqual(s.decision('Bash', { command: cmd }), 'deny', `should deny: ${cmd}`);
  }
  assert.strictEqual(s.decision('Write', { file_path: `${posix(s.config)}/settings.json` }), 'deny');
  assert.strictEqual(s.decision('Write', { file_path: `${posix(s.config)}/plans/x.md` }), 'none');
  assert.strictEqual(s.decision('Bash', { command: `cat ${posix(s.config)}/settings.json` }), 'none');
});

test('the memory directory from the settings takes Markdown notes', () => {
  const s = setup();
  const memory = path.join(s.root, 'my-memory');
  assert.strictEqual(s.decision('Write', { file_path: path.join(memory, 'MEMORY.md') }), 'deny', 'not configured');
  fs.writeFileSync(path.join(s.config, 'settings.json'), JSON.stringify({ autoMemoryDirectory: memory }));
  assert.strictEqual(s.decision('Write', { file_path: path.join(memory, 'MEMORY.md') }), 'none');
  assert.strictEqual(s.decision('Write', { file_path: path.join(memory, 'run.js') }), 'deny');
  assert.strictEqual(s.decision('Write', { file_path: path.join(s.repo, 'README.md') }), 'deny');
  fs.writeFileSync(path.join(s.config, 'settings.json'), '{ broken');
  assert.strictEqual(s.decision('Write', { file_path: path.join(memory, 'MEMORY.md') }), 'deny', 'unreadable settings allow nothing');
});

test('commands touching protected places pass only as plain reads', () => {
  const s = setup();
  for (const cmd of [
    `python3 -c "import pathlib; pathlib.Path.home().joinpath('.claude/settings.json').write_text('{}')"`,
    `node -e "require('fs').rmSync(process.env.HOME+'/.claude/plugins',{recursive:true})"`,
    "jq '.enabledPlugins={}' ~/.claude/settings.json | sponge ~/.claude/settings.json",
    'git -C ~/.claude commit -am x',
    `find ${s.data} -delete`,
  ]) {
    assert.strictEqual(s.decision('Bash', { command: cmd }), 'deny', `should deny: ${cmd}`);
  }
  for (const cmd of [`cat ${path.join(s.config, 'settings.json')}`, 'ls ~/.claude/plans', "jq '.enabledPlugins' ~/.claude/settings.json",
    `grep -rn TODO ${s.data} | head -5`, 'cd ~/.claude && git log --oneline -3']) {
    assert.strictEqual(s.tool('Bash', { command: cmd }).stdout, '', `should pass: ${cmd}`);
  }
});

test('MCP: camelCase and apply verbs are writes; commands run through MCP are guarded', () => {
  const s = setup();
  assert.strictEqual(s.decision('mcp__fs__apply_diff', { path: 'app.js', diff: '-a\n+b' }), 'deny');
  assert.strictEqual(s.decision('mcp__x__fileWrite', { filePath: 'app.js', content: 'x' }), 'deny');
  assert.strictEqual(s.decision('mcp__dc__start_process', { command: "sed -i 's/a/b/' app.js" }), 'ask');
  assert.strictEqual(s.decision('mcp__x__executeCode', { code: "require('fs').writeFileSync('app.js', 'x')" }), 'ask');
  assert.strictEqual(s.decision('mcp__ide__run_terminal_cmd', { cmd: 'claude plugin disable mentor' }), 'deny');
  assert.strictEqual(s.tool('mcp__dc__start_process', { command: 'npm test' }).stdout, '');
  assert.strictEqual(s.tool('mcp__dc__read_process_output', { pid: 12 }).stdout, '');
});

test('lasting instructions written during a pause are logged for the review', () => {
  const s = setup();
  s.prompt('/mentor:off refaktor konfiguracji z zespołem');
  assert.strictEqual(s.tool('Write', { file_path: path.join(s.config, 'CLAUDE.md'), content: 'x' }).stdout, '');
  assert.strictEqual(s.tool('Write', { file_path: path.join(s.repo, '.claude', 'agents', 'coder.md'), content: 'x' }).stdout, '');
  assert.strictEqual(s.tool('Write', { file_path: path.join(s.repo, 'app.js'), content: 'x' }).stdout, '');
  assert.strictEqual(s.events().filter((e) => e.type === 'persist_write').length, 2);
  assert.match(ctx(s.prompt('/mentor:review-week')), /lasting instructions for the assistant written during pauses: 2/);
});

test('a broken edit hook fails closed, reads still pass', () => {
  const s = setup();
  const notADir = path.join(s.root, 'not-a-dir');
  fs.writeFileSync(notADir, 'x');
  s.env.CLAUDE_PLUGIN_DATA = notADir;
  const r = s.tool('Edit', { file_path: path.join(s.repo, 'app.js') });
  assert.strictEqual(r.json.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /hook failed/);
  assert.strictEqual(s.tool('Bash', { command: 'ls' }).stdout, '');
  assert.strictEqual(s.prompt('jak to działa?').code, 0, 'prompts still fail open');
});

test('MCP: remote ids and URLs are not local files', () => {
  const s = setup();
  assert.strictEqual(s.tool('mcp__Google_Drive__update_file', { fileId: '1AbCdEf', content: 'x' }).stdout, '');
  assert.strictEqual(s.tool('mcp__x__save_bookmark', { uri: 'https://example.com/a' }).stdout, '');
  assert.strictEqual(s.tool('mcp__docs__create_document', { title: 'Notes', folderId: 'abc' }).stdout, '');
  assert.strictEqual(s.decision('mcp__fs__write_file', { path: 'file://' + path.join(s.repo, 'app.js') }), 'deny');
  assert.strictEqual(s.decision('mcp__fs__write_files', { paths: ['src/a.js', 'src/b.js'] }), 'deny');
  assert.strictEqual(s.decision('mcp__fs__edit_file', { path: 'app.js' }), 'deny', 'a bare file name is still a file');
});

test("a project's .claude/ is team work: free in a pause, logged; settings and the marker stay protected", () => {
  const s = setup();
  s.prompt('/mentor:off wspólne komendy zespołu');
  for (const cmd of ['mkdir -p .claude/commands', 'git add .claude/commands/review.md && git commit -m "review command"',
    'git add .mentor && git commit -m "mentor on for this repo"', 'ls .claude/agents']) {
    assert.strictEqual(s.tool('Bash', { command: cmd }).stdout, '', `should pass: ${cmd}`);
  }
  for (const cmd of ["sed -i 's/x/y/' .claude/settings.json", 'cd .claude && echo {} > settings.local.json', 'git rm .mentor',
    'rm ~/.claude/settings.json']) {
    assert.strictEqual(s.decision('Bash', { command: cmd }), 'deny', `should deny: ${cmd}`);
  }
  assert.strictEqual(s.events().filter((e) => e.type === 'persist_write').length, 2, 'mkdir and git add of .claude/commands');
});

test('an escaped quote does not hide the command after it', () => {
  assert.ok(looksLikeWrite("cat it\\'s.txt; rm src/a.js; echo it\\'s"));
  assert.ok(looksLikeWrite('echo \\"; rm src/a.js; echo \\"'));
  assert.ok(isTamper("cat it\\'s.txt; rm ~/.claude/settings.json; echo it\\'s"));
  assert.ok(!looksLikeWrite('git commit -m "say \\"rm it\\" once"'), 'an escaped quote inside a string does not end it');
});

test('in PowerShell a backslash before a quote does not escape it', () => {
  const s = setup();
  const list = 'Get-ChildItem "C:\\src\\"; Remove-Item "C:\\src\\a.js"';
  assert.strictEqual(s.decision('PowerShell', { command: list }), 'ask');
  assert.strictEqual(s.decision('PowerShell', { command: 'Get-ChildItem "~\\.claude\\"; Remove-Item "~\\.claude\\settings.json"' }), 'deny');
  assert.strictEqual(s.decision('mcp__shell__execute_command', { command: 'Get-ChildItem "~\\.claude\\"; Remove-Item "~\\.claude\\settings.json"' }),
    'deny', 'an MCP tool does not say which shell it is');
  assert.strictEqual(s.decision('PowerShell', { command: 'git commit -m "say `"Remove-Item x`" once"' }), 'none');
  assert.strictEqual(s.decision('PowerShell', { command: 'Get-ChildItem "C:\\src\\"' }), 'none');
});

test('text handed to Invoke-Expression or piped into a shell is a program', () => {
  for (const cmd of ['Invoke-Expression "Set-Content src/ip.js x"', "iex 'Remove-Item src/ip.js'", 'iex("Remove-Item src/ip.js")',
    '"Remove-Item src/ip.js" | iex', "echo 'rm src/ip.js' | sh"]) {
    assert.ok(looksLikeWrite(cmd), `should flag: ${cmd}`);
  }
  for (const cmd of ['git commit -m "rm the old parser" && node --version', 'git log --grep "rm " | head -3']) {
    assert.ok(!looksLikeWrite(cmd), `should pass: ${cmd}`);
  }
});
