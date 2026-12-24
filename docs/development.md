# Development

```
npm ci             # ESLint, for development only; the plugin has no dependencies
npm test           # the hooks end to end: each runs as a process, against a throwaway repo
npm run lint
npm run validate   # needs the CLI
npm run eval:free  # the eval case that calls no model
npm run eval       # all cases, about $8; see evals.md
```

## Structure

| Path in `plugins/mentor/` | |
| --- | --- |
| `scripts/session-start.js`, `prompt.js`, `pre-tool.js`, `chat-check.js` | one entry point per hook |
| `scripts/commands/` | the `/mentor:*` commands, called by `prompt.js` |
| `scripts/lib.js` | the messages in both languages, and one import point for everything in `lib/` |
| `scripts/lib/` | one job per file; `gate`, `scope`, `skill` and the counting in `changes` are plain functions on text and numbers |
| `skills/`, `output-styles/` | what the model is told |
| `evals/` | the eval cases |

Tests are split by area, because `node --test` runs files in parallel. A fix starts with a test
that fails.

## Releases

Installed copies update only when `version` in `.claude-plugin/plugin.json` changes. CI fails when
something in `plugins/` changed (evals aside) and the version did not, or when `CHANGELOG.md` has no
entry for it. CI runs the tests on Linux, macOS and Windows with Node 22, 24 and 26, then ESLint,
`validate` on both manifests with a pinned CLI version, and the free eval case. The model cases need
credentials and run locally.
