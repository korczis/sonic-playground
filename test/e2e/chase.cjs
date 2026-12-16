// Does a chase step on the kick? Judged against the kicks the analysis FOUND in the same run, so the
// analysis's own delay (a kick is found some 60-100 ms after it is played) drops out. Pure, so the
// negative controls run without a browser (test/test_chase.py).
//
// Where a kick is heard: when it was played plus the run's median delay. How far from it the chase
// may step is worked out, never read off a run:
//   tempo   The beat's phase runs at the analysis's tempo, and each kick found takes PULL off its
//           error (static/js/viz-audio.js onset()). A tempo wrong by a share D adds D of a beat
//           between two kicks, so the error settles at D / PULL of a beat. D is the worst tempo the
//           analysis said in this run, plus half a bpm, for it says whole ones. The 4% its estimates
//           agree within is no such bound: it compares an estimate with the one before it.
//   jitter  A kick found early or late by j moves the phase by PULL of j, and each kick after it
//           takes PULL off that. Added up from the run's own kicks.
//   frame   A step and a kick are each seen on a frame: one median frame.
// At 124 bpm, 60 fps and a tempo said right that is 7 + 17 ms and the jitter; 60 ms early or late
// is refused, and so is a quarter of a beat (121 ms). A long frame widens nothing: a kick with a
// frame over twice the median between it and its step is left out of the lags (never of the count).
//
// ASSUMED, not derived: a kick is played on every beat; the snares, which pull by 0.1, are found with
// the kicks; the phase had settled before the window; at most a few kicks are missed in a row (each
// adds D of a beat).
//
// The analysis is judged on its own (`analysis`): it must find most kicks, no later than LATE, and
// say the tempo well enough for the bound to tell a quarter of a beat.
'use strict';

const PULL = 0.3;
// The delay other checks of smoke.cjs allow a kick (a stream's latency "under 0.15 s"; a hit's cell
// change read 0-150 ms after it). A limit chosen, not derived.
const LATE = 0.15;

const median = (list) => [...list].sort((x, y) => x - y)[Math.floor(list.length / 2)];
const ms = (s) => (s * 1000).toFixed(0);

/** played, found, steps, frames: times (s) of the kicks played, the kicks found, the chase's steps
 *  and the frames; from, to: the window (s); bpm: the tempo played; said: the tempos the analysis
 *  said in the window (0: none). */
function judgeChase({ played, found, steps, frames, from, to, bpm, said }) {
  const beat = 60 / bpm;
  const lengths = frames.slice(1).map((t, k) => t - frames[k]);
  const frame = median(lengths);
  const hitches = lengths.flatMap((d, k) => (d > 2 * frame ? [[frames[k], frames[k + 1]]] : []));
  const heard = played.map((p) => found.filter((f) => f >= p - frame && f < p + beat / 2)[0]);
  const delays = heard.flatMap((f, k) => (f === undefined ? [] : [f - played[k]]));
  const delay = delays.length ? median(delays) : 0;
  const wrongTempo = Math.max(...said.map((b) => Math.abs(b - bpm) + 0.5)) / bpm;

  const deaf = delays.length < 4 || delays.length < played.length / 2;
  const vague = (wrongTempo / PULL) * beat + frame >= beat / 4;
  const analysis = {
    ok: !deaf && delay <= LATE && !vague,
    said: `${delays.length} of ${played.length} kicks found, ${ms(delay)} ms after they were played `
      + `(at most ${ms(LATE)}), the tempo said at worst ${(wrongTempo * 100).toFixed(1)}% off`,
  };
  if (deaf) return { analysis, judged: false, why: `${delays.length} of ${played.length} kicks found` };
  if (vague) {
    return { analysis, judged: false,
      why: `the tempo said and the frame (${ms(frame)} ms) cannot tell a quarter of a beat` };
  }

  // Each kick whose half beat on either side lies in the window, so none is cut by its ends.
  let jitter = median(delays.map((d) => Math.abs(d - delay)));
  const kicks = played.map((p, k) => {
    if (heard[k] !== undefined) jitter += PULL * (Math.abs(heard[k] - p - delay) - jitter);
    const at = p + delay;
    return { at, bound: (wrongTempo / PULL) * beat + frame + jitter,
      near: steps.filter((s) => s >= at - beat / 2 && s < at + beat / 2) };
  }).filter(({ at }) => at - beat / 2 >= from && at + beat / 2 <= to);
  const once = kicks.filter((k) => k.near.length === 1).length;
  const held = kicks.flatMap(({ at, bound, near }) => near.map((s) => ({ at, s, bound })))
    .filter(({ at, s }) => !hitches.some(([a, b]) => b > Math.min(at, s) - frame && a < Math.max(at, s) + frame));
  if (once === kicks.length && held.length < kicks.length / 2) {
    return { analysis, judged: false, why: `frames over ${ms(2 * frame)} ms at more than half of the kicks` };
  }
  const late = held.filter(({ at, s, bound }) => Math.abs(s - at) > bound);
  // Each step past its bound, with what its bound was made of, so a failure on CI is read rather
  // than rerun: its lag, its bound, the frames on either side of the step and how far its kick was
  // found from the run's delay.
  const before = (t) => Math.max(...frames.filter((f) => f < t), from);
  const after = (t) => Math.min(...frames.filter((f) => f > t), to);
  const past = late.map(({ at, s, bound }) => {
    const k = played.findIndex((p) => Math.abs(p + delay - at) < 1e-9);
    const off = heard[k] === undefined ? 'missed' : `found ${ms(heard[k] - played[k] - delay)}`;
    return `lag ${ms(s - at)} over ${ms(bound)} (frames ${ms(s - before(s))} before, `
      + `${ms(after(s) - s)} after; its kick ${off})`;
  });
  const lags = held.map(({ at, s }) => s - at);
  const worst = Math.max(0, ...lags.map(Math.abs));
  return {
    analysis, judged: true, delay, worst, late: late.length, kicks: kicks.length,
    bound: Math.max(0, ...kicks.map((k) => k.bound)),
    ok: kicks.length >= 4 && once === kicks.length && late.length === 0,
    said: `one step for ${once} of ${kicks.length} kicks; a median lag of `
      + `${lags.length ? ms(median(lags)) : '-'} ms, the worst ${ms(worst)}, at most `
      + `${ms(Math.max(0, ...kicks.map((k) => k.bound)))}; ${late.length} of ${held.length} past it`
      + `${past.length ? ': ' + past.join('; ') : ''}`,
  };
}

module.exports = { judgeChase, PULL, LATE };
