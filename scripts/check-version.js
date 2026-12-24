'use strict';
// Fails when the plugin changed since a commit but its version did not: installed copies would
// never get the change. Run: node scripts/check-version.js <base commit>

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const MANIFEST = 'plugins/mentor/.claude-plugin/plugin.json';
const SHIPPED = /^plugins\/(?!mentor\/evals\/)/;

function problems({ changed, before, after, changelog }) {
  if (!changed.some((f) => SHIPPED.test(f))) return [];
  if (before === after) return [`plugins/ changed but the version is still ${after}: raise it in ${MANIFEST}`];
  return changelog.split('\n').some((l) => l.split(/\s+/).slice(0, 2).join(' ') === `## ${after}`)
    ? [] : [`CHANGELOG.md has no "## ${after}" entry`];
}

function main(base) {
  const root = path.join(__dirname, '..');
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    git('cat-file', '-e', `${base}^{commit}`);
  } catch {
    console.log('No base commit to compare with: nothing checked.'); // a new branch or a rewritten history
    return 0;
  }
  const found = problems({
    changed: git('diff', '--name-only', base, 'HEAD').split('\n').filter(Boolean),
    before: JSON.parse(git('show', `${base}:${MANIFEST}`)).version,
    after: JSON.parse(git('show', `HEAD:${MANIFEST}`)).version,
    changelog: fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'),
  });
  for (const p of found) console.error(p);
  return found.length ? 1 : 0;
}

module.exports = { problems };
if (require.main === module) process.exit(main(process.argv[2]));
