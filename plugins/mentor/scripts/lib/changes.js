'use strict';
// What changed in the repo since a point in time, in lines.

const fs = require('fs');
const path = require('path');
const { MARKER, sha1 } = require('./io');
const { EMPTY_TREE, git, headCommit, effectiveBase } = require('./repo');

const MAX_UNTRACKED_BYTES = 512 * 1024;
// Bumped when the way snapshots are hashed changes; older baselines are taken again.
const SNAPSHOT_V = 3;
// Beyond this many changed lines, in one file or in the whole tree, files are compared by the
// number of lines only: the state file is read on every tool call and has to stay small.
const MAX_LINE_HASHES = 2000;
const MAX_TREE_HASHES = 20000;
const LINE_HASH = 8; // characters

// Generated files, lock files and build output do not count as the user's attempt and stay out of
// the review diff. gitignore-like: a leading "/" (or a slash inside) anchors at the repo root, so
// /build/ skips the build output but not scripts/build/. Ignored files are left out by git anyway.
const DEFAULT_IGNORE = [
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'Cargo.lock',
  'poetry.lock', 'Pipfile.lock', 'composer.lock', 'Gemfile.lock', 'go.sum',
  '/dist/', '/build/', '/out/', '/coverage/', '/target/',
  'node_modules/', '.next/', '.nuxt/', '.angular/', '.cache/', '__pycache__/', '.nyc_output/', '.pytest_cache/', '.turbo/',
  '*.log', '*.map', '*.min.js', '*.pyc', '.DS_Store', MARKER,
];

// gitignore-like: a leading "/" or a slash inside anchors the pattern at the repo root.
function pathspecs(cfg) {
  const globs = [...DEFAULT_IGNORE, ...cfg.ignore].map((p) => {
    const anchored = p.startsWith('/') || p.replace(/\/$/, '').includes('/');
    const g = p.replace(/^\.?\//, '');
    return `:(exclude,glob)${anchored ? '' : '**/'}${g.endsWith('/') ? g + '**' : g}`;
  });
  return ['.', ...globs];
}

// The changed lines of one file, as the counting sees them: whitespace and blank lines aside.
// `h` tells whether they changed, `n` is their number and `l` a short hash of each, so two
// pictures of a file can be compared line by line without keeping its content.
function fileChange(signedLines) {
  const code = signedLines.map((l) => l[0] + l.slice(1).replace(/\s+/g, '')).filter((l) => l.length > 1);
  return {
    h: sha1(code.join('\n')), n: code.length,
    ...(code.length <= MAX_LINE_HASHES ? { l: code.map((l) => sha1(l).slice(0, LINE_HASH)).join('') } : {}),
  };
}

// Lines that differ between two pictures of a file, counted like git does: one removed and one
// added for a rewritten line.
function lineChanges(before, now) {
  if (before && now && before.h === now.h) return 0;
  const na = before ? before.n : 0;
  const nb = now ? now.n : 0;
  if (!na || !nb) return na + nb;
  if (before.l === undefined || now.l === undefined) return Math.abs(nb - na) || 1;
  const left = new Map();
  for (const h of before.l.match(/.{8}/g)) left.set(h, (left.get(h) || 0) + 1);
  let added = 0;
  for (const h of now.l.match(/.{8}/g)) {
    if (left.get(h)) left.set(h, left.get(h) - 1);
    else added++;
  }
  return added + (na - (nb - added)) || 1; // the same lines in another order: at least one moved
}

// Splits `git diff` output into one chunk per file with its added and deleted line counts.
function splitDiff(diff) {
  const files = [];
  for (const text of diff.split(/^(?=diff --git )/m)) {
    if (!text.startsWith('diff --git ')) continue;
    const body = text.search(/^@@ /m); // before it are headers, after it only content
    const head = body < 0 ? text : text.slice(0, body);
    const plus = head.match(/^\+\+\+ (?:b\/)?(.+)$/m);
    const minus = head.match(/^--- (?:a\/)?(.+)$/m);
    const header = head.match(/^diff --git a\/(.+?) b\/(.+)$/m);
    let file = plus && plus[1] !== '/dev/null' ? plus[1] : minus && minus[1] !== '/dev/null' ? minus[1] : header ? header[2] : null;
    if (!file) continue;
    file = file.replace(/\t$/, '');
    const changed = body < 0 ? [] : text.slice(body).split('\n').filter((l) => l[0] === '+' || l[0] === '-');
    const added = changed.filter((l) => l[0] === '+').length;
    files.push({ file, text, added, deleted: changed.length - added, ...fileChange(changed) });
  }
  return files;
}

function untrackedFiles(dir, specs) {
  const out = git(dir, ['status', '--porcelain=v1', '-z', '-uall', '--', ...specs]);
  const tokens = out.split('\0');
  const files = [];
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry) continue;
    const xy = entry.slice(0, 2);
    if (xy[0] === 'R' || xy[0] === 'C') i++; // the next token is the source path
    if (xy === '??') files.push(entry.slice(3));
  }
  return files;
}

