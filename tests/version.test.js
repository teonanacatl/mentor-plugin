'use strict';
// Installed copies update only when the version changes, so a change in plugins/ needs a new one.

const test = require('node:test');
const assert = require('node:assert');
const { problems } = require('../scripts/check-version.js');

const release = { changed: ['plugins/mentor/scripts/lib.js'], before: '0.7.3', after: '0.7.4', changelog: '# Changelog\n\n## 0.7.4 (2026-12-24)\n' };

test('a changed plugin needs a new version with a changelog entry', () => {
  assert.deepStrictEqual(problems(release), []);
  assert.match(problems({ ...release, after: '0.7.3' })[0], /still 0\.7\.3/);
  assert.match(problems({ ...release, after: '0.8.0' })[0], /CHANGELOG\.md has no "## 0\.8\.0"/);
});

test('tests, docs and evals need no new version', () => {
  assert.deepStrictEqual(problems({ ...release, changed: ['README.md', 'tests/gate.test.js', 'plugins/mentor/evals/x/case.yaml'], after: '0.7.3' }), []);
});
