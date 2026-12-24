'use strict';
// Git and the project a hook runs in.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { sha1 } = require('./io');

// git's well-known empty tree, the diff base for a repository without commits.
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

// quotePath=false keeps non-ASCII file names readable instead of octal escapes.
function git(dir, args, input) {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'],
  });
}

const pathKey = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

// The working tree a directory is in and the git dir its worktrees share; null outside git.
function repoOf(dir) {
  try {
    const [top, common] = git(dir, ['rev-parse', '--show-toplevel', '--git-common-dir']).split('\n');
    return top ? { top: path.resolve(top), common: pathKey(fs.realpathSync.native(path.resolve(dir, common))) } : null;
  } catch {
    return null;
  }
}

// Whether `dir` is still the root of a working tree. A folder can outlive its worktree.
function isWorkingTree(dir) {
  const repo = repoOf(dir);
  return Boolean(repo && pathKey(repo.top) === pathKey(path.resolve(dir)));
}

// Whether `dir` is in the working tree `top`. Runs before every tool call, so no git process.
function isInTree(dir, top) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (pathKey(d) === pathKey(top)) return true;
    if (path.dirname(d) === d || fs.existsSync(path.join(d, '.git'))) return false;
  }
}

// The project is the repository root, so a session opened in repo/src shares the task and the
// pause with one opened in repo/. Outside git it is the project directory itself.
// `home` is where the session started and names the project; `dir` is the working tree the
// session is in now, another one after it has moved to a worktree of the same repository.
function project(input) {
  const start = path.resolve(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
  const repo = repoOf(start);
  const home = repo ? repo.top : start;
  let dir = home;
  if (repo && input.cwd && !isInTree(input.cwd, home)) {
    const here = repoOf(input.cwd);
    if (here && here.common === repo.common && pathKey(here.top) !== pathKey(home)) dir = here.top;
  }
  const key = pathKey(home);
  return { home, dir, key, id: sha1(key).slice(0, 10), name: path.basename(home), git: Boolean(repo) };
}

// The points the user's work is measured from belong to one working tree. When the session moves
// to another worktree the task, the hints and the pause go along; the points are put away with
// the tree and taken out again when the session comes back.
const treeName = (proj) => (proj.dir === proj.home ? '' : proj.dir);

function headCommit(dir) {
  try {
    return git(dir, ['rev-parse', '--verify', '-q', 'HEAD']).trim() || null;
  } catch {
    return null; // no commits yet
  }
}

function gitTry(dir, args, input) {
  try {
    return git(dir, args, input);
  } catch {
    return '';
  }
}

function isAncestor(dir, a, b) {
  try {
    git(dir, ['merge-base', '--is-ancestor', a, b]);
    return true;
  } catch {
    return false;
  }
}

// The commit to compare against. Starts as the task's (or session's) starting commit, but work
// that came from elsewhere is not the user's attempt: after a branch switch or rebase it moves to
// the merge base, and past the newest merge, commit by another author or commit made before the
// task started (`since`, ms) it moves to that commit.
function effectiveBase(proj, base, since = 0) {
  const dir = proj.dir;
  const head = headCommit(dir);
  if (!base || base === EMPTY_TREE || !head || head === base) return { base, note: null };
  let start = base;
  let note = null;
  if (!isAncestor(dir, base, head)) {
    start = gitTry(dir, ['merge-base', base, head]).trim() || head;
    note = 'HEAD no longer descends from the starting commit (branch switch or rebase)';
  }
  if (start === head) return { base: head, note };
  const email = gitTry(dir, ['config', 'user.email']).trim().toLowerCase();
  for (const line of gitTry(dir, ['log', '--format=%H%x09%ae%x09%ct%x09%P', `${start}..${head}`]).split('\n')) {
    if (!line.trim()) continue; // newest first
    const [sha, author, time, parents] = line.split('\t');
    const merge = (parents || '').trim().split(/\s+/).length > 1;
    const foreign = email && author.toLowerCase() !== email;
    const older = since && Number(time) * 1000 < since - 1000;
    if (merge || foreign || older) {
      const why = merge ? 'a merge' : foreign ? `a commit by ${author}` : 'a commit from before the task';
      return { base: sha, note: (note ? note + '; ' : '') + `${why} came in, so only changes after ${sha.slice(0, 7)} count` };
    }
  }
  return { base: start, note };
}

module.exports = { EMPTY_TREE, git, project, treeName, isWorkingTree, headCommit, gitTry, effectiveBase };
