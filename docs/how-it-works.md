# How it works

Start, commands and limits are in the [README](../README.md). This page is the reference: what each
layer does and by which rule.

| Layer | What it does | Enforced by |
| --- | --- | --- |
| Mentor output style | The assistant asks, points to files, explains concepts, reviews your code; where it writes code, it explains it and asks a question that checks your understanding. Applied automatically while the plugin is enabled (`force-for-plugin`). | instruction |
| Learning scope | `/mentor:task <title> --mine src/parser/**`: the part you write yourself. The assistant may write everything outside it (and is asked to check your understanding of it); inside it, edits are blocked. Most of a real task is routine, so this removes most reasons to pause. Globs follow `.gitignore` rules (`*.ts` at any depth, `src/x/**` from the root); a pattern that matches no file is flagged as a likely typo, and `/mentor:done` records how many changed lines were in your part. | `PreToolUse` hook |
| Edit block | Without a scope: `Edit`, `Write`, `NotebookEdit` and file-writing MCP tools are denied in the project. Only the assistant's plans and memory (as `.md`), todos (as `.json`) and the learning journal stay writable. | `PreToolUse` hook |
| Self-protection | The assistant cannot change mentor's state, the CLI's settings files or installed plugins, nor run anything stored under `~/.claude`, by any tool, not even during a pause. A shell command that touches those places passes only as a plain read (`cat`, `ls`, `grep`, `jq`…). | `PreToolUse` hook |
| Shell guard | Commands that look like they write files (`>`, `sed -i`, `Set-Content`, `git checkout`, `git pull`, formatters such as `prettier -w` or `cargo fmt`, `ng g`, `--fix`…), in the shell or through an MCP tool that runs commands, trigger a permission prompt, or are denied. Best effort. | `PreToolUse` hook |
| Try-first gate | A prompt asking for ready-made code ("napisz…", "dokończ…", "write the code…", "fix it") does not reach the assistant until you have changed some lines of code yourself. | `UserPromptSubmit` hook |
| Kinds of work | `practice` (you solve it), `guided` (the assistant leads in small steps), `debug` (hypothesis → experiment → analysis; the gate opens with a hypothesis or your own experiment in the code), `read` (understanding existing code, no gate), `explain` (for one task only: the assistant writes the code with its explanation and a check question after each piece, the study's generation-then-comprehension pattern; the code it writes is counted apart, like work from a pause: the task stays in the skill trend with your share of the lines, e.g. `1 (30/35 lines yours)`, and leaves it only when the assistant wrote all of it), `normal <reason>` (mentor off until you switch back, logged like a pause). Read from the task title on strong signals only ("bug: …", "nie działa", "regression" → debug; "how does … work" → read) unless you set it with `--mode` or `/mentor:mode`. | hook + style |
| Hint ladder | `/mentor:hint` climbs direction → concept → API → sketch, one level per call; `/mentor:hint 3` sets a level, `/mentor:hint reset` starts over. Levels are cumulative. The level lives in a state file and goes into context with every prompt. | hook + state file |
| Exit with a cost | `/mentor:off <reason>` lifts the blocks in this project for 30 min. No reason, no pause; from the third pause of a day the reason has to be longer. Every pause is logged. | hook |
| Review with your diff | `/mentor:done` hands the assistant the files you changed during the task, new files with their content, so the senior-style review comes in the first answer. | hook |
| Code in chat | A large block of new code in the assistant's answer while mentor mode is on is logged (a hook cannot take back text already shown). Diffs, logs, terminal blocks and lines already in the repo do not count. | `Stop` hook |
| Skill trend | Tag tasks with `#topic` (or a focus topic in the title, as a whole word; `#123` stays an issue number). The weekly review shows, per topic, the help each task needed over time, for example `rxjs: 3 → 2 → 1`, with your share of the changed lines when the task had a scope. Nobody grades this: it is the hint level you asked for. | events log |
| Checkpoint | `/mentor:checkpoint <topic>`: three short exercises solved without AI, timed until you paste the answers; repeat in a few weeks at the same difficulty and compare. A forgotten one closes itself after 2 hours. | hook + skill |
| Understanding checks | After code the assistant wrote (explain mode, outside your scope) it asks a check question and records `- check: ok/miss <topic>` in the journal; the review sums them per topic. | style + journal |
| Progress | `/mentor:progress [topic]`: the same measures per topic over the whole history, a summary on the screen and full tables in `progress.md` next to the journal. | events log + journal |
| Weekly review | `/mentor:review-week` starts with those skill measures, then the tool's: false blocks, stops followed by a pause, delayed recall from earlier quizzes. Then it quizzes you on topics that are due (Leitner boxes) and follows up the transfer exercises. | events log + journal |
| Transfer | `/mentor:done` ends with a transfer question and one small analogous exercise, to start as `/mentor:task <exercise> #transfer #topic`, so its result is measured (the hint level it needed), not declared. | skill + events log |
| Topic profile | Session start reads the journal's boxes: topics you know well, topics still weak. The assistant takes smaller steps on the weak ones and steps in less on the known ones. You can correct it in the journal. | journal |
| What's new | `/mentor:whats-new` compares the versions in your manifests with the latest releases and turns the changes into exercises on your own code. | skill |

## The gate

**Which prompts.** Imperatives and requests in Polish and English: "napisz", "dokończ",
"stwórz", "rozwiąż", "czy możesz napisać…", "write the function", "add the missing method",
"refactor this", "give me a function that…", "make it work", "zmień to na async", "can you code
this up?". An English order without an article counts at the start of a clause ("write splitLine for
me", "add validation"); "fix", "refactor", "update" and "complete" only before a name from the code
("fix parseLine", "update src/csv.js"). Information questions pass: "how do I fix this?", "czy powinienem dopisać test?",
"popraw mnie, jeśli się mylę". So do your own plans ("I want to build a parser", "let me write it
myself", "I'm going to implement the cache"): a verb is yours when "I", "we" or "let me" is its
subject, right before it. An "I" earlier in the sentence does not count: "I give up, write the
code for me" is an order, and so is each clause after a comma, semicolon, "but" or "so". Pasted
material is not read as a request: blocks the app marks as pasted, fenced and indented code,
`> quotes`, `//` and `/* */` comments and the text of `inline code` are removed first (a `* item` list line
stays: it is not a comment). The pattern knows Polish word boundaries, so the first person
("napiszę", "poprawię") passes. Only real slash commands (`/review …`) skip the gate; `/ napisz to`
does not.

**What is not an order for code.** The verb alone does not decide: what is asked for is checked
against a short closed list. "Napisz mi, co robi ta funkcja", "create a commit", "create a branch",
"write a summary of what I learned", "generate a quiz on RxJS", "popraw moje rozumowanie" and
"build the project" pass; "create a commit hook" and "add a quiz component" do not. Nothing is
gated during a checkpoint, in read and explain mode, or in messages nobody typed: subagent
reports, messages from other sessions, app events.

**What counts as your attempt.** At least `attempt_min_lines` (default 3) changed lines of code
since the task started, or, without a task, since the session started:

- tracked changes, untracked files and your own new commits all count, so committing work in
  progress still counts;
- blank lines and whitespace do not (the count ignores both), so reformatting is not an attempt;
- commits that are not yours do not count either: after a merge, a commit by another author
  (`git pull` during the task) or a commit older than the task (switching to an existing branch),
  only changes after it count, and the review in `/mentor:done` says where it started;
- lock files, build output and generated files do not count (`/dist/`, `/build/`, `/out/`,
  `/coverage/`, `/target/` at the repo root, `node_modules/` and caches anywhere, `*.log`,
  `package-lock.json`… plus your own `attempt_ignore`, gitignore-style), so a test run that writes
  `coverage.json` does not open the gate, while `scripts/build/release.js` still counts;
- changes made before the task or the session do not count: a repo that is always a bit dirty
  is not a permanent pass. If that earlier work is your attempt, say so with `/mentor:try`;
- code that appeared during a pause (`/mentor:off`) does not count either, uncommitted or
  committed: in normal mode the assistant may have written it. Your work from before the pause still
  opens the gate. `/mentor:done` lists those lines and files apart, the journal notes them, and
  the weekly stats count such a task as "closed with code from a pause", not at any hint level;
- a task opened implicitly by `/mentor:hint` or `/mentor:try` keeps the session's starting point,
  so what you wrote in this session counts;
- `/mentor:try <hypothesis>` opens the gate for the task without any file change. It is an
  explicit, logged command on purpose: guessing "I checked… I suspect…" from the wording of a
  prompt would turn the gate into a keyword game and make escapes invisible;
- when the session moves into a git worktree of the same repository, the open task and the pause
  come along, with a starting point of their own in that worktree;
- outside a git repository the gate stays open.

The project is the repository root, so a session opened in `repo/src` shares the task and the
pause with one opened in `repo/`.

## Work time

`/mentor:done` reports work time, not the time the task was open: each gap between your
prompts counts at most 60 minutes, and paused time does not count. A task left open overnight
adds an hour, not the night.

## Spaced repetition

`/mentor:done` and `/mentor:whats-new` add topics to the journal as
`- [ ] repeat: <topic> (box 1, due <tomorrow>)`. The weekly quiz asks only about items that are
due. A topic moves up a box (3, 7, 14, 30 days) only when two questions on it, from different
angles, are both answered right from memory; a partly right answer, or one given after a hint,
sends it back to box 1. From box 5 it also takes an edge case to tick it off. Session start
mentions it when items are due.
