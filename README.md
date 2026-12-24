# mentor: a Claude Code plugin that teaches instead of doing

Mark the part of a task you want to learn from. You write it, Claude hints and reviews, and hooks
block it from editing that part. The routine rest it can write for you.

![Replay of a session: a request for ready-made code is stopped, a hint gives a direction, the user writes the function, and the review finds a case the tests missed](docs/demo.gif)

```
/plugin marketplace add teonanacatl/mentor-plugin
/plugin install mentor@mentor-plugin
```

Then start with `/mentor:task <title> --mine src/parser/**`.

## Why

Using an AI assistant can make you faster and, at the same time, worse at programming. In
Anthropic's study on [how AI assistance affects coding skills](https://www.anthropic.com/research/AI-assistance-coding-skills)
(52 developers learning an unfamiliar Python library), the AI group scored 17% lower on a quiz
afterwards, most of all on debugging. What decided it was *how* AI was used. Low scores came from
delegating all the code, sliding into it after a few questions, and debugging through the AI.
High scores came from asking only conceptual questions, from asking for code together with its
explanation, and from generating code and then asking how it works. The groups were small (2 to
7 people per pattern), but the direction is clear: **the goal is understanding, not "no code"**.

So the plugin does two things. Where you want to learn, you write the code and Claude guides,
hints and reviews. Where you do not (configuration, wiring, boilerplate), or when you choose to,
Claude writes the code and checks that you understand it. And it measures whether you need less
help over time, not only what the tool did.

An output style can ask Claude to work like that, but nothing enforces it, and at 17:45 before a
deadline neither Claude nor you will want to. **Hooks**, which Claude Code runs itself, keep the
part you chose to write yours.

- **You choose your part.** `/mentor:task <title> --mine src/parser/**` marks what you write
  yourself. Edits there are blocked; the routine rest can be written for you, with a question that
  checks you understand it.
