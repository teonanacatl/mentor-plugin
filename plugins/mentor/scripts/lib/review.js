'use strict';
// The diff handed over for a review.

const { EMPTY_TREE, git, effectiveBase } = require('./repo');
const { inScope } = require('./scope');
const { lineChanges, snapshot } = require('./changes');
const { fitList } = require('./text');

// The review material for /mentor:done: files changed since the task started, a stat first,
// then whole files' diffs (new files included) until the budget runs out. null outside git.
function reviewDiff(proj, cfg, baseline, pausedFiles = [], scope = null, explainFiles = []) {
  if (!proj.git) return null;
  const status = git(proj.dir, ['status', '--short', '-uall']).trim();
  const eb = effectiveBase(proj, baseline && baseline.base, baseline && baseline.at);
  const count = snapshot(proj, cfg, eb.base);
  const now = snapshot(proj, cfg, eb.base, true);
  const before = baseline ? baseline.files : {};
  const changed = Object.keys(count.files)
    .filter((f) => (before[f] ? before[f].h !== count.files[f].h : count.files[f].n > 0) && now.files[f])
    .sort();
  const reverted = Object.keys(before).filter((f) => !count.files[f] && before[f].n > 0);
  // What to review first: the user's scope, then the rest, then what may not be theirs at all.
  const rank = (f) => (pausedFiles.includes(f) || explainFiles.includes(f) ? 2 : scope && scope.length && !inScope(scope, f) ? 1 : 0);
  changed.sort((a, b) => rank(a) - rank(b));
  const stat = changed.map((f) => {
    const v = now.files[f];
    return `  ${f} | +${v.added} -${v.deleted}${v.untracked ? ' (new, untracked)' : ''}${v.note ? ` (${v.note})` : ''}` +
      (pausedFiles.includes(f) ? ' (changed during a pause: may be the assistant\'s work, not the user\'s)' : '') +
      (explainFiles.includes(f) ? ' (written in explain mode: the assistant\'s code)' : '') +
      (scope && scope.length ? (inScope(scope, f) ? ' (the user\'s scope)' : ' (outside the user\'s scope: may be the assistant\'s)') : '');
  });
  // Lines of code changed (whitespace aside), split by the scope.
  const scopeSplit = { mine: 0, other: 0 };
  for (const f of changed) {
    const d = lineChanges(before[f], count.files[f]);
    if (scope && scope.length && inScope(scope, f)) scopeSplit.mine += d;
    else scopeSplit.other += d;
  }
  for (const f of reverted) stat.push(`  ${f} | changes from before the task were reverted`);

  const diffs = changed.map((f) => {
    const v = now.files[f];
    if (!v.untracked) return { file: f, text: v.text.trimEnd() };
    return {
      file: f,
      text: `diff --git a/${f} b/${f}\nnew file (untracked)\n--- /dev/null\n+++ b/${f}\n` +
        (v.text === null ? `[${v.note}]` : v.text.split('\n').map((l) => '+' + l).join('\n').replace(/\n\+$/, '')),
    };
  });
  return { base: now.base, note: eb.note, status: status ? status.split('\n') : [], stat, diffs, scopeSplit };
}

// The review material as text that fits in `room` characters: the list of files, git status, then
// the diffs of whole files while they fit. The rest is named, so it can be read with git diff.
function renderReview(review, room) {
  const base = review.base.slice(0, 7);
  const from = review.base === EMPTY_TREE
    ? 'the empty tree (no commits yet)'
    : `commit ${base} (${review.note ? 'moved: ' + review.note : 'where the task started'})`;
  const head = `\n[mentor] Files changed during the task (against ${from}, the user's own commits during the task included, ` +
    `new untracked files with their content; lock files and build output left out):\n${fitList(review.stat, room * 0.3, 'more files') || '(none)'}\n` +
    `[mentor] git status --short:\n${fitList(review.status, room * 0.1, 'more') || '(clean)'}\n` +
    '[mentor] Diff of the files changed during the task:\n';
  const names = (list) => `\n[mentor] Not included, no room left: ${fitList(list, room * 0.1, 'more', ', ')}. ` +
    `Run git diff ${base} -- <file> (or read the file, if untracked) for these.`;
  let left = room - head.length - (review.diffs.length > 1 ? names(review.diffs.map((d) => d.file)).length : 0);
  const parts = [];
  const omitted = [];
  for (const { file, text } of review.diffs) {
    if (text.length + 1 <= left) {
      parts.push(text);
      left -= text.length + 1;
    } else if (parts.length) omitted.push(file);
    else {
      const shown = Math.max(0, Math.floor(left - file.length - 80));
      parts.push(text.slice(0, shown) + `\n[… ${file} cut here, ${shown} of ${text.length} characters shown]`);
      left = 0;
    }
  }
  return head + (parts.join('\n') || '(no diff)') + (omitted.length ? names(omitted) : '');
}

module.exports = { reviewDiff, renderReview };
