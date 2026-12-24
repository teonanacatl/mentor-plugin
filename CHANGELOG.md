# Changelog

Versions follow the `version` field of `plugins/mentor/.claude-plugin/plugin.json`. Earlier
versions are described in the git history.

## 0.8.2 (2026-12-24)

Fixes only, before the pilot starts.

### Fixed

- The try-first gate missed English orders without an article: "Write splitLine for me", "Add
  validation to the form", "Fix parseLine". They stop now, also with the name in backticks. "Fix",
  "refactor", "update" and "complete" stop only before a name from the code, because they are nouns
  as often ("fix works").
- `/mentor:checkpoint #rxjs` recorded the topic with the `#`, apart from tasks tagged `#rxjs`, so
  `/mentor:progress` showed two topics. Checkpoints already recorded that way keep their name.

## 0.8.1 (2026-12-24)

Documentation only. No change in behaviour.

### Added

- A README in the plugin folder: three examples, what each hook runs, what stays on your disk and
  where to report problems.

### Changed

- The main README starts with what the plugin does and how to install it, and compares it with the
  built-in Learning output style.

## 0.8.0 (2026-12-24)

What the four-week pilot needs to be judged. Features are frozen from here until it ends.

### Added

- `/mentor:progress [topic]`: checkpoints, hint levels and check questions per topic over the whole
  history, a summary on the screen and full tables in `progress.md`.
- The events log keeps the name of the gate rule behind each stop and the names of the commands
  used, without any of your text. `/mentor:review-week` shows which rules stop you wrongly and
  which commands you never used.
- `/mentor:status` shows versions, options that are not used as typed and the last errors of the
  hooks.
- `/mentor:task … --mine` says how many files the scope covers.
- Eval cases for the learning scope, explain mode and a wrong claim.

### Changed

- The README keeps the start, the commands and the limits; the reference moved to `docs/`. It now
  says that the output style of the plugin replaces your own in every repository.
- `scripts/lib.js` and `scripts/prompt.js` are split into modules, with ESLint in CI. No change in
  behaviour.

## 0.7.4 (2026-12-24)

Fixes only. The measures of 0.7.3 were wrong in several paths, so data collected with it should
not be compared with later data.

### Measures

- `/mentor:done` and `/mentor:task` during a pause no longer count the work of that pause as
  yours, and a task opened in a pause does not inherit what was written before it.
- `/mentor:done` records the highest hint level of the task, not the one after `/mentor:hint reset`.
- A task that is open while the plugin updates is measured from the update on: lines counted by an
  older version cannot be compared.
- Rewritten lines count as changed lines; before, 30 rewritten lines counted as one or none.
- One false block per stop: `/mentor:wrong` cannot be repeated for free passes.
- `/mentor:task` with the title of the open task updates it. With another title, the open task is
  recorded as abandoned instead of vanishing.
- Code written in explain mode is no longer logged as code in chat, and a pause during explain
  mode does not count the same lines twice.
- Results of tasks and checkpoints outlive `keep_days`, without titles and notes.
- The topic profile keeps names with parentheses and follows the newest entry of a topic.

### Compatibility

- Context added by the hooks stays under the 10,000 character limit, so the review of a large
  change is no longer cut to a preview: instructions first, then your scope, then the rest by name.
- Subagent reports, messages from other sessions and app events are not gated and add no work time.
- Pasted blocks do not trigger the gate, and commands are recognised behind editor context.
- The state follows a session into a git worktree of the same repository.
- The output style takes the path of the journal from the `[mentor]` line, so check questions are
  recorded, and says when the hooks are not running.

### Privacy and guards

- `/mentor:forget text` also removes titles, reasons, notes, file names and scopes.
- `errors.log` has a size limit and is covered by `/mentor:forget`.
- Paths such as `/c/Users/...` in Git Bash are recognised, `.md` files in a memory folder set with
  `autoMemoryDirectory` can be written, `--mine .` means the whole repository and `{a,b}` works.
- The gate lets through requests for something that is not code: an explanation, a commit, a
  branch, a summary, a quiz, a study plan. It is off while a checkpoint runs.
- The shell guard no longer asks about `git merge-base`, commit messages or search patterns.

### Robustness

- A state file held open by another program on Windows no longer loses the new state.
- A lock that cannot be removed and very long prompts no longer hold up a prompt.
- `diff.mnemonicPrefix` and `diff.noprefix` in the git configuration do not break the scope.
- An unknown `--mode` is reported.
