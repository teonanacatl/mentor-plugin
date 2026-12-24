'use strict';
// What the user types after a task title: scope, topics, mode.

const { MODES } = require('./config');
const { gitTry } = require('./repo');

// A task title that says what kind of work it is, from strong signals only: "Add error handling"
// or "Exception middleware" is feature work, not debugging.
function inferMode(title) {
  const t = String(title || '').trim();
  const W = '(?![\\p{L}])';
  // "Regression tests for the parser" is writing tests, not chasing a regression.
  if (/^(regression\s+tests?|testy?\s+regresj\p{L}*)(?![\p{L}])/iu.test(t)) return null;
  if (new RegExp(`^(bug|bugfix|b[lł][aą]d|fix)${W}\\s*[:#-]|(^|[^\\p{L}])(bug|bugfix|nie dzia[lł]a|regresj\\p{L}*|regression|` +
    `(zawiesza|wysypuje|sypie|crashuje) si[eę]|si[eę] (zawiesza|wysypuje|sypie|crashuje)|` +
    `b[lł][aą]d (przy|w|podczas|po)|fix the crash|crash(es|ing)? (on|when|after|in))${W}`, 'iu').test(t)) return 'debug';
  if (/(^|[^\p{L}])(zrozumie[cć]|zrozum|understand|jak dzia[lł]a|how does|przeczytaj|poznaj|explore|onboarding)(?![\p{L}])/iu.test(t)) return 'read';
  return null;
}

// Globs typed as one word: commas separate them, `{a,b}` stands for one glob per alternative, and
// the root of the repo (`.`, `./`, `/`) is everything in it.
function splitGlobs(word) {
  const expand = (g) => {
    const m = g.match(/^(.*?)\{([^{}]*)\}(.*)$/);
    return m ? m[2].split(',').flatMap((alt) => expand(m[1] + alt + m[3])) : [g];
  };
  return word.split(/,(?![^{]*\})/).filter(Boolean).flatMap(expand)
    .map((g) => g.replace(/\\/g, '/').replace(/^(\.\/+)+/, ''))
    .map((g) => (/^[./]?$/.test(g) ? '**' : g));
}

// Task options typed after the title: `--mine <glob…>` (the part the user writes; the assistant may write
// the rest), `--mode <kind>`, and #tags as topics (`#transfer` marks a transfer exercise).
function parseTaskArgs(cfg, args) {
  const out = { title: [], scope: [], topics: [], mode: null, transfer: false };
  let into = 'title';
  for (const tok of String(args).split(/\s+/).filter(Boolean)) {
    if (tok === '--mine') { into = 'mine'; continue; }
    if (tok.startsWith('--mine=')) { out.scope.push(...splitGlobs(tok.slice(7))); continue; }
    if (tok === '--mode') { into = 'mode'; continue; }
    // #123 is an issue number, not a topic: it stays in the title.
    const tag = tok.match(/^#([\p{L}\p{N}_.+-]+)$/u);
    if (tag && !/^\d+$/.test(tag[1])) {
      const t = tag[1].toLowerCase();
      if (t === 'transfer') out.transfer = true;
      else out.topics.push(t);
      continue;
    }
    if (into === 'mine') { out.scope.push(...splitGlobs(tok)); continue; }
    if (into === 'mode') {
      if (MODES.includes(tok.toLowerCase())) out.mode = tok.toLowerCase();
      else out.badMode = tok;
      into = 'title';
      continue;
    }
    out.title.push(tok);
  }
  const title = out.title.join(' ');
  // A focus topic named in the title as a whole word counts as the task's topic too ("Go" is not in "Algorithm").
  for (const f of String(cfg.focusTopics || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
    const word = new RegExp(`(^|[^\\p{L}\\p{N}])${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu');
    if (word.test(title) && !out.topics.includes(f)) out.topics.push(f);
  }
  return { ...out, title };
}

function globToRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*';
      i += glob[i + 2] === '/' ? 2 : 1;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  // A directory name alone covers everything below it.
  return new RegExp(`^${re}(/.*)?$`, process.platform === 'win32' ? 'i' : '');
}

// Whether a repo-relative path is inside the task's scope (the part the user writes). The same
// rules as .gitignore and attempt_ignore: a pattern without a slash (`*.ts`, `parser`) matches at
// any depth, one with a slash (`src/parser/**`, `/build`) is anchored at the repo root.
function inScope(scope, rel) {
  const p = String(rel).replace(/\\/g, '/').replace(/^\.\//, '');
  return (scope || []).some((g) => {
    const pat = g.replace(/\/$/, '');
    const anchored = pat.startsWith('/') || pat.includes('/');
    return globToRegex(anchored ? pat.replace(/^\//, '') : `**/${pat}`).test(p);
  });
}

const repoFiles = (proj) => gitTry(proj.dir, ['ls-files', '-co', '--exclude-standard', '-z']).split('\0').filter(Boolean);

// How many files of the repo the scope covers, so a pattern too wide or too narrow is seen at once.
function scopeSize(proj, scope) {
  if (!proj.git || !scope || !scope.length) return null;
  const files = repoFiles(proj);
  return { mine: files.filter((f) => inScope(scope, f)).length, all: files.length };
}

// Scope patterns that match no file in the repo: most likely a typo, which would silently hand
// the real code to the assistant.
function unmatchedScope(proj, scope) {
  if (!proj.git || !scope || !scope.length) return [];
  const files = repoFiles(proj);
  return scope.filter((g) => !files.some((f) => inScope([g], f)));
}

// The fixed beginning of each glob (`src/parser/**` → `src/parser`), for spotting it in a command.
const scopePrefixes = (scope) => (scope || []).map((g) => g.split(/[*?[]/)[0].replace(/\/$/, '')).filter(Boolean);

module.exports = { inferMode, parseTaskArgs, inScope, unmatchedScope, scopeSize, scopePrefixes };
