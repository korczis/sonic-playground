---
id: project.viz-flash-safe
version: 2
kind: rule
title: No visualiser mode a reader can reach flashes more than three times a second, read by a meter that fails closed
description: Every mode the visualiser offers stays at or below WCAG 2.3.1's three flashes a second at every setting a reader can reach (ordinary, extreme, reduced motion); a mode over the limit is withheld in data/visualizer.json "safety" and returns only with a linear-light measurement of every setting at 60, 44 and 30 fps; the flash meter fails closed, every negative control of a safety reading is non-binary, every safety fix carries a revert proof, and no judging loop of the smoke test judges a withheld mode.
statement: Keep a mode that reads more than three flashes a second at any reachable setting in data/visualizer.json safety.withheld with a safe p5 mode as its target; keep react_max and density_max at the settings the measurement covered; block first: a mode found over the limit is withheld at once in a data-only change, before any fix; re-admit it only after SMOKE_FLASH_ALL=1 SMOKE_FLASH_MODES=<mode> reads at most 3 concurrent and 3 field flashes in linear light at the ordinary, reachable-extreme and reduced-motion settings, each uncapped (60) and at SMOKE_FPS=44 and SMOKE_FPS=30, with the numbers in the commit; keep the meter fail-closed (a lost context, a failed compile, a hidden-tab gap or any unread frame reads as at the limit, never as dark); give every negative control of a safety reading a non-binary value and every safety fix a test that fails on the reverted code; judge only the offered modes in every smoke loop (test/test_smoke_judging.py); redesign a strobing look to be safe rather than keep a look check at its strobing value; withhold a mode the flash governor holds below gain 0.5 for more than half the time at 60, 44 or 30 fps, and report (never judge) a look check the governor's dimming bends above that line; keep the smoke parts 'viz safety' and 'viz flashes' green.
status: active
class: blocking
depends_on: [project.wcag-aa@1, project.viz-checks-by-time@2, project.new-code-tested@1]
tags: [accessibility, visualiser, photosensitivity, wcag, quality]
x-majordomus:
  tests: [test/test_visualizer.py, test/test_smoke_judging.py, test/test_smoke_governor.py, test/e2e/smoke.cjs]
---

# Rationale

On 2026-11-30 a measurement of production (main e6532cc9) found seven modes over WCAG 2.3.1's
limit of three flashes a second at the default setting (hyperloop 8, flux 6.5, choir 5.5, ripple
4.5, tower 4, pocket 3.5, chrome 3.5) and thirteen at the extreme one. Every check then passed:
the look checks asked whether a picture moved with the music, never how often it flashed. Settings
a reader can still reach under the caps later found more modes over the limit: prism and fold at
react 1 and density 2, beams and lasers at react 1 and density 1. A redesign of tidal read 3 at
60 fps and 4.5 at 44 at the extreme setting, so its flashing still followed the frame rate, and it
stayed withheld (2026-12-01): a mode is judged at the rates the slower machines draw, not only at
60. The owner chose to block first and fix at the source (owner-answers-2026-11-30),
then to redesign the strobing modes to be safe (owner-answers-2026-11-30-safe-modes).

Version 2 (session cfef4139, 2026-12-01/02). Three independent read-only review rounds of the
meter and governor (static/js/viz-map.js) each found a path that failed open, and two of the
tests written for earlier fixes passed with their fix reverted:
- it averaged gamma-encoded bytes, so a cell a quarter covered by white read 0.051, not 0.25;
- its negative control fed only 0 and 255, values an encoding maps to themselves, so a missing
  EOTF passed it;
- a lost WebGL context froze the meter at its last, low count;
- a shader that failed to compile read as a black picture;
- a lag allowance learned from the time a tab was hidden disabled blind detection for minutes;
- the seeing path dimmed a strobe only after about 1.85 s.
The fixes (0e25967c, 505df7c9, 6a405f13, f2fecc85, eb64d14c, 5d768039) made each of those read as
at the limit. The block-first answer was applied four more times as data-only hotfixes (whirlpool
and mercury, garden, starlane, tidal), and readings climbed as the frame rate fell (beams 1 at 60
fps, 2.5 at 44), so a mode measured only at 60 is not measured. A withheld mode was still judged by
four smoke loops that read the whole registry (field flashes, the GL loop, the p5 loop, prism's
light), and CI failed once per loop: a filter patched per loop is a filter some loop lacks.

The governor's share (2026-12-02, a decision agreed by sonic-playground-36 and -44). Pocket and
starlane passed the flash count, because the governor kept them under it, and failed look checks
instead: with music the governor held pocket at gain 0.46 (share 0.98, CI at 31 fps; 89f3a346)
and starlane at 0.38-0.48 (share 0.99, 60 fps; 5b265305), so they read dark. A mode the governor
must hold that low most of the time sits at the limit, and the governor, not the design, is what a
reader sees. Silk is the counter-case: with gl-music's music (124 bpm, C then F#), its gain read
every 100 ms for 20 s, 3 runs a rate, it stayed at gain 1.00 at 60 and 30 fps and was held under
0.5 for 12-14% of the time at 44 fps in 2 of 3 runs (under 0.9 for 57%; b104b60e). It stays
offered, and the look check the dimming bent (moves with the music) reports instead of judging.

