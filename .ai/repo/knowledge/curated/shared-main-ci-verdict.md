---
schema: knowledge/v1
id: shared-main-ci-verdict
kind: knowledge
class: lesson
title: "Several sessions on one main: push a CI fix as a fast-forward and let CI judge it; announce, hold and never touch a peer's state"
description: "When main's CI is red, when a fix waits behind the shared browser lock or the Pages queue, before any push to main while other sessions work in this repository, and before touching a shared cache, a peer's worktree or a peer's CI run."
status: verified
epistemics: observed
date: 2026-12-02
tags:
  - ci
  - deploy
  - coordination
  - mesh
provenance:
  origin: authored
---

# Several sessions on one main

Measured in session cfef4139 (2026-11-29 to 2026-12-02), with sonic-playground-36 and
sonic-playground-44 pushing the same main.

## A red main is fixed by pushing, not by waiting for a local browser run

On 2026-12-01 main's CI was red for about 12 hours: Pages runs 46574410915, 46628308911,
46637982481, 46641367352, 46652917000, 46705273984, 46707842216, 46718696332 and 46726041458
failed. Each fix was ready long before it landed. It waited behind the shared browser lock
(`flock /tmp/sonic-browser.lock`), 13 jobs deep, and then 60-90 minutes in the Pages queue, where
a concurrency group holds one running and one pending run. The owner, that evening: "zase celej
den v pici a zadnej public facing release".

What worked from midday on:

- A fix to a test or a gate on a red main goes out as soon as its unit tests and a focused
  check pass (`SMOKE_ONLY=<part>` with `SMOKE_FPS=44|15|4` reproduces most visualiser failures
  without a full run), as a fast-forward of origin/main, and CI's run is the verdict. The full
  local browser run is a pre-check, not a gate on a main that is already red.
- Batch the fixes that are ready into one push: each push costs a Pages run, and a third push
  into a concurrency group cancels the pending one (memory: batch pushes, Pages queue).
- Read the failing step of every red run before the next fix: that day's failures came from
  several different checks (rates read after their window, withheld modes judged, a shard at its
  watchdog), so "the same flake" was never the reading.

## Coordination on one main

- Announce before every push to main and hold until the peers that push it answer (SendMessage
  to each session, or `majordomus announce`); a peer may be mid-merge on the same files.
- Never reset, check out or clean another session's worktree. A peer reset another session's
  worktree by mistake on 2026-12-01 and the work was restored from the reflog; it was nearly lost.
  `git -C <path>` on a path you did not create is a write into someone else's state.
- Install Playwright's browsers only through this repository's own CLI
  (`npx playwright-core install chromium`, the version package-lock.json pins). The shared
  `~/Library/Caches/ms-playwright` was garbage-collected by another playwright version's install,
  and every session's browser runs failed until it was installed again.
- Disk is shared: three sessions' scratchpad builds (17 GB in one) took the disk to 14 GiB free.
  Read `df -g /` before a build, keep above 35 GiB, and ask each owner to prune their own; never
  delete another session's build output.
- Never cancel or rerun a peer's CI run. The permission classifier refused a cancel of a peer's
  run that day, correctly, and it was not routed around; the run's owner was asked instead.

## The two instruments that hid the cause

- A rate read after its window (rule project.viz-checks-by-time v2, test/test_smoke_judging.py).
- A smoke job near its watchdog (rule project.ci-time-budget, test/test_ci_budget.py).
