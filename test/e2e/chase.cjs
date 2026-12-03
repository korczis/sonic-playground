// Does a chase step on the kick? Judged on the kicks the analysis FOUND in the same run, so the
// analysis's own delay (a kick played is found some 60-100 ms later, more on a loaded machine) drops
// out: a chase that steps where the kick is heard reads a lag of 0. Pure, so the negative controls
// run without a browser (test/test_chase.py).
//
// The bound is derived, never read off a run. The beat's phase is an oscillator that each kick found
// pulls back by PULL of its error (static/js/viz-audio.js onset()). Running at a period wrong by a
// share D, it gains D of a beat between kicks and loses PULL of its error at each, so the error
// settles at D / PULL of a beat. The analysis says a tempo only when two estimates agree within
// AGREE, so D is at most AGREE: at most AGREE / PULL = 0.133 of a beat. A step and a kick are each
// seen on a frame, so the two can read up to one frame further apart. At 124 bpm and 60 fps that is
// 65 + 17 = 81 ms; a quarter of a beat late is 121 ms. A run whose bound reaches a quarter of a
// beat cannot tell the two apart and is not judged.
'use strict';

const PULL = 0.3;
const AGREE = 0.04;

const median = (list) => [...list].sort((x, y) => x - y)[Math.floor(list.length / 2)];

/** played, found, steps: times (s) of the kicks played, the kicks found and the chase's steps;
 *  from, to: the window (s); beat: a beat's length (s); frame: the window's longest frame (s). */
function judgeChase({ played, found, steps, from, to, beat, frame }) {
  const bound = (AGREE / PULL) * beat + frame;
  // Each kick found, with the kick played before it: the run's own delay.
  const heard = played.map((p) => found.filter((f) => f >= p - frame && f < p + beat / 2)[0]);
  const delays = heard.map((f, i) => (f === undefined ? null : f - played[i])).filter((d) => d !== null);
  if (bound >= beat / 4) return { judged: false, why: `a bound of ${(bound * 1000).toFixed(0)} ms cannot tell a quarter of a beat`, bound };
  if (delays.length < played.length / 2 || delays.length < 4) {
    return { judged: false, why: `${delays.length} of ${played.length} kicks found`, bound };
  }
  const delay = median(delays);
  // Where each kick is heard: where it was found, or, missed, where the run's delay puts it. Only
  // kicks whose half beat on either side lies in the window, so no kick or step is cut by its ends.
  const at = played.map((p, i) => (heard[i] === undefined ? p + delay : heard[i]))
    .filter((t) => t - beat / 2 >= from && t + beat / 2 <= to);
  const lags = [], wrong = [];
  at.forEach((t) => {
    const near = steps.filter((s) => s >= t - beat / 2 && s < t + beat / 2);
    if (near.length !== 1) wrong.push(near.length);
    near.forEach((s) => lags.push(s - t));
  });
  // Every step from the first kick's half beat to the last one's belongs to a kick.
  const inside = at.length ? steps.filter((s) => s >= at[0] - beat / 2 && s < at[at.length - 1] + beat / 2).length : 0;
  const worst = Math.max(0, ...lags.map(Math.abs));
  const said = `${inside} steps for ${at.length} kicks, one each; a median lag of `
    + `${lags.length ? (median(lags) * 1000).toFixed(0) : '-'} ms behind the kick found, the worst `
    + `${(worst * 1000).toFixed(0)}, at most ${(bound * 1000).toFixed(0)}; the analysis heard a kick `
    + `${(delay * 1000).toFixed(0)} ms after it was played, ${delays.length} of ${played.length} found`;
  return { judged: true, ok: at.length >= 4 && wrong.length === 0 && inside === at.length && worst <= bound, said, bound, delay, worst, at };
}

module.exports = { judgeChase, PULL, AGREE };
