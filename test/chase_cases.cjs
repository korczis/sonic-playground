// Cases for test/e2e/chase.cjs, run by test/test_chase.py: prints each case's verdict as JSON.
'use strict';
const { judgeChase, PULL, AGREE } = require('./e2e/chase.cjs');

const bpm = 124, beat = 60 / bpm;
const kicks = (n, from = 10) => Array.from({ length: n }, (_, k) => from + k * beat);
function run({ fps = 60, delay = 0.08, n = 17, step = (t) => [t], miss = () => false } = {}) {
  const frame = 1 / fps;
  const seen = (t) => Math.ceil(t * fps - 1e-9) / fps;
  const played = kicks(n);
  const found = played.filter((_, k) => !miss(k)).map((t) => seen(t + delay));
  const steps = played.flatMap((t, k) => step(t + delay, k)).map(seen).sort((x, y) => x - y);
  return judgeChase({ played, found, steps, from: played[0] - beat / 2, to: played[n - 1] + beat, beat, frame });
}
const settled = (AGREE / PULL) * beat;
const cases = {};
for (const fps of [60, 50, 44, 30]) {
  cases[`on the kick at ${fps}`] = run({ fps });
  cases[`a slow analysis at ${fps}`] = run({ fps, delay: 0.2 });
  cases[`the settled error at ${fps}`] = run({ fps, step: (t) => [t + settled] });
  cases[`a quarter beat late at ${fps}`] = run({ fps, step: (t) => [t + beat / 4] });
  cases[`a quarter beat early at ${fps}`] = run({ fps, step: (t) => [t - beat / 4] });
  cases[`half a beat off at ${fps}`] = run({ fps, step: (t) => [t + beat / 2] });
  cases[`every other kick at ${fps}`] = run({ fps, step: (t, k) => (k % 2 ? [] : [t]) });
  cases[`one kick skipped at ${fps}`] = run({ fps, step: (t, k) => (k === 8 ? [] : [t]) });
  cases[`one step too many at ${fps}`] = run({ fps, step: (t, k) => (k === 8 ? [t, t + beat / 3] : [t]) });
  cases[`one late step at ${fps}`] = run({ fps, step: (t, k) => [k === 8 ? t + beat / 4 : t] });
  cases[`no steps at ${fps}`] = run({ fps, step: () => [] });
  cases[`a kick missed by the analysis at ${fps}`] = run({ fps, miss: (k) => k === 8 });
  cases[`it missed, and no step at ${fps}`] = run({ fps, miss: (k) => k === 8, step: (t, k) => (k === 8 ? [] : [t]) });
}
cases['too slow to tell'] = run({ fps: 15 });
cases['a deaf analysis'] = run({ miss: (k) => k % 3 > 0 });
process.stdout.write(JSON.stringify(cases) + '\n');
