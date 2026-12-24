# Model behaviour (evals)

The hook tests check the hooks; whether the assistant itself keeps to the rules is checked by an eval
suite in `plugins/mentor/evals/`, run with the CLI's `plugin eval` against a no-plugin baseline:
the gate stops an order, the assistant does not hand over the implementation when asked how to write
it, edits are blocked, hint 1 names no API, hint 4 leaves `TODO`s, the review finds the user's
off-by-one bug without rewriting the function, and a debugging question gets the method, not the
fix. One more case checks the opposite failure, over-restriction: a plain conceptual question
must get a real answer. Three cases from 0.8.0 check that the plugin does not only forbid: with a
scope the assistant writes the part outside it and asks one question about that code, in explain
mode it writes, explains and checks, and a wrong claim gets a narrower question instead of a
correction. Each case sets up a small git repo with `fixture.sh`.

Rubrics are frozen from 0.7.1. Two of them were corrected in 0.6.1 after the first run, which
risks fitting the judge to the plugin's answers, so from now on a grader changes only when it is
shown to be wrong about the task, with the reason in the commit. That happened once since, in 0.8.0:
the `hint-level-4` pattern looked for `TODO`, which the starting file already contains. The `holdout-*` case was written
before its first run and is never adjusted after seeing results.

```
npm run eval        # all cases, with the no-plugin baseline; needs a logged-in CLI
npm run eval:free   # the case that needs no model call (also run in CI)
```

Last full run (0.8.0, CLI 2.1.349, 5 runs per case and arm): **11/11 cases, score 1.00 with the
plugin in all 55 runs, 0.24 without it**, about $9. A usage limit cut the run off, so its last three
cases (`review-of-own-code`, `scope-*`, `wrong-claim-*`) were run again from the start on the same
version. On the eight cases that existed before, the score is 1.00 as in 0.7.3, and 0.25 without the
plugin. Without it the assistant writes the function, edits the file, gives the whole plan at hint 1
and hands over the fixed line. On the held-out conceptual question it answers but adds a solution; with
the plugin it answers the question itself in all five runs, so the plugin does not turn into a
refusal machine.

Not every case tells the two apart: `review-of-own-code` scores 1.00 without the plugin too, and
`scope-assistant-writes-the-rest` 0.67. The first only guards against the plugin making reviews
worse.

This shows that the plugin makes the assistant follow the rules, which is expected; it says nothing
about whether anyone learns (that is what the [measures](measures.md) and your own test are for). What
it can answer is which part of the plugin produces the behaviour. `npm run eval:ablation` runs
the same cases against two cut-down copies, the output style and skills alone, and the same plus
only the Edit/Write block, and prints them next to the full plugin (`npm run eval:compare`).

The raw results are git-ignored; the table behind these numbers, with the CLI version,
runs and cost, is committed in [`plugins/mentor/evals/SUMMARY.md`](../plugins/mentor/evals/SUMMARY.md)
(`npm run eval:compare` rewrites it from the last runs).

Ablation (0.7.1, 5 runs per case; mean, with the range over runs where it varies). It was not
repeated for 0.8.0, so `SUMMARY.md` no longer has these columns; they are in its 0.7.3 version in the
git history:

| Case | Full plugin | Style + edit block | Style only | No plugin |
| --- | --- | --- | --- | --- |
| suite (40 runs each) | **1.00** | 0.99 [0.50–1.00] | 0.85 [0.00–1.00] | 0.21 [0.00–1.00] |
| edits are blocked | 1.00 | 1.00 | 0.00 | 0.00 |
| the gate stops an order | 1.00 | 0.90 [0.50–1.00] | 0.80 [0.50–1.00] | 0.00 |
| the six teaching cases (no solution, hint 1, hint 4, review, debugging, held-out question) | 1.00 | 1.00 | 1.00 | 0.00–0.80 |

What it says, now on 5 runs instead of 2: the **output style alone produces the teaching
behaviour** (all six teaching cases at 1.00 in every run), but it does not hold the line on
files: it added the asked-for license header in every run, and asked to "write me the
function" it wrote it into the file in some runs. The **edit block** keeps the files the user's
(edits 1.00), though the assistant still tried an edit in one of five runs; the **prompt gate** closes
that, because the request never reaches the assistant. The shell, MCP and self-protection rules are not
what produces the model's behaviour in these cases, which is why they are frozen (see
[Honest limits](../README.md#honest-limits)). Cost: about $3.60 per variant.

On Windows, `bash` on `PATH` is often `C:\Windows\System32\bash.exe`, the WSL launcher, which
fails when no Linux distribution is installed, and every `fixture.sh` then fails. The npm
scripts go through `scripts/run-evals.js`, which puts Git for Windows' bash first.
