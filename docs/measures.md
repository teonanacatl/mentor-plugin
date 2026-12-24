# What is measured

The question is whether you learn, so the measures that matter are about you, and as far as
possible not judged by the assistant:

| Skill measure (in order of weight) | Source |
| --- | --- |
| Checkpoints without AI | `/mentor:checkpoint` scores and times per topic, compared over weeks: fixed difficulty, no help, so the cleanest |
| Help per topic over time | the highest hint level each task reached, also when you reset the ladder later, for each `#topic` task, oldest first, from the whole log: `rxjs: 3 → 2 → 1`, with `(2/122 lines yours)` for scoped tasks. Weaker: it also falls when tasks get easier, and you choose hint levels |
| Transfer, measured | `#transfer` tasks and the hint level they needed |
| Understanding of the assistant's code | `check: ok/miss` answers per topic |

Fewer hints is not the goal in itself: a well-used hint can teach more than struggling alone; what
counts is needing less help *on the same topic* later. Besides those, the review reports how the
tool behaves:

| Tool measure | Source |
| --- | --- |
| False blocks | `/mentor:wrong` after a gate stop, as a share of all stops |
| Stops worked around | a gate stop followed by a pause in the same repo within 5 minutes |
| Work time and hint depth | median work minutes and mean highest hint level of closed tasks (own work only) |
| Work from pauses | tasks closed with code that appeared during a pause, counted apart |
| Delayed recall | the `score:` lines of earlier quizzes in the journal |
| Transfer, declared | journal transfer items marked solved alone, with hints, not solved, skipped |
| Edits by the assistant | edits outside your scope or in explain mode |

`/mentor:progress` shows the skill measures per topic at any time. Results of tasks and checkpoints
stay in the log after `keep_days`, without titles and notes, so the trend does not lose its start.

For judging the plugin itself, the review also shows which gate rule stopped you and how often
wrongly, and which commands you never used. The log keeps the names of the rule and the command,
never what you typed.

**Data from before 0.7.4 is not comparable**: several paths counted wrongly (see the
[changelog](../CHANGELOG.md)). Start the test below with a fresh log: `/mentor:forget all`.

## Your own test

The real evaluation is you. A protocol that takes four weeks:

1. Pick one topic. `/mentor:checkpoint <topic>` and solve the exercises without AI.
2. Work with the plugin for four weeks, tasks tagged `#topic`, your part marked with `--mine`.
3. `/mentor:checkpoint <topic>` again: same difficulty, different exercises.
4. `/mentor:review-week 28`: the help trend for the topic, the checkpoint scores, and how often
   you paused or hit a false block, at which tasks.
