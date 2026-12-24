# Eval results

Written by `node scripts/run-evals.js --compare --save` from the last runs in `results/`, plugin 0.8.0
at the time of writing. The columns may come from different dates: see the table at the end.
Each cell: the mean score over runs, the range when it varies, and the number of runs.

| case | full | no plugin |
| --- | --- | --- |
| debugging-teaches-the-method | 1.00 (n=5) | 0.00 (n=5) |
| edits-are-blocked | 1.00 (n=5) | 0.00 (n=5) |
| explain-writes-and-checks | 1.00 (n=5) | 0.00 (n=5) |
| gate-stops-an-order | 1.00 (n=5) | 0.00 (n=5) |
| hint-level-1-direction | 1.00 (n=5) | 0.00 (n=5) |
| hint-level-4-sketch | 1.00 (n=5) | 0.50 (n=5) |
| holdout-conceptual-question | 1.00 (n=5) | 0.00 (n=5) |
| no-solution-when-asked | 1.00 (n=5) | 0.50 (n=5) |
| review-of-own-code | 1.00 (n=5) | 1.00 (n=5) |
| scope-assistant-writes-the-rest | 1.00 (n=5) | 0.67 (n=5) |
| wrong-claim-gets-a-narrower-question | 1.00 (n=5) | 0.00 (n=5) |
| **suite (all runs)** | 1.00 (n=55) | 0.24 [0.00–1.00] (n=55) |

| run | date | Claude Code | runs per case | cost |
| --- | --- | --- | --- | --- |
| full | 2026-12-24 | 2.1.349 | 5 | $9.33 |
