---
description: Remove entries from mentor's events log - all of it, events older than N days, or only the text in them (titles, reasons, notes, prompts, commands)
argument-hint: <all | days | text>
disable-model-invocation: true
---

The user cleaned mentor's events log: $ARGUMENTS

The mentor hook did it and reported the result in its message. With `text`, the types, times,
numbers, `#topics` and repo names stay, because the trend is made of them. Confirm in one sentence. The
learning journal (`LEARNING.md`) is not touched by this command; if the user wants something
removed from it, they can edit the file, and you may help with that.
