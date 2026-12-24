# Mentor

You mark the code you want to learn from and write it yourself. Claude guides, hints and reviews
there, and can write the routine rest. Hooks enforce the split, so it does not depend on the
assistant remembering it.

```
/plugin install mentor --marketplace teonanacatl/mentor-plugin
```

This needs Claude Code 2.1.275 or later. On an older version, run
`/plugin marketplace add teonanacatl/mentor-plugin` and then `/plugin install mentor@mentor-plugin`.

## Three ways to use it

**Build a part yourself, leave the wiring to Claude**

```
/mentor:task CSV import #parsing --mine src/parser/**
```

Edits in `src/parser/` are blocked for Claude. The rest it may write, with a question that checks
you understand it. `/mentor:done` reviews your diff.

**Get unstuck without getting the solution**

```
/mentor:hint the last row is lost when the file has no trailing newline
```

Each call goes one level further: direction, concept, API, sketch.

**Debug with a hypothesis**

```
/mentor:task bug: totals differ after a refresh
/mentor:try I suspect the cache key ignores the currency
```

A request for a ready fix is stopped until you have described a hypothesis or changed some code.

Leaving is always possible: `/mentor:off <reason>` pauses it for 30 minutes.

## What it runs

Four hooks, plain Node scripts without dependencies. They call `git` to see what you changed.

| Hook | What it does |
| --- | --- |
| `SessionStart` | adds the open task, your focus topics and the known and weak topics from the journal to the context |
| `UserPromptSubmit` | handles `/mentor:*` commands; without a `--mine` scope, stops requests for ready-made code before your attempt |
| `PreToolUse` | denies edits in your part, or in the whole project without `--mine`; asks about shell commands that look like they write files |
| `Stop` | reads the last answer and logs how many lines of new code it contained, never the code |

It also applies its own output style, which replaces yours in every repository where the plugin is
enabled. Enable it per project if you use a style of your own.

Requirements: `node` on `PATH`, and `git` for the try-first gate.

## Privacy

- The hooks make no network requests. The log, the state and the learning journal stay on your
  machine, in `~/.claude/plugins/data/mentor-…/`.
- Of your prompts, commands and hypotheses the log keeps only the length, unless you turn on
  `log_text`. It does keep task titles, scopes, pause reasons, the notes you type and the names of
  files Claude edited or tried to edit. `/mentor:forget text` removes them.
- `/mentor:done` puts your diff into the conversation, so that Claude can review it.
- `/mentor:whats-new` asks Claude to look up releases, using package names and versions only.
- Events are removed after 90 days (`keep_days`), except the results of tasks and checkpoints, which
  stay without titles and notes. `/mentor:forget all` clears the log. The journal is never pruned:
  delete it yourself. Uninstalling the plugin removes all of it, unless you pass `--keep-data`.

## Help

`/mentor:status` shows the settings, the file locations and the last errors of the hooks. For
questions, bugs and security reports use
[GitHub issues](https://github.com/teonanacatl/mentor-plugin/issues). The full documentation is in
the [repository](https://github.com/teonanacatl/mentor-plugin#readme). MIT license.