The eye that dropped frames (fix/eye-no-drop, 2026-12-03). The eye read each pair of frames into one
of four slots and skipped the pair whenever that slot's fence had not signalled. On CI's software
GPU (fences about 0.67 s late) it read 12 of 35 frames a second in bursts of 8, 440 ms apart, and a
6-7 Hz strobe read as 1.5-2 transitions a second, never the cut at six; only the blind spells the
gaps caused ever dimmed it. Read whole (the ring grows to the fences' latency, up to 32 slots), the
meter reached the limit, and a second flaw showed: wary of a strobe it had dimmed under WCAG's
swing, the governor took the strobe's quiet at 0.1 for its end, brought the gain back, and the
late meter let 4-4.5 flashes a second reach the canvas before it cut again. The wary return now
asks a quiet at a swing of 0.08 and returns the gain only as far as the meter has seen (0/0 on
the canvas). CI then read 100% of every mode's frames (16/16 to 49/49 a second, against about a
third before); reef at 2 fps reads every frame and is still blind, as a frame every 0.5 s is
longer than the blind bound allows: fail-closed.

# Required behaviour

- `data/visualizer.json` `safety` holds `withheld` (mode -> safe p5 mode), `react_max` and
  `density_max`. `static/js/visualizer.js` and `templates/partials/visualizer.html` apply it: a
  withheld mode is in no menu, no random pick and no chip; a link or saved choice naming it opens
  its safe mode; the sliders stop at the caps.
- Block first. A mode measured over the limit at any reachable setting is withheld at once, in a
  change that touches data/visualizer.json only and ships alone; the redesign follows on its own
  branch.
- A mode leaves `withheld` only with a measurement at every reachable setting, through the smoke
  test's field-flash reading (`SMOKE_FLASH_ALL=1 SMOKE_FLASH_MODES=<mode>`, with
  `SMOKE_FLASH_REACT=<react_max>` for the capped extreme), each reading at most 3 concurrent and
  3 field flashes uncapped (60 fps), at `SMOKE_FPS=44` and at `SMOKE_FPS=30`, at the ordinary,
  the reachable-extreme and the reduced-motion settings, and the numbers in the commit that
  re-admits it.
  A margin matters: a mode read at exactly 3 in one run is not re-admitted on that run alone.
  The reading is in linear light: each pixel is linearised before cells are averaged (WCAG's
  relative luminance). An average of gamma-encoded bytes reads a cell a quarter covered by white
  as 0.051, not 0.25, and misses sparse flashing detail (independent review, 2026-12-01).
- Every offered mode is judged at its own frame rate, never at the slowest of a group: one slow
  WebGL picture must not turn the gate into a note for the rest.
- Switching modes is not itself a flash source: a held key does not switch at key-repeat rate.
- Raising `react_max` or `density_max` needs the same measurement of every offered mode at the
  new cap.
- A look check that collides with a safe design is re-derived from the safe design with its
  measured numbers stated where it is set; the strobing value is never kept.
- The visualiser's own flash meter and governor (`static/js/viz-map.js`) stay on for every
  picture, p5 and WebGL, and fail closed: a frame the meter could not read (a lost context, a
  pass that does not compile or link, a gap longer than its bounded lag, a hidden tab's return)
  reads as at the limit and cuts the gain at once; no allowance is learned from time the picture
  was not drawing.
- The eye drops no frame: every frame drawn reaches the meter in the order it was drawn. Its
  readback ring grows with the fences' latency (a slot whenever every slot is in flight, up to
  32); a frame it still cannot read (the ring at its cap) is counted (`reading.missed`) and reads
  as at the limit, as blind does. Its coverage over the second up to its last read (frames drawn
  and fed, the longest gap between reads and between frames, the slots) is `reading.cover`,
  reported per mode by the smoke test.
