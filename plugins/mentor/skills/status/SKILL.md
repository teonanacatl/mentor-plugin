---
description: Show mentor mode state, the open task, hint level and where the logs live
disable-model-invocation: true
---

Report the mentor state from the `[mentor]` lines in a few short lines, in the user's language:
state (active, paused until when, or off), the kind of work (practice, guided, debug, read), open
task and hint level, focus topics, whether the events log keeps the user's text, and the paths
of the learning journal and the events log. When the `Problems:` line is not `none`, list each
problem in one line with what to do about it (plugin options are changed in `/plugin`; an error of
the hooks is worth reporting with its first line). Nothing else.
