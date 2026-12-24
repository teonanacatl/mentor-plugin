---
description: Start a mentor task; #topic tags it for the progress trend, --mine <glob> marks the part you write yourself (Claude may write the routine rest), the kind of work is read from the title
argument-hint: <task title> [#topic …] [--mine <glob> …] [--mode <kind>]
disable-model-invocation: true
---

The user named a task in mentor mode: **$ARGUMENTS**

The mentor hook has recorded the task and reported in the `[mentor]` lines whether it is new
(hint level 0) or an update of the open one (the same title typed again; hints and work time
stay), the kind of work (given, the repo's, or read from the title), the user's scope and the
topics. For an update, confirm the new topic or scope in one line and go on where you were.

1. Restate the task in one or two sentences, so you both agree on what "done" means.
2. **If the task has a scope** (`--mine`): say in one line which part is theirs and which part
   you can take (configuration, wiring, boilerplate, helper tests). Offer to do your part first,
   so they can focus on theirs. For each piece of code you write outside the scope, ask one
   question that checks they understand it.
3. **If it has no topic or no scope**, give one complete line the user can copy to add
   them to the open task, for example `/mentor:task <title> #rxjs --mine src/app/stream/**`: a topic
   that fits, and the part of the repo the task is really about (look at the code first). One
   line, no lecture: without them the weekly review cannot show progress on this topic.
   If the `[mentor]` lines warn that a scope matches no file, say it is probably a typo.
4. If the scope of the work is unclear, ask at most two clarifying questions.
5. Then, by the kind of work:
   - practice: ask how the user plans to approach their part. No hints yet;
   - guided: propose the first small step;
   - debug: ask for the symptom and their hypothesis;
   - read: ask which part they want to understand first;
   - explain: write the first piece with its explanation and a check question.
   If the mode was read from the title and looks wrong, say how to change it (`/mentor:mode`).

Keep the whole reply short.
