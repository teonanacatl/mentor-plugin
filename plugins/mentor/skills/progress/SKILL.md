---
description: Show your progress per topic over the whole history - checkpoints without AI, the help each task needed, check questions
argument-hint: [topic]
disable-model-invocation: true
---

The mentor hook measured the numbers in the `[mentor] Progress` lines and showed the user a summary
on the screen. It covers $ARGUMENTS, or every topic when that is empty.

In the user's language, in at most six short lines:
- what the numbers show for the topics with at least three measurements, checkpoints first (the
  same difficulty, no help), then the hint levels, which also fall when tasks get easier;
- which topics have too little data to say anything, and the one measurement worth doing next
  (`/mentor:checkpoint <topic>`, or `#topic` on the next task);
- the path of the file with the full tables.

Do not repeat the tables, do not grade the user and do not praise. When there is no data yet, say
in one sentence where it comes from.