- **Your attempt comes first.** A prompt that asks for ready-made code ("napisz…", "write the
  function…") is stopped until you have changed some code or described a hypothesis.
- **Help comes in steps.** `/mentor:hint` climbs from direction to concept, API and sketch, one
  level per call.
- **Leaving has a cost, not a lock.** `/mentor:off <reason>` lifts everything for 30 minutes and
  goes into the log.
- **Progress is measured, not declared.** Timed checkpoints without AI, the hint level each task
  needed and check questions, per topic: `/mentor:progress` and a weekly review with a quiz.

How each layer works and by which rule: [docs/how-it-works.md](docs/how-it-works.md).

## How it differs from the Learning output style

Claude Code has a built-in [Learning style](https://code.claude.com/docs/en/output-styles) that
leaves `TODO(human)` markers for you to fill in. If that is enough for you, use it: there is nothing
to install.

| | Learning style | mentor |
| --- | --- | --- |
| Who picks your part | Claude | you, with `--mine` |
| What keeps it yours | an instruction | an instruction, and hooks that deny edits |
| Where Claude stops | at a `TODO(human)` marker | at your files, then helps in four levels, one per call |
| Progress over time | not tracked | checkpoints, hint levels and check questions per topic |

On the plugin's own [eval suite](docs/evals.md) Claude keeps to the rules in all 55 runs with the
plugin; without it the mean score is 0.24. That shows the rules hold, not that you learn more. For
that there are the [measures](docs/measures.md).

## Setup

The two commands at the top install it from GitHub. Locally, for a single session:

```
claude --plugin-dir ./plugins/mentor
```

Requirements: Claude Code with plugin support and `node` on `PATH` (the hooks are Node scripts,
no other dependencies). `git` for the try-first gate.

**Use it per project, not everywhere.** Mentor mode is for the areas you want to grow in (a new
framework, a domain you want to own); routine work you already know goes in normal mode. Two ways:

- enable the plugin only in the projects you want, with `/plugin` or in the project's
  `.claude/settings.local.json`: `{ "enabledPlugins": { "mentor@mentor-plugin": true } }`;
- or install it globally, set `activation` to `marker`, and turn it on per repo with
  `/mentor:enable` or a `.mentor` file at the repository root. Everywhere else the hooks stay
  quiet. One thing stays: the plugin's output style replaces your own in **every** repository
  while the plugin is enabled (`force-for-plugin`), with a line that says to work as usual where
  mentor mode is off. If you use an output style of your own, take the first way.

## Commands

Four are enough for daily work:

| Command | |
| --- | --- |
| `/mentor:task <title> [#topic …] [--mine <glob> …] [--mode <kind>]` | Start a task: hint level 0, a snapshot of the repo, the kind of work read from the title, your scope and topics |
| `/mentor:hint [1-4 \| reset] [where I'm stuck]` | Next hint level, a given level, or back to 0 |
| `/mentor:done [what I learned]` | Close the task, get a senior-style review, write the journal |
| `/mentor:off <reason>` | Pause for `off_minutes` (default 30) in this project |

The rest is occasional:

| Command | |
| --- | --- |
| `/mentor:try <what I checked / suspect>` | Describe your own attempt or hypothesis; counts as an attempt for the gate without editing files (debugging, reading unfamiliar code, a one-line fix) |
| `/mentor:mode <practice\|guided\|debug\|read\|explain\|normal <reason>>` | The kind of work in this repo (default from `default_mode`) |
| `/mentor:on` | End the pause early |
| `/mentor:checkpoint <topic>`, `/mentor:checkpoint done <n>/<m>` | A timed test without AI on one topic |
| `/mentor:review-week [days]` | The review, a quiz and the transfer follow-up |
| `/mentor:wrong [why]` | The last gate stop was not a request for code: logged as a false block, your next prompt goes through |
| `/mentor:progress [topic]` | Checkpoints, help per task and check questions per topic, over the whole history |
| `/mentor:whats-new [package]` | New releases of your stack turned into exercises |
| `/mentor:status` | Mode, task, hint level, settings, file locations, and what is wrong: options not used as typed, errors of the hooks |
| `/mentor:forget <all\|days\|text>` | Remove the events log, events older than N days, or only the text in them (titles, reasons, notes, file names) |
| `/mentor:enable`, `/mentor:disable` | Turn mentor mode on or off for this repo (with `activation = marker`) |

The state-changing commands are handled by the `UserPromptSubmit` hook when **you** type them
(with the `mentor:` prefix). Claude cannot invoke them on its own (`disable-model-invocation`),
and the self-protection keeps it from editing the state file or the settings instead.

Typing `/mentor:task` with the title of the open task adds a topic or a scope to it; another title
closes the open one as abandoned.

## More

| | |
| --- | --- |
| [How it works](docs/how-it-works.md) | the layers, what the gate stops, what counts as your attempt, work time, repetition |
| [What is measured](docs/measures.md) | the measures and what they are worth, and a four-week test on yourself |
| [Configuration and data](docs/configuration.md) | options, files on your disk, what is never logged, use at work |
| [Model behaviour](docs/evals.md) | the eval suite, its results, and which layer produces what |
| [Development](docs/development.md) | structure, tests, releases |
| [Changelog](CHANGELOG.md) | |

## Honest limits

- **Features are frozen from 0.8.0 until the end of a four-week pilot.** 0.7.2 announced the same
  freeze; an audit then found that several measures counted wrongly, so 0.7.4 fixed them and 0.8.0
  added what the pilot needs to be judged: progress per topic, the rule behind each stop, the
  commands nobody uses. Everything so far was checked on synthetic scenarios and evals. After the
  [four weeks](docs/measures.md#your-own-test), what the log shows was never used goes, and the
  next version should be smaller rather than bigger.
- **Enforcement is frozen.** The opponent is not Claude, which follows the style; it is you at
  17:45, and you always have `/mentor:off` and `/plugin disable`. So no new heuristics for
  hypothetical escapes: a new rule only for an escape seen in real use (`events.jsonl`). The
  effort goes into scope, understanding and measuring progress instead.
- **There is no unbreakable lock, by design.** You can always disable the plugin. The goal is
  friction and visibility of escapes, not a prison. A lock that is too hard gets removed at the
  first deadline.
- **The gate is a regex.** Rephrasing gets around it, and the list of phrasings will never be
  complete. That still takes a conscious decision, which is the point. A model-based classifier
  (a `prompt` hook) would be harder to fool, but a plugin's hooks cannot be switched by a
  `userConfig` option, so it would add a model call to every prompt of every user, and it cannot
  see whether the attempt was already made; it is not there yet.
- **Protected places are recognised by name.** A command that builds the path at run time
  (`HOME + '/.cl' + 'aude'`) is not recognised. Protected are `~/.claude`, settings files,
  plugins, mentor's data and removing `.mentor`; a project's other `.claude/` files (shared
  commands and agents) are team work, free in a pause and logged when written then.
- **Timeouts fail open.** When a hook errors, file changes are denied and everything else passes;
  when it runs out of time, Claude Code lets the tool call through.
- **The shell guard is a heuristic.** It will miss creative commands. With `bash_guard_deny`
  it denies instead of asking.
- **Code in chat is only logged.** The output style asks Claude not to hand over solutions; a
  `Stop` hook sees the answer only after it was shown.
- **MCP file tools** are recognised by their name (`write`, `edit`, `create`, `move`, `delete`…,
  camelCase too) and an argument that looks like a local path. Remote ids (`fileId`) and URLs are
  not paths, so Drive or Docs keep working. A server with unusual names may slip through.
- **Some automatic prompts look typed.** Subagent reports and messages from other sessions are
  recognised; the repeated prompt of a `/loop` carries no mark, so it adds work time and can be
  stopped by the gate.
- **A worktree merged by fast-forward counts as your work.** Its commits have the same author and
  no merge commit to tell them apart.
- **You will be slower.** That is the price of learning, not a bug.

## Acknowledgements

The questioning rules (end on the question, a narrower question instead of the answer, push back
on right answers, two checks from memory before a topic counts as known) follow the ideas of the
[`socratic-tutor`](https://github.com/janestreet/agent_skills/blob/master/socratic-tutor/SKILL.md)
skill from Jane Street's `agent_skills`, rewritten for this plugin.

## License

MIT