function readUntracked(dir, rel) {
  try {
    const full = path.join(dir, rel);
    const st = fs.statSync(full);
    if (st.size > MAX_UNTRACKED_BYTES) return { h: `size:${st.size}:${st.mtimeMs}`, n: 1, added: 1, text: null, note: `${st.size} bytes, too large to show` };
    const buf = fs.readFileSync(full);
    if (buf.subarray(0, 8000).includes(0)) return { h: sha1(buf), n: 1, added: 1, text: null, note: `binary, ${st.size} bytes` };
    const text = buf.toString('utf8');
    const all = text.split('\n');
    const added = text === '' ? 0 : all.length - (text.endsWith('\n') ? 1 : 0);
    // The same picture as a diff of the file would give, so staging or committing it changes nothing.
    return { ...fileChange(all.map((l) => '+' + l)), added, text };
  } catch {
    return null; // vanished between status and read
  }
}

// Per-file picture of every change against `base` (a commit; the task's or session's start),
// tracked and untracked, without generated files. null outside git. For counting (the default)
// whitespace and blank lines are ignored, so reformatting or empty lines are not an attempt;
// `review` keeps the plain diff for the eyes of the reviewer.
function snapshot(proj, cfg, base, review = false) {
  if (!proj.git) return null;
  const from = base || headCommit(proj.dir) || EMPTY_TREE;
  const specs = pathspecs(cfg);
  // The prefixes are fixed: the user's git may use others (diff.mnemonicPrefix, diff.noprefix).
  const args = ['diff', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', ...(review ? [] : ['-w', '--ignore-blank-lines'])];
  let diff;
  try {
    diff = git(proj.dir, [...args, from, '--', ...specs]);
  } catch {
    diff = git(proj.dir, [...args, headCommit(proj.dir) || EMPTY_TREE, '--', ...specs]);
  }
  const files = {};
  for (const { file, ...change } of splitDiff(diff)) files[file] = change;
  for (const rel of untrackedFiles(proj.dir, specs)) {
    const u = readUntracked(proj.dir, rel);
    if (u) files[rel] = { ...u, deleted: 0, untracked: true };
  }
  return { base: from, files };
}

// What goes into the state file: hashes and counts, no file contents.
function compact(snap) {
  if (!snap) return null;
  const files = {};
  let room = MAX_TREE_HASHES;
  for (const [f, v] of Object.entries(snap.files)) {
    const kept = v.l !== undefined && v.n <= room;
    if (kept) room -= v.n;
    files[f] = { h: v.h, n: v.n, ...(kept ? { l: v.l } : {}) };
  }
  return { v: SNAPSHOT_V, base: snap.base, at: Date.now(), files };
}

const isCurrent = (baseline) => Boolean(baseline && baseline.v === SNAPSHOT_V);

// Lines of code changed between two snapshots, and the files they are in.
function diffSnapshots(before, now) {
  let n = 0;
  const files = [];
  for (const f of new Set([...Object.keys(before.files), ...Object.keys(now.files)])) {
    const d = lineChanges(before.files[f], now.files[f]);
    if (d) files.push(f);
    n += d;
  }
  return { n, files };
}

const changedLines = (before, now) => diffSnapshots(before, now).n;

function attemptLines(proj, cfg, baseline) {
  const now = snapshot(proj, cfg, effectiveBase(proj, baseline.base, baseline.at).base);
  return now ? changedLines(baseline, now) : Infinity;
}

module.exports = { lineChanges, snapshot, compact, isCurrent, diffSnapshots, changedLines, attemptLines };
