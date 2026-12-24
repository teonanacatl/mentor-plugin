'use strict';
// Shared helpers of the end-to-end tests: each hook script runs as Claude Code would run it,
// with JSON on stdin, against a throwaway git repo and data directory.
// The tests are split by area, because node --test runs files in parallel but the tests of one
// file one after another. Run: npm test

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..', 'plugins', 'mentor', 'scripts');
const { looksLikeWrite, isTamper } = require(path.join(SCRIPTS, 'pre-tool.js'));
const { codeLines } = require(path.join(SCRIPTS, 'chat-check.js'));

const commit = (repo, msg) => {
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', msg], { cwd: repo });
};
const lines = (n, tag = 'line') => Array.from({ length: n }, (_, i) => `// ${tag} ${i}`).join('\n') + '\n';

// A throwaway directory, removed when the test file ends.
const roots = [];
function tempRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mentor-test-'));
  roots.push(root);
  return root;
}
process.on('exit', () => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

// A repo with one commit. Made once per test file and copied: six git processes less per test.
let template = null;
function templateRepo() {
  if (template) return template;
  template = tempRoot();
  execFileSync('git', ['init', '-q'], { cwd: template });
  execFileSync('git', ['config', 'user.email', 't@t'], { cwd: template }); // the user, for the own-commit filter
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: template });
  // A commit starts maintenance in the background; its lock file would vanish while the repo is copied.
  execFileSync('git', ['config', 'maintenance.auto', 'false'], { cwd: template });
  fs.writeFileSync(path.join(template, 'app.js'), 'console.log(1);\n');
  commit(template, 'init');
  return template;
}

function setup({ git = true, root: shared } = {}) {
  const root = shared || tempRoot();
  const repo = fs.mkdtempSync(path.join(root, 'repo-'));
  const data = path.join(root, 'data');
  const config = path.join(root, 'claude-config');
  fs.mkdirSync(config, { recursive: true });
  if (git) fs.cpSync(templateRepo(), repo, { recursive: true });
  const env = {
    ...process.env,
    CLAUDE_PLUGIN_DATA: data,
    CLAUDE_PROJECT_DIR: repo,
    CLAUDE_CONFIG_DIR: config,
    CLAUDE_PLUGIN_OPTION_LANGUAGE: 'pl',
    CLAUDE_PLUGIN_OPTION_OFF_MINUTES: '30',
    LC_ALL: '',
    LC_MESSAGES: '',
  };
  const s = { root, repo, data, config, env, session: 'sess-1', cwd: repo }; // cwd moves, the project dir does not
  s.run = (script, input) => {
    const r = spawnSync('node', [path.join(SCRIPTS, script)], {
      input: JSON.stringify({ cwd: s.cwd, session_id: s.session, ...input }), env, encoding: 'utf8',
    });
    let json = null;
    try { json = r.stdout ? JSON.parse(r.stdout) : null; } catch { /* plain output */ }
    return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
  };
  s.start = () => s.run('session-start.js', { hook_event_name: 'SessionStart', source: 'startup' });
  s.prompt = (text) => s.run('prompt.js', { hook_event_name: 'UserPromptSubmit', prompt: text });
  s.tool = (tool_name, tool_input) => s.run('pre-tool.js', { hook_event_name: 'PreToolUse', tool_name, tool_input });
  s.stop = (extra) => s.run('chat-check.js', { hook_event_name: 'Stop', ...extra });
  s.decision = (tool_name, tool_input) => {
    const r = s.tool(tool_name, tool_input);
    return r.json ? r.json.hookSpecificOutput.permissionDecision : 'none';
  };
  // The state file of this repo (one file per project, named by a hash of the repo root).
  s.stateFile = () => {
    const dir = path.join(data, 'state');
    const name = path.basename(repo).toLowerCase();
    for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      const st = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (st.key.toLowerCase().endsWith(name)) return path.join(dir, f);
    }
    return null;
  };
  s.state = () => JSON.parse(fs.readFileSync(s.stateFile(), 'utf8'));
  s.writeState = (st) => fs.writeFileSync(s.stateFile(), JSON.stringify(st));
  s.events = () => fs.readFileSync(path.join(data, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  s.append = (file, text) => fs.appendFileSync(path.join(repo, file), text);
  return s;
}

const ctx = (r) => r.json && r.json.hookSpecificOutput && r.json.hookSpecificOutput.additionalContext;

module.exports = { SCRIPTS, commit, lines, tempRoot, setup, ctx, looksLikeWrite, isTamper, codeLines };
