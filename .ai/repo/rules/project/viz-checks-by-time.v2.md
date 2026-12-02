---
id: project.viz-checks-by-time
version: 2
kind: rule
title: Visualiser checks count in time and are judged, through one helper, at the rate measured over their own window
description: Every visualiser check in test/e2e/smoke.cjs whose verdict depends on the frame rate goes through judgeAtRate (judged at its minimum frame rate, reported as a note below it, never passed), and every count inside a visualiser check or the visualiser's own code is in time (ms or s), never in frames; the rate a check is judged at is measured over that check's own sampling window, never read once after it; test/test_smoke_rates.py refuses a frame-rate comparison outside the helper and test/test_smoke_judging.py a new rate read after its window.
statement: Judge every frame-rate bound visualiser check through judgeAtRate(page, { minFps, fps, unless, ok, said }) in test/e2e/smoke.cjs, which checks it where the picture drew at least minFps frames a second and otherwise prints "note <said>: not judged below <minFps> fps"; compare a measured frame rate (vizFps, rafFps, fpsOf) nowhere else; count every window, decay, step and transition of a visualiser check and of static/js/viz-*.js in time (ms or s), never in frames; pass judgeAtRate the rate measured over the check's own window (animation frames or the stage's frames counted from the window's start to its end), never a rafFps or vizFps read at the verdict or the helper's default; keep test/test_smoke_rates.py and test/test_smoke_judging.py green.
status: active
class: blocking
depends_on: [project.deploy-gate@1, project.new-code-tested@1]
tags: [testing, visualiser, frame-rate, e2e, playwright, quality]
x-majordomus:
  tests: [test/test_smoke_rates.py, test/test_smoke_judging.py, test/e2e/smoke.cjs]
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

Version 2 (session cfef4139, 2026-12-01/02). Several checks still judged on a rate read once
AFTER their window: the riff's 4/3 lock, the riff's let-go and the techno 124 bpm check passed
judgeAtRate on a `rafFps` read when the window had ended and the page drew at 60 again, while the
analysis inside the window had run below 50 fps and read 78 or 83, the beat's 2/3. They passed the
30 fps gate on CI and failed it on the next run. Counting animation frames over the window itself
and judging at `EVERY_HIT_FPS = 50` fixed each one (9021340f, a4f4ac9b, 9fa649ed). A rate is an
instrument of the window it judges, as a meter's reading is.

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
- The rate passed as `fps` is measured over the check's own sampling window: animation frames
  or the stage's `data-visualizer-frame` counted from the window's start to its end (`rate`,
  `fpsOf(<the window's frames>)`, `<watch>.rate`), never a `rafFps`/`vizFps` read at the verdict,
  a name bound to one, or the helper's default (which reads `vizFps` after the window). The calls
  on main that still read after their window are a ratchet (`POST_WINDOW_DEBT` in
  test/test_smoke_judging.py): a new check may not add one, and a fix that pays one lowers the
  number in the same change.
- A check that asks for every hit but one is judged from `EVERY_HIT_FPS` (50): below it the onsets
  lean on the 80 ms low-history rule, which finds most hits but not each one.
- A check that cannot be judged at CI's rates is still run there and reported; its block keeps a
  `part()` label so `SMOKE_ONLY` and `SMOKE_FPS=<n>` reproduce it locally.

# Failure behaviour

`python3 -m unittest discover -s test -p 'test_smoke_rates.py'` fails, naming each
`<line>: <code>` that compares a frame rate outside `judgeAtRate`, and fails when the helper is
missing or its comment no longer says that counts are in time (ms or s), never in frames.
`python3 -m unittest discover -s test -p 'test_smoke_judging.py'` fails when more judgeAtRate
calls read their rate after their window than `POST_WINDOW_DEBT` allows, naming each
`<line>: <why>`; its own cases prove the scan refuses an inline read, a bound read and an omitted
rate, and allows a rate counted over the window.

# Verification

```sh
python3 -m unittest discover -s test -p 'test_smoke_rates.py'
python3 -m unittest discover -s test -p 'test_smoke_judging.py'
SMOKE_SWEEP=0 SMOKE_ONLY='viz' SMOKE_FPS=15 node test/e2e/smoke.cjs --artifact <build> --as <url>
```

Uncapped and at `SMOKE_FPS=44` the visualiser part passes. At 15 and 4 a frame-rate bound check
below its minimum rate reads `note ...: not judged below <n> fps`; any failure there is a count in
frames to fix, or a check the browser genuinely cannot judge at that rate, routed through
`judgeAtRate` with its measured reason (as of 2026-11-29 the tempo, beat-phase and stereo checks
still fail at 15 and 4 fps on main: open, see visualizer-music-grammar).
