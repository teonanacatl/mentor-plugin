# Configuration and data

## Options

Asked when you enable the plugin, editable in `/config`. `/mentor:status` lists values that are not
used as typed.

| Option | Default | |
| --- | --- | --- |
| `language` | from the system locale | Language of the hook messages (`pl` or `en`). The assistant answers in the language you write in. |
| `activation` | `always` | `always`, or `marker`: only in repos with `.mentor` or `/mentor:enable` |
| `default_mode` | `practice` | The kind of work in a repo until `/mentor:mode` changes it: `practice`, `guided`, `debug` or `read` |
| `log_text` | `false` | Keep your text (prompts, commands, hypotheses) in the events log. Off: only lengths |
| `off_minutes` | `30` | Length of `/mentor:off` |
| `attempt_min_lines` | `3` | Changed lines of code that count as an attempt |
| `attempt_ignore` | empty | Extra globs that do not count, e.g. `src/generated/, *.snap` |
| `focus_topics` | empty | Areas you want to grow in, used by the quiz and `whats-new` |
| `bash_guard` | `true` | The shell guard on or off |
| `bash_guard_deny` | `false` | The shell guard denies instead of asking (for permission modes that accept prompts automatically) |
| `chat_code_lines` | `15` | Code lines in one answer that get logged as code in chat |
| `keep_days` | `90` | How long the events log keeps events |
| `gate_regex` | empty | Your own regex for "ready-made code" prompts instead of the built-in one |

## Data

Everything stays on your machine, in `~/.claude/plugins/data/mentor-…/`:

- `state/<project id>.json`: pause, open task, session starting points; one file per repository,
  so parallel sessions in different repos never overwrite each other, and a short lock file
  serialises sessions in the same repo
- `events.jsonl`: the log (task start, update and end with work time and mode, abandoned tasks,
  hints, names of the commands used, `/mentor:try`, gate stops with the rule behind them, false
  blocks, blocked edits and tampering, code in chat, pauses with reasons, files with lasting
  instructions for the assistant (project instructions, agents, skills, commands, output styles) written
  during a pause, what's-new checks). **Your text is not kept by default**: of a prompt, a
  command or a hypothesis only the length is logged, and a task opened by `/mentor:hint` or
  `/mentor:try` stays untitled, so no code or confidential prompt ends up in the log. Turn
  `log_text` on to keep the first 120–200 characters. Each event carries a schema version
  (`v`), the repo's folder name and a short id, so two repos called `app` stay apart. Events
  older than `keep_days` are removed once a day, except the results of tasks and checkpoints, which
  stay without their titles and notes. `/mentor:forget all` removes the whole log, `/mentor:forget 30`
  what is older than 30 days, `/mentor:forget text` every title, reason, note, file name and scope;
  topics and numbers stay.
- `progress.md`: the tables of the last `/mentor:progress`, removed by every `/mentor:forget`.
- `errors.log`: errors of the hooks, at most 256 KB. `/mentor:status` shows the last ones.
- `LEARNING.md`: the learning journal written by `/mentor:done`, the quiz and `whats-new`. Never pruned.

Uninstalling the plugin deletes this directory unless you pass `--keep-data`. Upgrading from 0.2
moves each project's pause and open task from the old `state.json` on first use.

## Using it at work

The plugin is generic and contains nothing about any employer. Project knowledge belongs to the
project: architecture, conventions and the areas you want to learn go into the instruction file of
the repo or your own `~/.claude/CLAUDE.md` on the work machine. The plugin uses that context;
it never ships it.

Check `/status` first: if your organisation sets `allowManagedHooksOnly`, plugin hooks do not run
and only the output style and the skills are left. Then add
`"permissions": { "deny": ["Edit", "Write"] }` to `.claude/settings.local.json` as the hard block.
The hint ladder keeps working without the hook: `/mentor:hint` reads the last `Hint N/4` header
from the conversation and goes one level up, or takes the level you give (`/mentor:hint 3 …`).
