---
id: project.ci-time-budget
version: 1
kind: rule
title: Every CI job that runs the smoke test ends by its watchdog, with headroom, never by its deadline
description: The minutes a job spends before the smoke test plus the smoke watchdog stay inside the job's timeout-minutes for every job that runs it; per-shard headroom is read from each run, and work that records no coverage moves to the sweep shards before work that does, and before any deadline is raised.
statement: Keep, for every workflow job that runs test/e2e/smoke.cjs (directly or through scripts/verify.sh), its measured minutes before the smoke test (BEFORE_SMOKE in test/test_ci_budget.py) plus its watchdog (SMOKE_TIMEOUT_MS, else smoke.cjs WATCHDOG) at or below its timeout-minutes; when a shard's smoke run comes within 10% of its watchdog, move work that records no coverage (the sweep, wcag, social meta) to the sweep shards first, then feature parts; never raise the watchdog past what the job's deadline leaves; keep test/test_ci_budget.py green.
status: active
class: blocking
depends_on: [project.deploy-gate@1, project.new-code-tested@1]
tags: [ci, testing, e2e, playwright, budget, quality]
x-majordomus:
  tests: [test/test_ci_budget.py]
---

# Rationale

On 2026-12-01 the shard 1 smoke job (the site job of ci.yml: the gates of scripts/verify.sh, then
every feature check of the smoke test) hit the smoke watchdog of 2100 s twice after new parts
landed (run 46707842216); the last run that passed took 2084 of its 2100 s. Main stayed red for
about 12 hours that day, partly on this. Raising the watchdog was rejected: about 12 minutes of
gates run before the smoke test in the same job, so 35 + 12 was already 47 of its 55 minutes, and
a bigger watchdog would have let the job deadline cancel the run with no last-check line. The fix
(98533df8) gave shard 1 no share of the sweep, which records no coverage, and moved wcag and social
meta to the sweep shards.

The same arithmetic, made a test, found the sweep jobs (shards 2-4) running a 35 minute watchdog
inside a 30 minute job: a stuck sweep would be cancelled with nothing in its log. Their smoke step
now sets a 25 minute watchdog (a shard sweeps in 10-12 minutes).

On 2026-12-04 shard 3 of 4 hit that watchdog in its sweep (run 47416616612): 'viz video' and the
club parts had joined 'viz gl-music' there, about 29 minutes of work. A fifth shard took
'viz gl-music' and 'viz hud', four shards share the sweep, and every sweep shard is now modelled
from measured CI minutes, not only the one that had failed before.

On 2026-12-06 the site job's deadline cancelled shard 1 (run 47688088890): the gates before the
smoke test took 20.8 minutes where this test still said 12, and the smoke was at 34.4, unfinished.
`BEFORE_SMOKE` is now 21, the site job's watchdog 34, and a sixth shard took 'facets',
'first listen' and 'pages welcome-author'. Shard 1 is modelled too.

A job deadline is a budget every merging branch spends (evolve principle 54); the time a job takes
is a gate in its own right, not a number to raise.

# Required behaviour

- Every workflow job that runs the smoke test is listed in `BEFORE_SMOKE` with the minutes it
  spends before the smoke test starts, measured on CI and stated where it is set.
- For each such job, `BEFORE_SMOKE + watchdog <= timeout-minutes`, where the watchdog is the
  job's `SMOKE_TIMEOUT_MS` or the default of `const WATCHDOG` in test/e2e/smoke.cjs.
- After a run that adds smoke parts, read each shard's smoke duration against its watchdog
  (`gh run view <id> --json jobs`, or the job log's watchdog line). Within 10% of it, rebalance in
  the same change: work that records no coverage (the sweep, wcag, social meta) leaves shard 1
  first, then feature parts move to the sweep-only shards.
- Every shard of ci.yml's sweep matrix is modelled in `test/test_ci_budget.py`: its share of the
  sweep plus the measured CI minutes of each part `PART_SHARD` gives it stay within 0.9 of its
  watchdog. A part with no measured minutes is refused. Shard 1 (the site job) is held to the same
  0.9: its measured minutes less the parts that left it.
- A watchdog or deadline is raised only with a measured run, and only while the arithmetic above
  still holds for every job that runs it.

# Failure behaviour

`python3 -m unittest discover -s test -p 'test_ci_budget.py'` fails, naming
`<workflow> <job>: <before> min before the smoke test + a <n> min watchdog = <sum> >
timeout-minutes <t>`, for every job whose watchdog comes after its deadline, every smoke job with
no measured `BEFORE_SMOKE`, and every smoke job with no `timeout-minutes`; it names a sweep shard
whose modelled minutes pass 0.9 of its watchdog. Its own cases prove it refuses the rejected 45
minute watchdog, a job shorter than its watchdog, the four-shard map of run 47416616612 and
shard 1 as run 47688088890 held it.

# Verification

```sh
python3 -m unittest discover -s test -p 'test_ci_budget.py'
```
