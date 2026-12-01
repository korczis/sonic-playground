---
id: project.viz-flash-safe
version: 1
kind: rule
title: No visualiser mode a reader can reach flashes more than three times a second
description: Every mode the visualiser offers stays at or below WCAG 2.3.1's three flashes a second at every setting a reader can reach (ordinary, extreme, reduced motion); a mode over the limit is withheld in data/visualizer.json "safety" and returns only with a measurement of every setting.
statement: Keep a mode that reads more than three flashes a second at any reachable setting in data/visualizer.json safety.withheld with a safe p5 mode as its target; keep react_max and density_max at the settings the measurement covered; re-admit a mode only after SMOKE_FLASH_ALL=1 SMOKE_FLASH_MODES=<mode> reads at most 3 concurrent and 3 field flashes at the ordinary, extreme and reduced-motion settings, with the numbers in the commit; redesign a strobing look to be safe rather than keep a look check at its strobing value; keep the smoke parts 'viz safety' and 'viz flashes' green.
status: active
class: blocking
depends_on: [project.wcag-aa@1, project.viz-checks-by-time@1, project.new-code-tested@1]
tags: [accessibility, visualiser, photosensitivity, wcag, quality]
x-majordomus:
  tests: [test/test_visualizer.py, test/e2e/smoke.cjs]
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

# Required behaviour

- `data/visualizer.json` `safety` holds `withheld` (mode -> safe p5 mode), `react_max` and
  `density_max`. `static/js/visualizer.js` and `templates/partials/visualizer.html` apply it: a
  withheld mode is in no menu, no random pick and no chip; a link or saved choice naming it opens
  its safe mode; the sliders stop at the caps.
- A mode leaves `withheld` only with a measurement at every reachable setting, through the smoke
  test's field-flash reading (`SMOKE_FLASH_ALL=1 SMOKE_FLASH_MODES=<mode>`, with
  `SMOKE_FLASH_REACT=<react_max>` for the capped extreme), each reading at most 3 concurrent and
  3 field flashes uncapped and at `SMOKE_FPS=44`, and the numbers in the commit that re-admits it.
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
  picture, p5 and WebGL.

# Failure behaviour

`test/test_visualizer.py` fails when a cap is out of its parameter's range, a default exceeds
its cap, a safe target is itself withheld or not a p5 mode, or calm or the background mode is
withheld. The smoke part `viz safety` fails when a withheld mode is offered, a link to one opens
it, or a slider passes its cap; the part `viz flashes` fails when a measured mode passes three
flashes a second where the picture draws fast enough to judge (`project.viz-checks-by-time`).

# Verification

```sh
python3 -m unittest discover -s test -p 'test_visualizer.py'
SMOKE_SWEEP=0 SMOKE_ONLY='viz safety' node test/e2e/smoke.cjs --artifact <build> --as <url>
SMOKE_FLASH_ALL=1 SMOKE_SWEEP=0 SMOKE_ONLY='viz flashes' node test/e2e/smoke.cjs --artifact <build> --as <url>
```
