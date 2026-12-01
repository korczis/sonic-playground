---
id: project.viz-checks-by-time
version: 1
kind: rule
title: Visualiser checks count in time and are judged at a frame rate through one helper
description: Every visualiser check in test/e2e/smoke.cjs whose verdict depends on the frame rate goes through judgeAtRate (judged at its minimum frame rate, reported as a note below it, never passed), and every count inside a visualiser check or the visualiser's own code is in time (ms or s), never in frames; test/test_smoke_rates.py refuses a frame-rate comparison outside the helper.
statement: Judge every frame-rate bound visualiser check through judgeAtRate(page, { minFps, fps, unless, ok, said }) in test/e2e/smoke.cjs, which checks it where the picture drew at least minFps frames a second and otherwise prints "note <said>: not judged below <minFps> fps"; compare a measured frame rate (vizFps, rafFps, fpsOf) nowhere else; count every window, decay, step and transition of a visualiser check and of static/js/viz-*.js in time (ms or s), never in frames; keep test/test_smoke_rates.py green.
status: active
class: blocking
depends_on: [project.deploy-gate@1, project.new-code-tested@1]
tags: [testing, visualiser, frame-rate, e2e, playwright, quality]
x-majordomus:
  tests: [test/test_smoke_rates.py, test/e2e/smoke.cjs]
---

# Rationale

CI draws the visualiser with a software GPU (SwiftShader) at 4-59 fps a mode; a Mac's Chrome draws
it at 60. Three Pages runs on main (45510132696, 45530126652, 45641413542) failed on visualiser
checks only, each on another one, while the local verify passed. Every failure was a time
constant counted in frames or a check that judged in frames: a flash transition counted over three
frames was 50 ms at 60 fps and 68 ms at 44, and took in more of each punch's decay (14 flash pairs
in 30 s at 44 fps against 4 over 50 ms); the analysis's step capped at 0.1 s ran its averages at
40% of real time at 4 fps, so a key change no longer turned within 8 s. The fixes (ce0cfd84 and
the round 2 pass 2 integration, 2026-11-28/29) made each count follow the clock, and gated the
checks a slow browser genuinely cannot judge (frame-sampled onsets need 30 fps, a WebGL scale steps
up only above about 54 fps) - but each check gated itself in its own words, and a new check could
forget to, or gate itself in frames again.

The owner (via /evolve, 2026-11-29): make the frame-rate lesson enforced, not advised.

# Required behaviour

- A visualiser check whose verdict depends on how fast the browser draws or analyses goes through
  `judgeAtRate(page, { minFps = 30, fps, unless, ok, said })` in test/e2e/smoke.cjs:
  - `fps` is the rate the check measured itself (a half of a run, the page's animation frames,
    the slowest of several modes); without it the helper reads `vizFps(page)`;
  - at `fps >= minFps` it calls `check(ok, said)`; below it, it prints
    `note <said>: not judged below <minFps> fps`; with `unless` (a reason, such as a picture drawn
    below its full resolution) it prints `note <said>: <unless>` at any rate;
  - a note is never a pass: the run's notes are read with its failures.
- No measured frame rate (`vizFps`, `rafFps`, `fpsOf`) is compared anywhere else in smoke.cjs,
  neither where it is measured nor through a name or key it is bound to.
- Every count in a visualiser check and in static/js/viz-*.js is in time (ms or s): windows,
  transitions, decays, easing, clocks and the analysis's step. A frame is at least one sample, never
  a unit of time (`at least one frame` is allowed; `three frames` is not).
- A threshold or a minimum frame rate changed to make a check pass at a lower rate states its
  measured numbers where it is set.
- A check that cannot be judged at CI's rates is still run there and reported; its block keeps a
  `part()` label so `SMOKE_ONLY` and `SMOKE_FPS=<n>` reproduce it locally.

# Failure behaviour

`python3 -m unittest discover -s test -p 'test_smoke_rates.py'` fails, naming each
`<line>: <code>` that compares a frame rate outside `judgeAtRate`, and fails when the helper is
missing or its comment no longer says that counts are in time (ms or s), never in frames.

# Verification

```sh
python3 -m unittest discover -s test -p 'test_smoke_rates.py'
SMOKE_SWEEP=0 SMOKE_ONLY='viz' SMOKE_FPS=15 node test/e2e/smoke.cjs --artifact <build> --as <url>
```

Uncapped and at `SMOKE_FPS=44` the visualiser part passes. At 15 and 4 a frame-rate bound check
below its minimum rate reads `note ...: not judged below <n> fps`; any failure there is a count in
frames to fix, or a check the browser genuinely cannot judge at that rate, routed through
`judgeAtRate` with its measured reason (as of 2026-11-29 the tempo, beat-phase and stereo checks
still fail at 15 and 4 fps on main: open, see visualizer-music-grammar).