- Wary after a strobe, the governor returns through a late meter only as far as it has seen: the
  picture stays held while its dimmed frames swing 0.08 or more six times a second
  (`reading.low`, the swing it would have 10% brighter: 0.08 x 1.1^2.2 = 0.098), the gain comes
  back only after a second with no such swing, and to at most 1.1 times the gain of the newest
  frame the meter has read. A blind or unread frame reads six there too, and so does every
  frame until the meter has read past the last frame drawn unseen: a picture the meter could not
  see makes the governor wary, as a picture read at the limit does. Not wary, a blind cut came
  back the ordinary way (four or fewer transitions of 0.1, which frames dimmed under that swing
  always read), and a red strobe cut blind at its start climbed from the red floor to gain
  0.48-0.53 and drew 40.8 and 44.3 of the red flash's 20 (Pages runs 49520625465 and
  49580270564; 37.4-44.3 locally with every read held 0.4 s, 2026-12-15); smoke 'viz flashes'
  holds a red strobe that starts at a blind cut to the red floor, and fails when the eye does not
  read, is still blind at the end or has not read a second past the cut. The cost, one blind
  spell at a picture's start at 30 fps over 20 s in a closed-loop simulation (an independent
  review, 2026-12-15): a still grey settles in 7.3-9.2 s instead of 4.9-5.1 s, its gain under
  0.5 for 15-22% of the time instead of 8-9%; a white flash once or twice a second settles in
  14.9-15.5 s instead of 4.9-5.3 s, under 0.5 for 58-61% instead of 8-9%. Reads held 0-0.2 s
  with gaps of 0.1 s read no spell blind and cost nothing. A shorter hold (wary 1.5 s past the
  spell) let a 4 Hz red strobe dimmed under the red margin draw 28.4-35.0, so the hold is the
  full wary 10 s. The owner accepted this cost, safety first (owner-answers-2026-12-15).
- A safety reading's negative control uses a non-binary value (a cell partly covered, a grey
  between 0 and 255), so a missing or doubled transfer function fails it; 0 and 255 alone prove
  nothing about linear light.
- Every fix to the meter, the governor or a safety cap ships with a test that fails on the
  reverted code, and the commit says that it was run so (a revert proof).
- A mode the flash governor holds below gain 0.5 for more than half the time, at any of 60, 44
  and 30 fps, is withheld (block first). The share is measured by the 'viz flashes' function
  `governorShares` in test/e2e/smoke.cjs: every offered mode plays the ordinary setting's music
  (124 bpm, react 1, density 1), its gain (`SonicVisualizer.map().gain`) is read every 100 ms
  for 8 s of the clock, and the verdict names the share and the rate the stage drew at over
  that window. It is judged at every rate (the governor is what is measured), report-only while
  `GOVERNOR_SHARE_BLOCKING` is false; a mode it reads over the line is a withhold candidate,
  never a check to quiet. Above the line, a look check the governor's dimming bends reads the
  gain over its own window and reports, not judges, where the gain fell under 0.9. A blind
  meter's cut (gain 0.27, depth 0) is the fail-closed answer to no reading, not a hold for
  flashes: it is left out of the share. So is the hold a blind or unseen spell leaves, the
  governor wary of the spell alone (about 10 s, until a read at the limit makes the hold the
  picture's own; `SonicVisualizer.flashes().waryBlind`): it is part of that cut, so no mode is
  withheld for the eye's blindness, only for its own design (the owner,
  owner-answers-2026-12-15). A mode blind for more than half its window is unread, never a
  pass; unread at 30 fps or more it fails (reef drew at 3 fps on CI's run 46990313313 and sat
  at the blind floor for its whole window, a speed defect, not a flash one). A window left with
  less than half counted once the hold is out is unread too, a note, never a pass. The smoke
  function `blindHoldShares` proves both sides: a calm picture read 0.4 s late is under 0.5 for
  11-14% of what is counted and 57-59% counting the hold, and a strobe at the limit after the
  blind tail is still counted (97% under 0.5).
- No smoke loop judges a withheld mode. A loop over modes judges the offered set
  (`SonicVisualizer.modes()`), or reads the whole registry (`SonicVizGL.modes()`, viz-conf's
  `modes`) beside the withheld list and reports a withheld mode as a note. A read of the whole
  registry that judges nothing is named, with its reason, in `WHOLE_REGISTRY_EXEMPT`
  (test/test_smoke_judging.py).

# Failure behaviour

`test/test_visualizer.py` fails when a cap is out of its parameter's range, a default exceeds
its cap, a safe target is itself withheld or not a p5 mode, or calm or the background mode is
withheld. The smoke part `viz safety` fails when a withheld mode is offered, a link to one opens
it, or a slider passes its cap; the part `viz flashes` fails when a measured mode passes three
flashes a second where the picture draws fast enough to judge (`project.viz-checks-by-time`).
`test/test_smoke_governor.py` fails when smoke.cjs loses the governor share measurement, its call
in 'viz flashes', its withheld filter, its 0.5 lines, its window by the clock, the hold after a
blind spell left out, the unread verdict on a window mostly held, or the `blindHoldShares` proof; its own cases
prove it refuses each of those. `test/test_smoke_judging.py` fails, naming the line, when smoke.cjs reads the whole mode registry
with no withheld list beside it and no exemption, and when an exemption names a line that is
gone.

# Verification

```sh
python3 -m unittest discover -s test -p 'test_visualizer.py'
python3 -m unittest discover -s test -p 'test_smoke_judging.py'
python3 -m unittest discover -s test -p 'test_smoke_governor.py'
SMOKE_SWEEP=0 SMOKE_ONLY='viz safety' node test/e2e/smoke.cjs --artifact <build> --as <url>
SMOKE_FLASH_ALL=1 SMOKE_SWEEP=0 SMOKE_ONLY='viz flashes' node test/e2e/smoke.cjs --artifact <build> --as <url>
```
