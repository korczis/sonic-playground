// Cases for test/e2e/chase.cjs, run by test/test_chase.py: prints each case's verdict as JSON. CHASE
// names another chase.cjs (a mutant).
'use strict';
const path = require('node:path');
const { judgeChase } = require(path.resolve(process.env.CHASE || path.join(__dirname, 'e2e/chase.cjs')));

const bpm = 124, beat = 60 / bpm;
/** frame(k): the length of frame k, as a share of 1 / fps; step(t, k): the chase's steps for the kick
 *  heard at t; hear(k): how much later than `delay` the analysis finds kick k; whole: the window's
 *  beats after the first kick. */
function run({ fps = 60, delay = 0.08, n = 17, step = (t) => [t], miss = () => false, frame = () => 1,
  hear = () => 0, said = [bpm], whole = n } = {}) {
  const played = Array.from({ length: n }, (_, k) => 10 + k * beat);
  const from = played[0] - beat / 2, to = played[0] + whole * beat;
  const frames = [from];
  for (let k = 0; frames[frames.length - 1] < to; k++) frames.push(frames[k] + frame(k) / fps);
  const seen = (t) => frames.find((f) => f >= t - 1e-9) ?? t;
  const found = played.flatMap((t, k) => (miss(k) ? [] : [seen(t + delay + hear(k))]));
  const steps = played.flatMap((t, k) => step(t + delay, k)).map(seen).sort((x, y) => x - y);
  return judgeChase({ played, found, steps, frames, from, to, bpm, said });
}
// Uneven frames, 0.7 to 1.3 of the mean, the same every run.
const uneven = (k) => 1 + 0.3 * Math.sin(k * 12.9898);
const hitch = (k) => (k === 200 ? 3.3 : 1);
const cases = {};
for (const fps of [60, 50, 44, 30]) {
  for (const [name, frame] of [['', () => 1], [', uneven frames', uneven], [', a hitch', hitch]]) {
    const add = (what, o) => { cases[`${what} at ${fps}${name}`] = run({ fps, frame, ...o }); };
    const off = (by) => ({ step: (t) => [t + by] });
    add('pass: on the kick', {});
    add('pass: a kick missed by the analysis', { miss: (k) => k === 8 });
    add('pass: a tempo 1 bpm off, its error settled', { said: [125], ...off(0.04 / 0.3 * beat / 5) });
    add('refuse: 60 ms late', off(0.06));
    add('refuse: 60 ms early', off(-0.06));
    add('refuse: 60 ms late and early by turns', { step: (t, k) => [t + (k % 2 ? 0.06 : -0.06)] });
    add('refuse: 117 ms late', off(0.117));
    add('refuse: a quarter beat late', off(beat / 4));
    add('refuse: a quarter beat early', off(-beat / 4));
    add('refuse: half a beat off', off(beat / 2));
    add('refuse: every other kick', { step: (t, k) => (k % 2 ? [] : [t]) });
    add('refuse: one kick skipped', { step: (t, k) => (k === 8 ? [] : [t]) });
    add('refuse: one step too many', { step: (t, k) => (k === 8 ? [t, t + beat / 3] : [t]) });
    add('refuse: one late step', { step: (t, k) => [k === 8 ? t + beat / 4 : t] });
    add('refuse: no steps', { step: () => [] });
    add('refuse: missed, and no step', { miss: (k) => k === 8, step: (t, k) => (k === 8 ? [] : [t]) });
    // Both steps are on the kick, so only the count tells; the total is right.
    add('refuse: two steps at one kick and none at the next',
      { step: (t, k) => (k === 8 ? [t, t + 1.2 / fps] : k === 9 ? [] : [t]) });
    add('refuse: one step doubled', { step: (t, k) => (k === 8 ? [t, t + 1.2 / fps] : [t]) });
    add('refuse: three whole kicks in the window', { n: 6, whole: 3 });
    add('analysis: late by 150 ms', { delay: 0.16 });
    add('analysis: late by 200 ms', { delay: 0.2 });
    add('analysis: late by 300 ms', { delay: 0.3 });
    add('deaf: two kicks in three missed', { miss: (k) => k % 3 > 0 });
    add('deaf: no kick found', { miss: () => true });
    add('deaf: no tempo once', { said: [124, 0, 124] });
    add('deaf: another tempo', { said: [124, 83] });
  }
}
// A late step at a kick the analysis missed says so in its refusal.
cases['refuse: a kick missed, its step late'] = run({ miss: (k) => k === 8, step: (t, k) => [t + (k === 8 ? beat / 4 : 0)] });
cases['unjudged: too slow to tell'] = run({ fps: 8 });
cases['unjudged: a hitch at most kicks'] = run({ frame: (k) => (k % 4 === 3 ? 3.3 : 1) });
// One kick found 60 ms late widens its own bound by PULL of that, not by it all.
cases['pass: one kick found late'] = run({ hear: (k) => (k === 8 ? 0.06 : 0), step: (t, k) => [t + (k === 9 ? 0.018 : 0)] });
cases['refuse: one kick found late, 117 ms late'] = run({ hear: (k) => (k === 8 ? 0.06 : 0), step: (t) => [t + 0.117] });
// ... so a step 55 ms late at that kick is refused.
cases['refuse: one kick found late, its step 55 ms late'] = run({ hear: (k) => (k === 8 ? 0.06 : 0), step: (t, k) => [t + (k === 8 ? 0.055 : 0)] });
// Kicks found 30 ms early and late, two by two, and the steps of the phase they pull.
const uneasy = (k) => (k % 4 < 2 ? 0.03 : -0.03);
const pulled = [];
for (let k = 0, f = 0; k < 17; k++) { f += 0.3 * (uneasy(k) - f); pulled.push(f); }
cases['pass: kicks found early and late, the phase pulled by them'] = run({ hear: uneasy, step: (t, k) => [t + pulled[k]] });
process.stdout.write(JSON.stringify(cases) + '\n');
