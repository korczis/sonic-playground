// The music-to-picture grammar every mode shares (static/js/viz-2d.js and static/js/viz-gl.js
// read it): one mapper per picture turns the frame's analysis (static/js/viz-audio.js) and the
// mode's live controls into the signals a mode draws with, so that every mode speaks the same
// visual language and none re-derives it.
//
// Its rules, in short (the research and its sources: the mapping grammar of 2026-11-23):
//   relative levels  every scalar is compared with its own last seconds, as MilkDrop does (1 is
//                    normal, below 0.7 quiet, above 1.3 loud), so a ballad and a brickwalled
//                    master both swing; `react` scales the swing only, never the resting picture.
//   envelopes        each feature has its attack and release (fast up, slower down), in seconds,
//                    independent of the frame rate.
//   colour           the palette's hue is the key on the circle of fifths (keys a fifth apart
//                    are neighbours), smoothed over seconds along the shorter arc, plus the hue
//                    control; its saturation is how clearly one key sounds, less for noise; the
//                    lightness follows the timbre's brightness; the leading note is the accent.
//   time             beat and bar give phase-locked shapes (a pulse after the beat, an
//                    anticipation before it); big events are latched for a quarter beat: the
//                    kick's (punch) strongest, the snare's (snap) about half of it, the hats a
//                    shimmer of scattered light.
//   form             a new section of the song draws a new variant of the scene, crossfaded.
//   safety           brightness rides the slow loudness; impulses move, scale and colour; the
//                    picture drawn is metered for flashes as WCAG 2.3.1 defines them (meter()
//                    below), and near three a second the music's fast swing reaching it is cut
//                    and comes back slowly; reduced motion caps motion and turns impulses into
//                    colour, with no brightness share at all.
(function () {
  'use strict';
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');

  /** One pole towards target, attack tauA and release tauR in seconds. */
  function follow(y, target, dt, tauA, tauR) {
    var tau = target > y ? tauA : tauR;
    return target + (y - target) * Math.exp(-dt / Math.max(1e-3, tau));
  }
  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
  function smoothstep(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  /** The hue (0..1) of a pitch class on the circle of fifths: C 0, G 1/12, D 2/12 ... */
  function fifths(pc) { return ((pc * 7) % 12) / 12; }
  /** a + the shorter turn towards b, by k (hues are circular). */
  function towards(a, b, k) {
    var d = ((b - a) % 1 + 1.5) % 1 - 0.5;
    return ((a + d * k) % 1 + 1) % 1;
  }
  /** A stable pseudo-random 0..1 from an integer (the variant of a section). */
  function hash(n) {
    var x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  }

  // The relative levels: [signal, attack, release, the analysis field it reads] of the fast
  // follower; the long average forgets over 4 s. The energy is the level followed slowly (the
  // analysis's own energy is already a slow average, and its average against itself read 1).
  var REL = [['bass', 0.02, 0.18, 'bass'], ['mid', 0.03, 0.25, 'mid'], ['high', 0.01, 0.12, 'high'],
    ['level', 0.05, 0.4, 'level'], ['flux', 0.03, 0.25, 'flux'], ['energy', 1, 3, 'level']];

  // ---- The flash meter (WCAG 2.3.1). ------------------------------------------------------------
  // The governor before it counted the musical events that fire an impulse and cut an impulse's
  // brightness share past two a second. The exposure, the geometry and every bright structure that
  // moves went unmetered: at 175 bpm, react 3 and density 2, 16 modes flashed more than three times
  // a second by readings of the picture itself, and 4 under reduced motion (round 2, pass 2). So
  // the picture drawn is metered as WCAG defines a flash. A renderer hands meter() a small grid of
  // its frame (RGBA bytes, read back without stalling the GPU); each cell's relative luminance is
  // a signal, and so is the mean of every field window (a 10-degree field is 341x256 CSS pixels,
  // capped at the canvas). A transition is a swing of at least 0.1 between extremes whose darker
  // state is below 0.8; a flash is a pair of opposing transitions. Two readings, each counted per
  // sliding second, the most of any window:
  //   field       the window's mean luminance as one signal (the field as a whole brightening);
  //   concurrent  a quarter of the window's cells swinging the same way within 50 ms (three frames
  //               at 60 fps, at least the frame itself), opposing such events alternating.
  // The grid is 64 cells along the longer side, 16 px cells at 1024x768 as the offline method
  // has them: on 32 cells the meter read a third of the concurrent flashes it found (garden 1.5
  // against 5 a second), so it never governed them.
  // It ports the offline method round 2 pass 2 counted recorded frames with (its scripts were not
  // kept; test/e2e/smoke.cjs reads the picture the same way and holds the meter to it). No
  // algoglyph kernel meters flashes (2026-11-25): this is a plate to offer it.
  var LIN = new Float32Array(256);
  for (var li = 0; li < 256; li++) {
    var cv = li / 255;
    LIN[li] = cv <= 0.04045 ? cv / 12.92 : Math.pow((cv + 0.055) / 1.055, 2.4);
  }
  var SWING = 0.1, DARK = 0.8, SPAN = 0.05, KEEP = 16;
  // The governor's cut anticipates the eye's lag (create() frame()): it cuts once the
  // transitions still in the second when its cut can reach the screen, and those the lag hides
  // at their own pace, come to AHEAD; a pace is read from PACE transitions or more, never from
  // one flash's two (see meter()'s onScreen()).
  var AHEAD = 5, PACE = 3;
  // The quiet reading the governor's wary return asks of a dimmed picture (create() frame()).
  var LOW = 0.08;
  // The red flash (WCAG 2.3.1's second threshold; Understanding WCAG 2.0, SC 2.3.1, note 3:
  // https://www.w3.org/TR/UNDERSTANDING-WCAG20/seizure-does-not-violate.html): "a pair of
  // opposing transitions involving a saturated red" is where, "for either or both states involved
  // in each transition, R/(R + G + B) >= 0.8, and the change in the value of (R-G-B)x320 is > 20
  // (negative values of (R-G-B)x320 are set to zero) for both transitions", R, G and B in 0-1 as
  // relative luminance has them (linear light). So a red signal is max(0, R-G-B), its swing
  // 20/320 = 0.0625, and a transition counts when either of its states is saturated red (WCAG
  // 2.2's note gives a newer test, a chromaticity change of 0.2 in CIE 1976 UCS; this is the
  // test the field and WCAG 2.0 state as a formula). Counted as the general flash is, by the
  // field and the concurrent readings, at its swing and at the governor's quiet margin: 0.4 of
  // it, where LOW is 0.8 of SWING. A gain 10% higher scales red's light by 1.1^2.2 = 1.23 only
  // before the bytes are rounded, and a red swing is a difference of R-G-B terms the curve and
  // the rounding scale apart: a search of every pair of states (R, G and B of both independent,
  // every byte, one state a saturated red at both gains; gains 0.1 to 0.909 by 0.001, 0.8 to
  // 0.909 by 0.0005) found pairs under 0.75 of the swing reading 26.5 of 20 at 1.1 times the
  // gain (232, 8, 0 against 248, 16, 64 at 0.856: 15.0, at 0.94 23.7; round 2 of a review,
  // 2026-12-10), under 0.6 of it 22.9, under 0.5 20.3, and under 0.4 at most 18.3 (159, 4, 28 at
  // 0.871), under 20. A wary return bounded at 1.05 instead held no better (0.6 of the swing read
  // 20.5): the rounding adds a swing of 7-8 of 320 whatever the factor.
  var RED = 20 / 320, RED_LOW = 0.4 * RED, SAT = 0.8;

  /** The transitions of many signals at one swing (th): per signal its direction (0 before the
   *  first swing, 1 rising with ext the peak, -1 falling with ext the trough). A red reading's
   *  signals (red) also keep whether each extreme was a saturated red (xs, los, his), and the most
   *  extreme saturated state of the phase since the last reversal (sx, if any: hx; before the
   *  first swing the most and least, sx and psx). A transition that reached th but did not count
   *  is pending (pend), with the state it left (pv, saturated ps) and that phase's saturated
   *  extreme (psx, if any: phx), and is judged again on every later frame of its phase. */
  function signals(n, th, red) {
    return { th: th, red: !!red, dir: new Int8Array(n), ext: new Float32Array(n),
      lo: new Float32Array(n).fill(9), hi: new Float32Array(n).fill(-9),
      xs: new Uint8Array(n), los: new Uint8Array(n), his: new Uint8Array(n),
      hx: new Uint8Array(n), sx: new Float32Array(n),
      pend: new Uint8Array(n), pv: new Float32Array(n), ps: new Uint8Array(n),
      phx: new Uint8Array(n), psx: new Float32Array(n) };
  }
  /** Whether a transition between states a (saturated red: as) and b (bs) counts: for light,
   *  the darker of them is below DARK; for red, either of them is a saturated red. */
  function counts(q, a, as, b, bs) {
    return q.red ? !!(as || bs) : Math.min(a, b) < DARK;
  }
  /** A transition of signal i in direction d to v (s) out of a phase whose extreme was from
   *  (saturated fs) and whose most extreme saturated state was sx (if hx): d if it counts (as
   *  counts() says, or for red from that saturated state, th or more from v), else 0 and
   *  pending. A new phase begins at v. A one-frame state that was no saturated red at the end of
   *  a saturated plateau (a pink frame after red 100, 0, 0) hid the plateau from the fall, and a
   *  red strobe so drawn read 0.5/2.5 a second (an independent review, round 2, 2026-12-10). */
  // A rise of light that does not count never will: its darker state is the valley it left (of
  // 0.8 or more), whatever the peak; so it is not left pending, and costs no frame after it.
  function judge(q, i, d, from, fs, hx, sx, v, s) {
    var c = counts(q, from, fs, v, s) || (q.red && hx && Math.abs(sx - v) >= q.th);
    q.hx[i] = s; q.sx[i] = v;
    if (c || (!q.red && d === 1)) { q.pend[i] = 0; return c ? d : 0; }
    q.pend[i] = 1; q.pv[i] = from; q.ps[i] = fs; q.phx[i] = hx; q.psx[i] = sx;
    return 0;
  }
  /** A frame v (s) of signal i within its phase of direction d (no reversal): the extreme and
   *  the saturated extreme carried, and a pending transition judged again: for light when the
   *  extreme reaches a state it counts with (a fall of light through 0.85 to 0.5); for red on
   *  any frame that is a saturated red th or more from the state left, or th or more from that
   *  phase's saturated extreme. Judged only on the frame that reached th, a crossfade frame that
   *  was no saturated red lost the rise (a red strobe read 2.5 where a hard cut read 5; round 1),
   *  and judged only on new extremes, a one-frame pink peak (140, 70, 70) over a saturated
   *  plateau (100, 0, 0) hid the whole strobe, 0/0 a second (round 2). */
  function carry(q, i, d, v, s) {
    if (d === 1 ? v > q.ext[i] : v < q.ext[i]) { q.ext[i] = v; q.xs[i] = s; }
    if (s && (!q.hx[i] || (d === 1 ? v > q.sx[i] : v < q.sx[i]))) { q.hx[i] = 1; q.sx[i] = v; }
    if (!q.pend[i]) return 0;
    var th = q.th, c = q.red
      ? ((s || q.ps[i]) && Math.abs(v - q.pv[i]) >= th) || (q.phx[i] && Math.abs(v - q.psx[i]) >= th)
      : counts(q, q.pv[i], q.ps[i], v, s);
    if (!c) return 0;
    q.pend[i] = 0;
    return d;
  }
  /** One step of signal i at value v (s: 1 where the state is a saturated red): +1 a counted
   *  rise, -1 a counted fall, 0 none (counts() says which transitions count). */
  function swing(q, i, v, s) {
    var d = q.dir[i], th = q.th, from = 0, fs = 0, hx = 0, sx = 0;
    if (d === 0) {
      if (v < q.lo[i]) { q.lo[i] = v; q.los[i] = s; }
      if (v > q.hi[i]) { q.hi[i] = v; q.his[i] = s; }
      if (s) {
        if (!q.hx[i] || v > q.sx[i]) q.sx[i] = v;
        if (!q.hx[i] || v < q.psx[i]) q.psx[i] = v;
        q.hx[i] = 1;
      }
      if (q.hi[i] - q.lo[i] < th) return 0;
      q.ext[i] = v; q.xs[i] = s; hx = q.hx[i];
      if (v >= q.hi[i]) { q.dir[i] = 1; return judge(q, i, 1, q.lo[i], q.los[i], hx, q.psx[i], v, s); }
      q.dir[i] = -1;
      return judge(q, i, -1, q.hi[i], q.his[i], hx, q.sx[i], v, s);
    }
    if (d === 1 ? v > q.ext[i] || q.ext[i] - v < th : v < q.ext[i] || v - q.ext[i] < th) {
      return carry(q, i, d, v, s);
    }
    from = q.ext[i]; fs = q.xs[i]; hx = q.hx[i]; sx = q.sx[i];
    q.dir[i] = -d; q.ext[i] = v; q.xs[i] = s;
    return judge(q, i, -d, from, fs, hx, sx, v, s);
  }

  /** The flash meter of one picture. layout() says the grid a renderer reads, feed() takes it.
   *  It reads at WCAG's swing of 0.1 (a second reading at 0.08, the margin round 2 pass 2
   *  governed on, made ordinary music trip it: see the governor in frame()). */
  function meter() {
    var gw = 0, gh = 0, fw = 0, fh = 0, need = 0, nx = 0, ny = 0, cssKey = '', last = 0, lead = 0;
    /** @type {any[]} */
    var reads = [];
    /** @type {any} */
    var S, SR, SA, lum, red, all, redV, redS, fieldL, fieldR, fieldS, anyRed = false;
    var R = {
      field: 0, concurrent: 0, n: 0, peakField: 0, peakConcurrent: 0, samples: 0, ms: 0, at: 0,
      redField: 0, redConcurrent: 0, nRed: 0, peakRedField: 0, peakRedConcurrent: 0,
      lag: 0, since: -Infinity, grid: [0, 0], window: [0, 0], need: 0, missed: 0, missAt: 0, low: 0,
      ahead: 0, aheadRed: 0,
      cover: { drawn: 0, fed: 0, gap: 0, drawnGap: 0, slots: 0 },
    };
    // The eye's coverage: the times of the frames drawn and of the frames read, newest last, so
    // the second of clock time up to the last read says how many frames it drew, how many reached
    // swing() and the longest time between two reads (a hole a flash can hide in). An eye that
    // dropped a pair whenever its readback ring was full read 12 of 35 frames a second on CI's
    // software GPU, in bursts of 8 with 440 ms between them, and a 6-7 Hz strobe read as 1.5-2
    // transitions a second, never the limit (a review of main b104b60e, 2026-12-02).
    var DR = 512, dT = new Float64Array(DR), dN = 0, fT = new Float64Array(DR), fN = 0, spanGap = 0;
    /** The frames of ring T (N written) in the second up to t; spanGap the longest interval
     *  that ends in it. */
    function span(T, N, t) {
      var n = 0, prev = -1;
      spanGap = 0;
      for (var k = 1; k <= Math.min(N, DR); k++) {
        var v = T[(N - k) % DR];
        if (v > t) continue;
        if (prev >= 0) spanGap = Math.max(spanGap, prev - v);
        if (v <= t - 1) break;
        n++; prev = v;
      }
      return n;
    }
    /** A frame drawn at t (s) that an eye will read; slots the readback ring it holds. */
    function drew(t, slots) {
      if (dN && dT[(dN - 1) % DR] >= t) return;
      dT[dN % DR] = t; dN++;
      if (slots) R.cover.slots = slots;
    }
    /** The grid for a canvas of cssW x cssH CSS pixels: 64 cells along its longer side. */
    function layout(cssW, cssH) {
      var W = Math.max(1, cssW), H = Math.max(1, cssH);
      var key = Math.round(W) + 'x' + Math.round(H);
      if (key === cssKey) return R.grid;
      cssKey = key;
      gw = W >= H ? 64 : Math.max(16, Math.round(64 * W / H));
      gh = W >= H ? Math.max(16, Math.round(64 * H / W)) : 64;
      var ew = Math.min(gw, 341 / W * gw), eh = Math.min(gh, 256 / H * gh);
      fw = clamp(Math.round(ew), 2, gw); fh = clamp(Math.round(eh), 2, gh);
      need = Math.max(1, Math.round(0.25 * ew * eh));
      nx = gw - fw + 1; ny = gh - fh + 1;
      var N = gw * gh, nw = nx * ny, ns = (gw + 1) * (gh + 1);
      S = new Float64Array(ns); SR = new Float64Array(ns); SA = new Float64Array(ns);
      lum = new Float32Array(N); red = new Float32Array(N); all = new Float32Array(N);
      redV = new Float32Array(N); redS = new Uint8Array(N);
      fieldL = new Float32Array(nw); fieldR = new Float32Array(nw); fieldS = new Uint8Array(nw);
      // Light at the swing and the quiet margin, then red at its swing and its margin.
      reads = [[SWING, 0], [LOW, 0], [RED, 1], [RED_LOW, 1]].map(function (d) {
        var th = d[0];
        return {
          red: !!d[1],
          cells: signals(N, th, d[1]), up: new Float64Array(N).fill(-9), dn: new Float64Array(N).fill(-9),
          SU: new Float64Array(ns), SD: new Float64Array(ns), fields: signals(nw, th, d[1]),
          sign: new Int8Array(nw), wT: new Float64Array(nw * KEEP).fill(-9),
          sT: new Float64Array(nw * KEEP).fill(-9),
          wAt: new Uint8Array(nw), sAt: new Uint8Array(nw),
          field: 0, concurrent: 0, ahead: 0, last: -9, ring: -9, signAt: -9, rest: false,
        };
      });
      last = 0;
      R.grid = [gw, gh]; R.window = [fw, fh]; R.need = need;
      R.field = R.concurrent = R.n = R.redField = R.redConcurrent = R.nRed = R.ahead = R.aheadRed = 0;
      return R.grid;
    }
    /** The transitions of window w within the second up to t (a ring of the last KEEP, its next
     *  slot at): counted from the newest back to the first older than that second (the ring is
     *  written in time order), so a quiet window costs one look. */
    function within(ring, w, t, at) {
      var n = 0, j = w * KEEP;
      while (n < KEEP && ring[j + (at + KEEP - 1 - n) % KEEP] > t - 1) n++;
      return n;
    }
    /** The transitions of window w a cut decided now still has in its second when it reaches the
     *  screen, lead (s) after the newest read (the eye's lag and a frame): those of the ring
     *  newer than t + lead - 1, and as many again as their own pace, (t - the oldest) / their
     *  count, puts in the lead, frames drawn that no read has reached yet. The pace is read
     *  from PACE transitions or more (a flash's two can be one frame apart), and counted to t,
     *  not to the newest, so a strobe read just before its next transition is still fast and a
     *  burst that stopped slows as it ages. */
    function onScreen(ring, w, t, at) {
      var c = within(ring, w, t + lead, at);
      if (c < PACE) return c;
      var oldest = ring[w * KEEP + (at + KEEP - c) % KEEP];
      return c + lead * c / Math.max(t - oldest, 1e-3);
    }
    function box(T, x, y) {
      var s = gw + 1;
      return T[(y + fh) * s + x + fw] - T[y * s + x + fw] - T[(y + fh) * s + x] + T[y * s + x];
    }
    /** The red signal of a state of linear mean red r and mean R + G + B a: max(0, R-G-B). */
    function redness(r, a) { return Math.max(0, 2 * r - a); }
    /** Whether that state is a saturated red: R/(R + G + B) >= 0.8 (black is not). */
    function saturated(r, a) { return a > 0 && r >= SAT * a ? 1 : 0; }
    /** One reading at time t of the frame's cells (light in lum, red in redV and redS) and
     *  fields (fieldL; fieldR and fieldS), each worked out once a frame (commit()). */
    // Each reading's cost is pruned only where its result is known. Four readings a frame cost
    // 2.5 times the two before red was read, and 'viz flashes' read 3.3-6.5 ms a frame against
    // its 3 (load 150); pruned so, 1.3-2.7 ms (load 200), and the same readings, frame by frame,
    // as unpruned ones on 6000 frames of grey, red, partial red and cool pictures (2026-12-06):
    //   no red   a red reading of a frame with no red in it (every cell's R-G-B at most 0, so
    //            every field's too, and none saturated) whose last frame had none either (each
    //            signal already at rest on 0, where a frame of 0 changes nothing: a pending
    //            transition left a state that was no saturated red, and 0 is none either) and
    //            whose last transition (of a cell, of a field, or a window's concurrent sign,
    //            which comes up to SPAN after the cell transitions that make it) is over a second
    //            old reads 0 and is skipped;
    //   no swing a reading with no cell transition in the last SPAN has no window swinging the
    //            same way (a sign of 0 changes nothing): its sums of recent swings are skipped.
    // smoke 'viz flashes' holds them to the unpruned meter frame by frame (prunedSame).
    function count(q, t) {
      if (q.red) {
        if (!anyRed && q.rest && t - Math.max(q.last, q.ring, q.signAt) > 1) {
          q.field = q.concurrent = q.ahead = 0;
          return;
        }
        q.rest = !anyRed;
      }
      var s = gw + 1, k = 0, C = q.cells, V = q.red ? redV : lum, th = C.th;
      for (k = 0; k < gw * gh; k++) {
        // Most signals of most frames only pass their extreme or stay within th of it: swing()'s
        // own first steps (carry() where it cannot count), taken here without asking it: a new
        // extreme, or a frame within th of it, each carrying a saturated extreme (sx). A pending
        // transition can count only on a frame that is a saturated red, or with a saturated
        // extreme left behind (phx), for red (its state left is never saturated: ps is 0), and
        // only on a new, darker extreme for light (a fall; a rise is never left pending): such
        // frames are asked; a pending signal that cannot count on this frame takes the step.
        var v = V[k], d = C.dir[k], e = C.ext[k], sat = q.red ? redS[k] : 0;
        var hold = C.pend[k] && (q.red ? sat || C.phx[k] : 0);
        if (d !== 0 && !hold) {
          if (d === 1 ? v > e : v < e) {
            // A darker extreme of a pending fall of light is asked.
            if (q.red || !C.pend[k]) {
              C.ext[k] = v; C.xs[k] = sat;
              if (sat) { C.hx[k] = 1; C.sx[k] = v; }
              continue;
            }
          } else if (d === 1 ? e - v < th : v - e < th) {
            if (sat && (!C.hx[k] || (d === 1 ? v > C.sx[k] : v < C.sx[k]))) { C.hx[k] = 1; C.sx[k] = v; }
            continue;
          }
        } // swing()'s first steps, inline
        var sw = swing(C, k, v, sat);
        if (sw > 0) { q.up[k] = t; q.last = t; } else if (sw < 0) { q.dn[k] = t; q.last = t; }
      }
      var swung = t - q.last <= SPAN;
      for (var y = 0; swung && y < gh; y++) {
        var ru = 0, rd = 0;
        for (var x = 0; x < gw; x++) {
          k = y * gw + x;
          ru += t - q.up[k] <= SPAN ? 1 : 0; rd += t - q.dn[k] <= SPAN ? 1 : 0;
          var o = (y + 1) * s + x + 1;
          q.SU[o] = q.SU[o - s] + ru; q.SD[o] = q.SD[o - s] + rd;
        }
      }
      var most = 0, mostS = 0, ahead = 0, F = q.fields, FV = q.red ? fieldR : fieldL;
      for (var wy = 0, w = 0; wy < ny; wy++) {
        for (var wx = 0; wx < nx; wx++, w++) {
          var fv = FV[w], fd = F.dir[w], fe = F.ext[w], fs = q.red ? fieldS[w] : 0, still = false;
          var fp = F.pend[w];
          if (fd !== 0 && !(fp && (q.red ? fs || F.phx[w] : 0))) {
            if (fd === 1 ? fv > fe : fv < fe) {
              if (q.red || !fp) {
                F.ext[w] = fv; F.xs[w] = fs; still = true;
                if (fs) { F.hx[w] = 1; F.sx[w] = fv; }
              }
            } else if (fd === 1 ? fe - fv < th : fv - fe < th) {
              still = true;
              if (fs && (!F.hx[w] || (fd === 1 ? fv > F.sx[w] : fv < F.sx[w]))) { F.hx[w] = 1; F.sx[w] = fv; }
            }
          } // swing()'s first steps, inline
          if (!still && swing(F, w, fv, fs)) {
            q.wT[w * KEEP + q.wAt[w]] = t; q.wAt[w] = (q.wAt[w] + 1) % KEEP; q.ring = t;
          }
          var sg = !swung ? 0 : box(q.SU, wx, wy) >= need ? 1 : box(q.SD, wx, wy) >= need ? -1 : 0;
          if (sg && sg !== q.sign[w]) {
            q.sign[w] = sg;
            q.sT[w * KEEP + q.sAt[w]] = t; q.sAt[w] = (q.sAt[w] + 1) % KEEP; q.signAt = t;
          }
          var cw = within(q.wT, w, t, q.wAt[w]), cs = within(q.sT, w, t, q.sAt[w]);
          most = Math.max(most, cw); mostS = Math.max(mostS, cs);
          if (cw >= PACE) ahead = Math.max(ahead, onScreen(q.wT, w, t, q.wAt[w]));
          if (cs >= PACE) ahead = Math.max(ahead, onScreen(q.sT, w, t, q.sAt[w]));
        }
      }
      q.field = most; q.concurrent = mostS; q.ahead = ahead;
    }
    /** One frame drawn at time t (s), as sRGB-encoded RGBA bytes, rows in either order: `cell` x
     *  `cell` pixels a cell (each pixel made linear, then averaged: a box filter of light, as
     *  eye() below draws a cell), from column x0 of an image `stride` pixels wide (two frames
     *  side by side); by default the grid alone. */
    function feed(px, t, x0, stride, cell) {
      var from = x0 || 0, wide = stride || gw, c = cell || 1, cc = c * c;
      // A frame smaller than the grid is refused, never read past its end (a 32x24 frame fed to
      // the 64x48 grid left two thirds of it NaN, and the field reading never counted).
      if (!gw || t <= last || px.length < ((gh * c - 1) * wide + from + gw * c) * 4) return;
      for (var y = 0, k = 0; y < gh; y++) {
        for (var x = 0; x < gw; x++, k++) {
          var r = 0, g = 0, b = 0;
          for (var yy = y * c; yy < y * c + c; yy++) {
            for (var i = (yy * wide + from + x * c) * 4, e = i + c * 4; i < e; i += 4) {
              r += LIN[px[i]]; g += LIN[px[i + 1]]; b += LIN[px[i + 2]];
            }
          }
          lum[k] = (0.2126 * r + 0.7152 * g + 0.0722 * b) / cc;
          red[k] = r / cc; all[k] = (r + g + b) / cc;
        }
      }
      commit(t);
    }
    /** The first source pixel of each of n cells along a side of size pixels (cell c covers
     *  floor(c * size / n) up to the next cell's first): the partition eye()'s pass reads. */
    function starts(n, size) {
      var a = new Int32Array(n + 1);
      for (var c = 0; c <= n; c++) a[c] = Math.floor(c * size / n);
      return a;
    }
    /** One whole frame of W x H sRGB-encoded RGBA bytes drawn at time t (rows in either order),
     *  read at its own pixels: each made linear, every pixel of a cell averaged, the cells
     *  partitioned as eye() partitions them. The reading of a picture no WebGL 2 can shrink. */
    function feedImage(px, t, W, H) {
      if (!gw || t <= last || px.length < W * H * 4) return;
      var ax = starts(gw, W), ay = starts(gh, H);
      for (var y = 0, k = 0; y < gh; y++) {
        for (var x = 0; x < gw; x++, k++) {
          var r = 0, g = 0, b = 0, n = 0;
          for (var yy = ay[y]; yy < Math.max(ay[y + 1], ay[y] + 1); yy++) {
            var e = (yy * W + Math.max(ax[x + 1], ax[x] + 1)) * 4;
            for (var i = (yy * W + ax[x]) * 4; i < e; i += 4, n++) {
              r += LIN[px[i]]; g += LIN[px[i + 1]]; b += LIN[px[i + 2]];
            }
          }
          lum[k] = (0.2126 * r + 0.7152 * g + 0.0722 * b) / n;
          red[k] = r / n; all[k] = (r + g + b) / n;
        }
      }
      commit(t);
    }
    /** The frame in lum, read at time t: its signals stepped and the reading updated. */
    function commit(t) {
      var s = gw + 1;
      // The time a cut decided on this read takes to reach the screen: the eye's lag (the older
      // frame of its pair, so a frame more than the newest) and the frame the governor draws it on.
      lead = R.lag + (last > 0 ? t - last : 0);
      last = t; anyRed = false;
      for (var y = 0, k = 0; y < gh; y++) {
        var row = 0, rowR = 0, rowA = 0;
        for (var x = 0; x < gw; x++, k++) {
          row += lum[k]; rowR += red[k]; rowA += all[k];
          var o = (y + 1) * s + x + 1, up = y * s + x + 1;
          S[o] = S[up] + row; SR[o] = SR[up] + rowR; SA[o] = SA[up] + rowA;
          redV[k] = redness(red[k], all[k]); redS[k] = saturated(red[k], all[k]);
          if (redV[k] > 0) anyRed = true;
        }
      }
      var area = fw * fh;
      for (var wy = 0, w = 0; wy < ny; wy++) {
        for (var wx = 0; wx < nx; wx++, w++) {
          var fr = box(SR, wx, wy) / area, fa = box(SA, wx, wy) / area;
          fieldL[w] = box(S, wx, wy) / area; fieldR[w] = redness(fr, fa); fieldS[w] = saturated(fr, fa);
        }
      }
      reads.forEach(function (q) { count(q, t); });
      var most = reads.map(function (q) { return Math.max(q.field, q.concurrent); });
      R.field = reads[0].field / 2; R.concurrent = reads[0].concurrent / 2;
      R.redField = reads[2].field / 2; R.redConcurrent = reads[2].concurrent / 2;
      // n and low, which the governor reads, are the most transitions of light or of red.
      R.nRed = most[2];
      R.n = Math.max(most[0], most[2]);
      R.low = Math.max(most[1], most[3]);
      // ahead and aheadRed, which the governor cuts on: the transitions it will see on screen.
      R.aheadRed = reads[2].ahead;
      R.ahead = Math.max(reads[0].ahead, R.aheadRed);
      R.peakField = Math.max(R.peakField, R.field);
      R.peakConcurrent = Math.max(R.peakConcurrent, R.concurrent);
      R.peakRedField = Math.max(R.peakRedField, R.redField);
      R.peakRedConcurrent = Math.max(R.peakRedConcurrent, R.redConcurrent);
      R.samples += 1; R.at = t;
      drew(t, 0);
      fT[fN % DR] = t; fN++;
      var E = R.cover;
      E.fed = span(fT, fN, t); E.gap = spanGap;
      E.drawn = span(dT, dN, t); E.drawnGap = spanGap;
    }
    return {
      layout: layout, feed: feed, feedImage: feedImage, reading: R, drew: drew,
      /** A frame drawn at t that the eye could not read (its readback ring full at its cap): it
       *  counts as drawn and never fed, and the governor reads it as at the limit. */
      miss: function (/** @type {number} */ t) {
        R.missed += 1; R.missAt = Math.max(R.missAt, t);
      },
      /** A read of the frame drawn at t reached the meter at now (s): its lateness is the eye's
       *  pipeline depth, which the governor allows before it calls the meter blind. It rises at
       *  once and eases down over a few reads, at most 1 s; a read of a frame drawn before the
       *  picture was last watched afresh (fences collected after a hidden tab or an off-screen
       *  spell report the whole time away) counts for nothing: allowed, 300 s of it disabled the
       *  blind reading for minutes (a review, 2026-12-01). */
      late: function (/** @type {number} */ now, /** @type {number} */ t) {
        if (t < R.since) return;
        var s = Math.min(1, now - t);
        R.lag = s > R.lag ? s : R.lag + (s - R.lag) * 0.2;
      },
      /** The picture is watched afresh from time t: no lateness allowed yet. */
      watch: function (/** @type {number} */ t) { R.since = t; R.lag = 0; },
      /** A reader's cost of one sample in ms (the read back and feed()), averaged. */
      cost: function (/** @type {number} */ ms) { R.ms = R.ms ? R.ms * 0.95 + ms * 0.05 : ms; },
      /** Forgets the peaks (a test reads the most since it last asked). */
      reset: function () { R.peakField = R.peakConcurrent = R.peakRedField = R.peakRedConcurrent = 0; },
      /** Forgets every signal and transition: the next layout() lays the grid out afresh, and
       *  the frame after it is the first of a new picture. */
      restart: function () { cssKey = ''; },
    };
  }

  // The governor's gains of the last frames, 1 s and more at 240 fps.
  var GAINS = 512;
  // The least gain the governor dims a picture to: 0.35 encoded is 0.0999 in light, under WCAG's
  // swing of 0.1 for white on black. Pure red on black at 0.35 is still 0.0999 x 320 = 32 of
  // (R-G-B)x320, over the red flash's 20, so a red flash at the limit dims to 0.27 (0.0593 in
  // light, 19 of 20) and the floor stays there while the governor is wary.
  var GAIN_FLOOR = 0.35, RED_FLOOR = 0.27;
  function create() {
    var st = {
      fast: /** @type {Record<string, number>} */ ({}), long: /** @type {Record<string, number>} */ ({}),
      hue: -1, accent: 0, sat: 0.5, light: 0.5, exposure: 0.4, flat: 0, roll: 0.5, width: 0, pan: 0,
      dyn: 0, punch: 0, latched: -10, snap: 0, snapAt: -10, shimmer: 0, shimAt: -10,
      section: -1, variant: 0, prevVariant: 0,
      glints: /** @type {number[]} */ ([]), shimGain: 1, rate: 1, lastPunch: 0,
      heard: 0, silent: 0, peak: 0, depth: 1, shown: 0.4, easing: false, gain: 1, cutFor: 0, low: 0, share: 1,
      floor: GAIN_FLOOR, watch: -1, drawnAt: -1, blind: false, wary: 0, missSeen: 0, unseenAt: -1,
      waryBlind: false,
      gains: new Float32Array(GAINS), gainT: new Float64Array(GAINS), gainN: 0,
      bands: /** @type {Float32Array | null} */ (null),
    };
    var gauge = meter();
    /** The gain the frame drawn at t was dimmed by (the newest drawn at or before it). */
    function gainAt(/** @type {number} */ t) {
      for (var k = 1; k <= Math.min(st.gainN, GAINS); k++) {
        var j = (st.gainN - k) % GAINS;
        if (st.gainT[j] <= t) return st.gains[j];
      }
      return st.gainN ? st.gains[(st.gainN - Math.min(st.gainN, GAINS)) % GAINS] : st.gain;
    }
    REL.forEach(function (r) { st.fast[r[0]] = 0; st.long[r[0]] = 0; });
    /** @type {SonicVizMap} */
    var M = {
      bass: 1, mid: 1, high: 1, level: 1, flux: 1, energy: 1,
      drive: { bass: 0, mid: 0, high: 0, level: 0, flux: 0, energy: 0 },
      hue: 0, sat: 0.5, light: 0.5, accent: 0, exposure: 0.4,
      rough: 0, halo: 0.5, pan: 0, spread: 0, contrast: 0,
      rate: 1, pulse: 0, pre: 0, barPulse: 0, punch: 0, snap: 0, shimmer: 0,
      variant: 0, prevVariant: 0, morph: 1, flashGain: 1, motion: 1, reduced: false, gain: 1,
    };

    /**
     * The frame's signals for one picture.
     * @param {SonicVizAnalysis} a @param {Record<string, number>} p the live controls
     * @returns {SonicVizMap}
     */
    function frame(a, p) {
      var dt = a.dt || 1 / 60;
      var react = p.react === undefined ? 1 : p.react;
      var calm = !!(reduced && reduced.matches);
      if (calm) react = Math.min(react, 0.5);
      var longK = 1 - Math.exp(-dt / 4);
      // The first 4 s of sound (again after 2 s of silence) warm the long averages up: they never
      // sit below the fast ones there. Seeded from the first frame, a quiet opening read 2-3 times
      // its normal for 10-20 s, so the picture drove hardest while the music was quietest
      // (measured on recordings, 2026-11-24).
      if ((a.level || 0) < 0.02) { st.silent += dt; if (st.silent > 2) st.heard = 0; }
      else { st.silent = 0; st.heard += dt; }
      var warm = st.heard < 4;
      // The flash governor, on the meter's reading of the picture (WCAG's: swings of 0.1, the
      // most transitions in the last second of any field by either reading; six are three
      // flashes, the limit). Graded and early, as the count of events before it was:
      //   share  the impulses' share of brightness: full below half the limit (three transitions),
      //          easing to 0.2 at the limit, within 50 ms down and over 0.6 s back up;
      //   depth  a backstop at the limit (six, or five while held): the music's whole fast swing
      //          falls to 0 within 0.1 s and comes back over 2 s once four or fewer remain;
      //   gain   what still flashes after that cut is dimmed, to 0.35 at the least.
      // Round 2 pass 2 cut the depth at five transitions of 0.08, a margin: on ordinary music
      // (124 bpm, a kick on every beat and a snare on two and four, react 1) it held 9 of 15 WebGL
      // modes, and with their swing their motion and light (tidal 0.023 a cell against 0.070 on
      // main, ripple's median luminance 0.034 against 0.275). Cut only at the limit, the meter's
      // lag let the impulses past it at 175 bpm, react 3 and density 2 (tidal and starlane six
      // flashes a second, choir five; 2026-11-29): the share takes them back before it. The cut
      // is the fall of the flash already under way, never a new one, and the slow return
      // brightens a field by 0.1 in far more than the 167 ms that three flashes a second leave a
      // swing. The depth scales every fast term that moves or lights the picture: the levels
      // against their last seconds, the beat's shapes, the impulses and their brightness share,
      // the onset envelopes, the waveform and the spectrum the modes read (picture() below), and
      // the react control and the pace they see (static/js/visualizer.js).
      // Blind is closed (a review of the linear eye, 2026-12-01): a meter laid out for a picture
      // drawn but fed nothing for 0.25 s past its eye's own lag (a lost WebGL context, an eye
      // that could not be built) reads the limit, so the depth falls and the gain dims as for a
      // picture at the limit, until reads come again.
      var G = gauge.reading, n = G.n, missed = false;
      if (G.grid[0] && typeof a.t === 'number') {
        // A picture that was not drawing for a second (off screen, a hidden tab) is watched afresh.
        if (st.watch < 0 || a.t - st.drawnAt > 1) { st.watch = a.t; gauge.watch(a.t); }
        st.drawnAt = a.t;
        st.blind = a.t - Math.max(G.at, st.watch) > 0.25 + G.lag;
        // Blind cuts at once: the depth to 0 and the gain to the red floor, 0.27 (0.27 encoded is
        // 0.0593 in light, under WCAG's swing of 0.1 and, for pure red on black, 19 of the red
        // flash's 20): an unseen picture's red is unknown, and at 0.35 pure red still reads 32 of
        // 20 (an independent review, 2026-12-10). For a mode's own clock flashes too, which the
        // depth does not reach; waited for as a picture at the limit is, the gain took 2.1 s.
        // A spell of 0.25 s past the lag reads blind too (a hitch, or a picture's first reads late),
        // and its gain comes back the wary way (below). The cost, one blind spell at a picture's
        // start at 30 fps in a closed-loop simulation of 20 s (an independent review, 2026-12-15):
        // a still grey settles in 7.3-9.2 s, its gain under 0.5 for 15-22% of the time; a white
        // flash once or twice a second in 14.9-15.5 s, under 0.5 for 58-61%. Not wary of the spell
        // (before 2026-12-15), each settled in 4.9-5.3 s, under 0.5 for 8-9%. With reads held
        // 0-0.2 s and gaps of 0.1 s no spell reads blind, and nothing changes. Accepted, as the
        // price of failing closed: a shorter hold (wary 1.5 s past the spell) let a 4 Hz red strobe
        // dimmed under the red margin draw 28.4-35.0 of the red flash's 20.
        // A frame the eye drew and could not read (its readback ring full at its cap) is a
        // frame unseen: it reads as at the limit and cuts as blind does (rule viz-flash-safe).
        missed = G.missAt > st.missSeen;
        st.missSeen = G.missAt;
        if (st.blind || missed) {
          n = 6; st.depth = 0; st.floor = RED_FLOOR; st.gain = Math.min(st.gain, RED_FLOOR);
        }
      }
      var near = clamp((n - 3) / 3, 0, 1);
      st.share = follow(st.share, 1 - 0.8 * near, dt, 0.6, 0.05);
      if (n >= 6 || (n >= 5 && st.depth < 1)) st.depth = Math.max(0, st.depth - dt / 0.1);
      else if (n <= 4) st.depth = Math.min(1, st.depth + dt / 2);
      // What still flashes once the depth is down is the mode's own light and motion (choir's
      // cloud, chrome's highlights, tidal's terrain): there the output gain dims the whole
      // picture, 0.6 a second at most (a swing of 0.1 in 167 ms), to 0.35 at the least, and
      // comes back at 0.15 a second. Dimmed only once the depth was at 0, choir and chrome
      // still flashed 4 and 3.5 times a second (the depth came back between the cuts).
      // "Still" is a transition counted after the cut (the count rose above its least since), or
      // six within a second that lies wholly after it: dimmed on the count alone, the second of
      // transitions that made the cut dimmed every governed picture, and prism, which only
      // flashed until its swing was cut, was darker when loud than when quiet (0.08-0.16 against
      // 0.05-0.10 of median luminance; 0.24-0.42 against 0.09-0.12 on main, 2026-11-29).
      if (st.depth < 0.5) {
        st.low = st.cutFor > 0 ? Math.min(st.low, n) : n;
        st.cutFor += dt;
      } else st.cutFor = 0;
      var still = st.cutFor > 0 && n >= 6 && (n > st.low || st.cutFor > 1);
      // At the limit the gain is cut at once, as blind cuts it: waited for until the depth's cut
      // proved not enough (`still`, 0.75 s) and then lowered at 0.6 a second, a strobe the eye
      // saw was safe only after 1.85 s, and about five full flashes a second got through at its
      // onset and after every change of mode (a review, 2026-12-01).
      // Wary (below), the cut comes a transition earlier: a strobe going on through a change of
      // mode reached the next picture at full gain, and at a capped 30 fps, the eye's reads a
      // frame or two behind, 3.5 flashes got through in its first second.
      // And it anticipates the eye: a cut reaches the screen the eye's lag and a frame after the
      // read it is decided on, and the frames drawn meanwhile flash on at full gain. A strobe of
      // five flashes a second was cut at six transitions read, a frame or two late, and the canvas
      // read 3.5 flashes in its first second at 44, 35 and 30 fps (smoke 'viz flashes',
      // 2026-12-14): the frames the lag hid held a seventh transition, or the cut itself fell
      // from the white it had let on. So the gain is cut too where the transitions that will be
      // on screen when the cut lands, those read and those the lag hides at their pace
      // (`ahead`), come to five: with the fall the cut may make, six, three flashes.
      // Cut ahead, the count read never reaches the limit, so the depth, which falls only while
      // it does, stayed at 1: a red strobe was dimmed to the red floor with its swing whole
      // (smoke 'viz flashes', depth 1.00 where the cut at the limit left 0.00, 2026-12-15). Ahead
      // of the limit the depth falls to 0 at once, as blind's does: the gain is cut in the same
      // frame, to 0.35 at the most, so its fall is under WCAG's swing and never a flash.
      var limit = st.wary > 0 ? 5 : 6;
      if (G.ahead >= AHEAD) st.depth = 0;
      if ((n >= limit || G.ahead >= AHEAD) && st.gain > GAIN_FLOOR) { st.gain = GAIN_FLOOR; still = true; }
      // A red flash at the limit cuts to the red floor, which holds while the governor is wary.
      if (G.nRed >= limit || G.aheadRed >= AHEAD) {
        st.floor = RED_FLOOR;
        if (st.gain > RED_FLOOR) { st.gain = RED_FLOOR; still = true; }
      }
      // Wary for 10 s after a picture flashed at the limit: its gain comes back only after a
      // second with no transition at all, and the first two transitions on the way back dim it
      // again. Coming back as soon as four or fewer remained, a strobing picture dimmed to 0.35
      // climbed straight back over WCAG's swing and the canvas read 4 flashes a second at a gain
      // of 0.35-0.4 (liquid with a 5 Hz strobe, 2026-12-01). A change of mode keeps it.
      // Wary, the gain returns through a late meter (CI's software GPU reads a frame 0.67 s after
      // it was drawn) only as far as the meter has seen: a strobe dimmed under WCAG's swing reads
      // nothing at 0.1, so a second later the gain came back, crossed the swing, and flashed 4
      // times in the second the meter took to learn it (a 6.5 Hz strobe, 2026-12-03). So, wary:
      // the picture is still held while its dimmed frames swing 0.08 or more six times a second
      // (the swing it would have 10% brighter, 0.08 x 1.1^2.2 = 0.098), the gain returns only
      // after a second with no such swing, and to at most 1.1 times the gain of the newest frame
      // the meter has read. With a meter a frame behind that bound is never reached.
      // A picture the meter could not see (blind, or a frame it could not read) reads as at the
      // limit here too, and so does every frame until the meter has read past the last frame
      // drawn unseen: the governor is wary of it, as of a picture read at the limit, and its gain
      // returns the wary way. Not wary, a blind cut came back at 0.15 a second as soon as reads
      // resumed with four or fewer transitions of 0.1, which frames dimmed under that swing always
      // read: a red strobe cut blind at its start (the eye's first reads late, its lag not yet
      // learned) drew 40.8 and 44.3 of the red flash's 20 before the red cut came (Pages runs
      // 49520625465 and 49580270564). Traced at 33 fps with every read held 0.3 s, its gain
      // climbed from the red floor to 0.48 in 2.2 s while its dimmed frames swung at the margin
      // 3-10 times a second, and the canvas drew 37.4 (2026-12-15).
      if (st.blind || missed) st.unseenAt = a.t || 0;
      var unseen = st.blind || missed || G.at < st.unseenAt;
      var low = unseen ? 6 : G.low;
      if (still || unseen || (st.wary > 0 && low >= 6)) st.wary = 10;
      else st.wary = Math.max(0, st.wary - dt);
      if (st.wary <= 0) st.floor = GAIN_FLOOR;
      // Wary of an unseen spell alone, no read at the limit since: that hold is part of the blind
      // cut, and the governor share leaves it out as it leaves out the cut (the owner,
      // owner-answers-2026-12-15). A read at the limit (a cut, or the wary margin six times a
      // second) makes the hold the picture's own again, and the hold ends with wary. Only the
      // share reads this; no cut, floor or return does.
      if (unseen) st.waryBlind = true;
      else if (still || low >= 6 || st.wary <= 0) st.waryBlind = false;
      var again = st.wary > 0 && st.gain < 1 && n >= 2;
      // Down to the floor, never up to it (a picture held at the red floor stays there).
      if (still || again) st.gain = Math.min(st.gain, Math.max(st.floor, st.gain - 0.6 * dt));
      else if (st.wary > 0 ? low <= 0 : n <= 4) {
        st.gain = Math.max(st.gain, Math.min(1, st.gain + 0.15 * dt, st.wary > 0 ? 1.1 * gainAt(G.at) : 1));
      }
      st.gains[st.gainN % GAINS] = st.gain; st.gainT[st.gainN % GAINS] = a.t || 0; st.gainN++;
      M.gain = st.gain;
      var D = st.depth;
      REL.forEach(function (r) {
        var k = r[0];
        var x = /** @type {number} */ (a[/** @type {'bass'} */ (r[3])]) || 0;
        st.fast[k] = follow(st.fast[k], x, dt, r[1], r[2]);
        st.long[k] = st.long[k] > 0 ? st.long[k] + (x - st.long[k]) * longK : x;
        if (warm) st.long[k] = Math.max(st.long[k], st.fast[k]);
        var rel = 1 + (st.fast[k] / Math.max(0.02, st.long[k]) - 1) * D;
        M[/** @type {'bass'} */ (k)] = clamp(rel, 0, 3);
        M.drive[/** @type {'bass'} */ (k)] = clamp((rel - 1) * react, -1, 2);
      });

      // Colour: the key's root on the circle of fifths gives the hue (the analysis holds a key for
      // seconds; the chroma's own vector wandered 1-4 turns a minute), the chroma's vector how
      // clearly one key sounds; without a key (the clock, silence, drums) the hue rests.
      var cx = 0, cy = 0, sum = 0;
      var chroma = a.chroma || [];
      for (var i = 0; i < chroma.length; i++) {
        var w = chroma[i] * chroma[i];
        var ang = fifths(i) * Math.PI * 2;
        cx += w * Math.cos(ang); cy += w * Math.sin(ang); sum += w;
      }
      var clarity = sum > 1e-3 ? Math.sqrt(cx * cx + cy * cy) / sum : 0;
      var keyHue = a.keyStrength > 0.3 ? fifths(a.key || 0) : -1;
      if (st.hue < 0) st.hue = keyHue >= 0 ? keyHue : 0;
      else if (keyHue >= 0) st.hue = towards(st.hue, keyHue, 1 - Math.exp(-dt / 3));
      if (chroma.length && a.keyStrength > 0.2) st.accent = towards(st.accent, fifths(a.pitch || 0), 1 - Math.exp(-dt / 0.6));
      // Minor keys and noise are less saturated; a clear key in tune is fully so.
      var satTarget = clamp(0.45 + 0.55 * clarity - (a.minor ? 0.12 : 0) - 0.35 * Math.sqrt(a.flatness || 0), 0.15, 1);
      st.sat = follow(st.sat, satTarget, dt, 0.4, 1.2);
      st.light = follow(st.light, clamp(a.centroid || 0, 0, 1), dt, 0.1, 0.5);
      // Brightness rides the slow loudness only (impulses never flash the whole screen), read
      // against the song's own recent peak: at the peak 1, 18 dB under it 0.4 (a brickwalled
      // master's 8 dB break moved an absolute exposure from 1.00 to 0.90 only). The peak falls
      // 0.4 dB a second, so a quieter song comes up to its own full light within a minute or so.
      var loud = clamp((a.loudness === undefined ? a.level : a.loudness) || 0, 0, 1);
      st.peak = Math.max(loud, st.peak - dt * 0.4 / 54);
      // For its first 30 s a song is held against a loud master's level (-10 LUFS), not against its
      // own first sound: seeded from it, a quiet intro read as its own peak and lit at 0.84.
      if (st.heard < 30) st.peak = Math.max(st.peak, 44 / 54);
      var expo = clamp(1 - (st.peak - loud) / (18 / 54), 0.4, 1) * clamp(loud / 0.08, 0, 1);
      st.exposure = follow(st.exposure, expo, dt, 0.05, 0.4);
      st.flat = follow(st.flat, Math.sqrt(clamp(a.flatness || 0, 0, 1)), dt, 0.15, 0.6);
      st.roll = follow(st.roll, clamp(a.rolloff === undefined ? a.centroid : a.rolloff, 0, 1), dt, 0.1, 0.5);
      st.width = follow(st.width, clamp(a.width || 0, 0, 1), dt, 0.2, 0.8);
      st.pan = follow(st.pan, clamp(a.balance || 0, -1, 1) * 0.25, dt, 0.1, 0.4);
      st.dyn = follow(st.dyn, clamp(a.dynamics || 0, 0, 1), dt, 0.5, 2);
      var hueParam = (p.hue || 0) / 360;
      // A new section turns the palette by up to 30 degrees, crossfaded with the scene.
      var turn = ((st.prevVariant - 0.5) + (st.variant - st.prevVariant) * (1 - clamp(a.change || 0, 0, 1))) * 2 / 12;
      M.hue = ((st.hue + hueParam + turn) % 1 + 1) % 1;
      M.accent = ((st.accent + hueParam) % 1 + 1) % 1;
      M.sat = st.sat;
      M.light = st.light;
      // Governed, the exposure moves at most 0.6 a second (0.1 in 167 ms), and so it goes on
      // after the governor lets go until it has caught up (released at once, it snapped back by
      // as much as it had been held, in one frame).
      var lag = st.exposure - st.shown;
      if (D < 1) st.easing = true;
      else if (Math.abs(lag) <= 0.6 * dt) st.easing = false;
      st.shown = st.easing ? st.shown + clamp(lag, -0.6 * dt, 0.6 * dt) : st.exposure;
      M.exposure = st.shown;
      M.rough = st.flat;
      M.halo = st.roll;
      M.spread = st.width;
      M.pan = calm ? 0 : st.pan;
      M.contrast = st.dyn;

      // Time: the tempo sets the pace (120 bpm is 1), eased over 2 s; beat and bar give
      // phase-locked shapes. The estimate can jump between metrical relatives (techno read 125,
      // 166, 66 and 79 bpm within six seconds), and a pace that followed it at once sped and
      // slowed the travel of every mode in a steady drop: fold's and moire's motion stopped
      // following the loudness (r +0.71 and +0.50 before the analysis changes of 6487bee3, +0.38
      // and +0.19 after, techno from 12 s; round 2's bisect).
      st.rate = follow(st.rate, clamp((a.bpm || 120) / 120, 0.6, 1.6), dt, 2, 2);
      M.rate = st.rate;
      var phase = a.phase || 0;
      M.pulse = Math.exp(-6 * phase) * D;
      M.pre = smoothstep(0.85, 1, phase) * D;
      M.barPulse = Math.exp(-4 * (a.bar || 0)) * D;
      // A big event fires on the kick or the beat, whichever comes first, latched for a quarter
      // beat; louder for punchy (dynamic) music than for a compressed master.
      var beatLen = 60 / (a.bpm || 120);
      if ((a.beat || a.kick > 0.95) && a.t - st.latched > beatLen / 4) {
        st.latched = a.t;
        st.punch = 0.6 + 0.4 * st.dyn;
      }
      st.punch *= Math.exp(-dt / 0.15);
      M.punch = st.punch * (calm ? 0.35 : 1) * D;
      // The snare (or a clap) is the beat's second voice: an impulse of its own, about half a
      // kick's and shorter, latched for a quarter beat too. Within 60 ms of a big event it is the
      // kick's own attack heard in the snare's range (a kick tripped it 72 times in 100), and the
      // kick has spoken already. While only the kick fired an impulse, no mode drew a snare: the
      // motion 0-150 ms after one was 0.67-1.14 of the motion after it (round 2, pass 1).
      if (a.snare > 0.95 && a.t - st.snapAt > beatLen / 4 && a.t - st.latched > 0.06) {
        st.snapAt = a.t;
        st.snap = 0.45 + 0.2 * st.dyn;
      }
      st.snap *= Math.exp(-dt / 0.1);
      M.snap = st.snap * (calm ? 0.35 : 1) * D;
      // The hats shimmer: a short glint on every hat onset, as strong as the treble is against its
      // last seconds. Hats come four to eight a second, too often for flashes: a mode draws the
      // shimmer on a sparse subset only (twinkles, glints, grain), never the whole screen, scales
      // whatever brightness it adds by the flash gain, and the hats have a rate governor of their
      // own: past three glints within a second, the shimmer falls to 0.3 at once and comes back
      // over 0.6 s.
      if (a.hat > 0.95 && a.t - st.shimAt > 0.05) {
        st.shimAt = a.t;
        st.shimmer = 0.7 + 0.3 * clamp(M.drive.high, 0, 1);
        st.glints.push(a.t);
      }
      while (st.glints.length && a.t - st.glints[0] > 0.98) st.glints.shift();
      st.shimGain = follow(st.shimGain, st.glints.length > 3 ? 0.3 : 1, dt, 0.6, 0.05);
      st.shimmer *= Math.exp(-dt / 0.07);
      M.shimmer = st.shimmer * st.shimGain * (calm ? 0.35 : 1) * D;
      // An impulse's share of brightness: the governor's share and depth, and none under reduced
      // motion (at 0.2 chrome, tidal, tower and pocket still flashed more than three times a
      // second). Above react 1 the control raises an impulse's drive (its motion, the kick's
      // envelope the modes read), not its light: the share falls as react rises, so the light a
      // kick adds stays what it is at react 1.
      M.flashGain = calm ? 0 : Math.min(D, st.share) / Math.max(1, react);

      // Form: a new section draws a new variant, crossfaded by the change envelope.
      var section = a.section || 0;
      if (section !== st.section) {
        st.prevVariant = st.section < 0 ? hash(section) : st.variant;
        st.variant = hash(section);
        st.section = section;
      }
      M.variant = st.variant;
      M.prevVariant = st.prevVariant;
      M.morph = 1 - clamp(a.change || 0, 0, 1);
      M.motion = calm ? 0.35 : 1;
      M.reduced = calm;
      return M;
    }
    // The analysis as the modes see it: while governed, the onset envelopes and the waveform
    // scaled by the depth and the spectrum smoothed over up to 1.5 s (a kick's bars and terrain
    // lit whole fields on every beat; smoothed over 0.3 s, tidal's terrain still flashed 4.5
    // times a second); ungoverned, the analysis itself. One copy, reused.
    var shown = /** @type {Record<string, any>} */ ({});
    var wave = new Float32Array(0);
    /** @param {SonicVizAnalysis} a @returns {SonicVizAnalysis} */
    function picture(a) {
      var D = st.depth, b = a.bands;
      if (!st.bands || st.bands.length !== b.length) st.bands = new Float32Array(b);
      var held = (1 - D) * (1 - D);
      var k = 1 - Math.exp(-(a.dt || 1 / 60) / Math.max(1e-3, 1.5 * held));
      for (var i = 0; i < b.length; i++) st.bands[i] += (b[i] - st.bands[i]) * k;
      if (D >= 1) return a;
      for (var key in a) shown[key] = /** @type {Record<string, any>} */ (a)[key];
      shown.kick = a.kick * D; shown.snare = a.snare * D; shown.hat = a.hat * D;
      shown.beat = a.beat && D > 0.5;
      shown.bands = st.bands;
      if (wave.length !== a.wave.length) wave = new Float32Array(a.wave.length);
      for (var j = 0; j < wave.length; j++) wave[j] = a.wave[j] * D;
      shown.wave = wave;
      return /** @type {SonicVizAnalysis} */ (/** @type {unknown} */ (shown));
    }
    return {
      frame: frame, map: M, picture: picture, meter: gauge,
      depth: function () { return st.depth; },
      /** Whether the meter is blind (no read for longer than its eye's lag allows). */
      blind: function () { return st.blind; },
      /** Whether the governor is wary of an unseen spell alone (part of the blind cut). */
      waryBlind: function () { return st.waryBlind; },
      /** A new picture (a mode change): metered afresh, and the governor lets go of the last one
       *  (its depth and gain were the old picture's flashes). */
      restart: function () {
        gauge.restart();
        // A blind picture keeps its cut through a change of mode (the auto-cycle's too) until
        // reads come again.
        if (st.blind) return;
        // wary (a picture flashed at the limit within the last 10 s) is kept: the next picture
        // starts at full gain and is cut at once if it reaches the limit too.
        st.depth = 1; st.gain = 1; st.cutFor = 0; st.share = 1; st.watch = -1;
      },
    };
  }

  // ---- The meter's eye (WebGL 2): the frame shrunk to the grid in linear light. ---------------
  // WCAG's relative luminance is of light, not of encoded bytes: a cell a quarter covered by white
  // is 0.25 of it. Shrunk by the GPU (a linear blit, mipmaps) or by a 2D canvas, the encoded bytes
  // were averaged and only the average made linear, and that cell read 0.051: sparse bright detail
  // (a laser's line, a star, a glint) read a fifth of its light (an independent review,
  // 2026-12-01). So the source frame is copied whole (a blit of the drawing buffer, or a texture
  // upload of a 2D canvas), and one pass draws each cell of the grid as the mean of every source
  // pixel it covers, each made linear first, into an sRGB target: the GPU encodes the mean as it
  // writes it, the meter decodes it exactly (LIN), and no buffer of any size skips a pixel (a
  // 16x-grid mip chain of a canvas over 2048 px wide blitted its pixels with gaps). Two frames go
  // side by side into one target, read into a pixel-pack buffer behind a fence every second
  // frame and fed a frame or two later: a synchronous readPixels stalls the GPU and logs "GPU stall
  // due to ReadPixels" (console-clean-by-construction). Four buffers, each given new storage
  // before it is written again: written again as it was, Chrome warns "READ-usage buffer was
  // written, then fenced, but written again before being read back" (probed on Metal, 2026-11-25).
  var EYE_VS = '#version 300 es\nvoid main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), '
    + 'float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }';
  var EYE_FS = [
    '#version 300 es',
    'precision highp float; precision highp int;',
    'uniform sampler2D uSrc; uniform ivec2 uGrid; uniform ivec2 uSize; uniform int uX0, uFlip;',
    'out vec4 o;',
    'vec3 lin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }',
    'void main() {',
    '  ivec2 cell = ivec2(gl_FragCoord.xy) - ivec2(uX0, 0);',
    '  ivec2 a = cell * uSize / uGrid, b = max((cell + 1) * uSize / uGrid, a + 1);',
    // Rows partitioned from the image's top, as a 2D canvas's and the CPU reads are: a drawing
    // buffer's rows run bottom up (uFlip), its cells counted from its last row.
    '  if (uFlip == 1) {',
    '    int r = uGrid.y - 1 - cell.y, top = r * uSize.y / uGrid.y;',
    '    int bot = max((r + 1) * uSize.y / uGrid.y, top + 1);',
    '    a.y = uSize.y - bot; b.y = uSize.y - top;',
    '  }',
    '  vec3 sum = vec3(0.0);',
    '  for (int y = a.y; y < b.y; y++) {',
    '    for (int x = a.x; x < b.x; x++) sum += lin(texelFetch(uSrc, ivec2(x, y), 0).rgb);',
    '  }',
    '  o = vec4(sum / float((b.x - a.x) * (b.y - a.y)), 1.0);',
    '}',
  ].join('\n');
  // The most reads an eye keeps in flight, a pair of frames each (about 25 KB a slot at the
  // 64x48 grid): it grows a slot whenever every one is still in flight, so it holds as many as the
  // fences' latency times the pairs drawn in it. Four slots read 12 of 35 frames a second where a
  // fence took 0.67 s (CI's SwiftShader); 32 cover 1.8 s at 35 fps, 1.07 s at 60.
  var EYES = 32;
  /**
   * The eye of one WebGL 2 context, or null where its pass does not compile or link (the caller
   * then reads its picture another way). look(meter, upload, w, h) feeds the meter every finished
   * read and takes the frame `upload(gl, tex, fb)` puts into the source texture (w x h pixels; fb
   * is that texture's framebuffer, for a blit); drawn(meter) takes the context's own drawing
   * buffer, blitted 1:1 at its actual size. Each answers false when it cannot see: the context is
   * lost, the frame is larger than the context's textures and renderbuffers may be, or its
   * targets are incomplete. A lost context's eye stays blind (its objects are gone with it): the
   * caller makes a new eye once the context is restored, or reads another way, and the governor
   * meanwhile reads a blind meter as at the limit (create() frame()). Leaves the context's
   * bindings changed: a caller that caches them (three.js) resets its state after.
   * window.__vizEyeBreak (a test's) makes the pass fail to compile; window.__vizEyeLag (a test's,
   * in s) holds every read back until it is that old, as a software GPU's fences do, and
   * window.__vizEyeSlots (a test's) caps the readback ring below EYES.
   * @param {WebGL2RenderingContext} gl
   */
  function eye(gl) {
    /** @param {number} kind @param {string} src */
    function shader(kind, src) {
      var sh = /** @type {WebGLShader} */ (gl.createShader(kind));
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return sh;
    }
    var prog = /** @type {WebGLProgram} */ (gl.createProgram());
    var broken = /** @type {any} */ (window).__vizEyeBreak ? 'void main() { broken }' : '';
    var vs = shader(gl.VERTEX_SHADER, EYE_VS), fs = shader(gl.FRAGMENT_SHADER, broken || EYE_FS);
    var built = gl.getShaderParameter(vs, gl.COMPILE_STATUS) && gl.getShaderParameter(fs, gl.COMPILE_STATUS);
    gl.attachShader(prog, vs); gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (!built || !gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return null;
    }
    var U = { src: gl.getUniformLocation(prog, 'uSrc'), grid: gl.getUniformLocation(prog, 'uGrid'),
      size: gl.getUniformLocation(prog, 'uSize'), x0: gl.getUniformLocation(prog, 'uX0'),
      flip: gl.getUniformLocation(prog, 'uFlip') };
    var MAX = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
    /** @type {any} */
    var E = { w: 0, h: 0, sw: 0, sh: 0, half: 0, t: [0, 0], src: null, srcFb: null,
      pair: null, two: null, queue: [], free: [], gridOk: false, srcOk: false };
    /** Whether the framebuffer bound to FRAMEBUFFER is complete. */
    function complete() { return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE; }
    function dropSource() {
      if (E.src) gl.deleteTexture(E.src);
      if (E.srcFb) gl.deleteFramebuffer(E.srcFb);
      E.src = E.srcFb = null; E.sw = E.sh = 0;
    }
    function dropGrid() {
      E.queue.concat(E.free).forEach(function (/** @type {any} */ sl) {
        if (sl.fence) gl.deleteSync(sl.fence);
        gl.deleteBuffer(sl.buf);
      });
      if (E.pair) gl.deleteRenderbuffer(E.pair);
      if (E.two) gl.deleteFramebuffer(E.two);
      E.queue = []; E.free = []; E.pair = E.two = null; E.w = E.h = E.half = 0;
    }
    /** A new slot of the readback ring: a pixel pack buffer and its bytes, a pair of frames. */
    function slot() {
      return { buf: gl.createBuffer(), fence: null, t: [0, 0], px: new Uint8Array(E.w * E.h * 8) };
    }
    /** @param {number} w @param {number} h the source's pixels */
    function source(w, h) {
      dropSource();
      E.sw = w; E.sh = h;
      E.src = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, E.src);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      E.srcFb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, E.srcFb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, E.src, 0);
      return complete();
    }
    /** @param {number} w @param {number} h the meter's grid */
    function grid(w, h) {
      dropGrid();
      E.w = w; E.h = h;
      E.pair = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, E.pair);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.SRGB8_ALPHA8, w * 2, h);
      E.two = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, E.two);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, E.pair);
      return complete();
    }
    /** @param {SonicFlashMeter} meter @param {(gl: WebGL2RenderingContext, tex: WebGLTexture,
     *  fb: WebGLFramebuffer) => void} upload @param {number} sw @param {number} sh
     *  @param {number=} flip 1 where the source's rows run bottom up */
    function look(meter, upload, sw, sh, flip) {
      var t0 = performance.now();
      var g = meter.reading.grid;
      if (gl.isContextLost() || sw > MAX || sh > MAX) return false;
      if (!g[0] || !sw || !sh) return true;
      if (g[0] !== E.w || g[1] !== E.h) E.gridOk = grid(g[0], g[1]);
      if (sw !== E.sw || sh !== E.sh) E.srcOk = source(sw, sh);
      if (!E.gridOk || !E.srcOk) return false;
      var PACK = gl.PIXEL_PACK_BUFFER, w = E.w, h = E.h, now = t0 / 1000;
      var hook = /** @type {any} */ (window), held = hook.__vizEyeLag || 0;
      // Every finished read, oldest first, up to the first still in flight: the frames reach the
      // meter in the order they were drawn.
      while (E.queue.length) {
        var done = E.queue[0];
        if (gl.getSyncParameter(done.fence, gl.SYNC_STATUS) !== gl.SIGNALED || now - done.t[1] < held) break;
        E.queue.shift();
        gl.bindBuffer(PACK, done.buf);
        gl.getBufferSubData(PACK, 0, done.px);
        gl.deleteSync(done.fence);
        done.fence = null;
        E.free.push(done);
        meter.feed(done.px, done.t[0], 0, w * 2);
        meter.feed(done.px, done.t[1], w, w * 2);
        meter.late(now, done.t[0]);
      }
      gl.bindBuffer(PACK, null);
      upload(gl, E.src, E.srcFb);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, E.two);
      gl.viewport(E.half * w, 0, w, h);
      gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.CULL_FACE); gl.disable(gl.STENCIL_TEST);
      gl.colorMask(true, true, true, true);
      gl.bindVertexArray(null);
      gl.useProgram(prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, E.src);
      gl.uniform1i(U.src, 0);
      gl.uniform2i(U.grid, w, h);
      gl.uniform2i(U.size, E.sw, E.sh);
      gl.uniform1i(U.x0, E.half * w);
      gl.uniform1i(U.flip, flip ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      E.t[E.half] = now;
      meter.drew(now, E.queue.length + E.free.length);
      E.half ^= 1;
      if (E.half === 0) {
        // Both halves hold a frame. Every slot still in flight (the GPU behind by its fences'
        // latency), the ring grows by one, up to its cap; past the cap the pair is never read,
        // and the meter counts both frames as unseen, at the limit (create() frame()). Skipped
        // silently, as it was, the meter read a third of a software GPU's frames.
        var sl = E.queue.length < (hook.__vizEyeSlots || EYES) ? E.free.pop() || slot() : null;
        if (sl) {
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, E.two);
          gl.bindBuffer(PACK, sl.buf);
          gl.bufferData(PACK, w * h * 8, gl.STREAM_READ);
          gl.readPixels(0, 0, w * 2, h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
          sl.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          sl.t[0] = E.t[0]; sl.t[1] = E.t[1];
          E.queue.push(sl);
          gl.bindBuffer(PACK, null);
        } else {
          meter.miss(E.t[0]); meter.miss(E.t[1]);
        }
      }
      meter.cost(performance.now() - t0);
      return true;
    }
    /** @param {WebGL2RenderingContext} g @param {WebGLTexture} tex @param {WebGLFramebuffer} fb */
    function grab(g, tex, fb) {
      g.bindFramebuffer(g.READ_FRAMEBUFFER, null);
      g.bindFramebuffer(g.DRAW_FRAMEBUFFER, fb);
      g.blitFramebuffer(0, 0, E.sw, E.sh, 0, 0, E.sw, E.sh, g.COLOR_BUFFER_BIT, g.NEAREST);
    }
    return {
      look: look,
      /** @param {SonicFlashMeter} meter */
      drawn: function (meter) { return look(meter, grab, gl.drawingBufferWidth, gl.drawingBufferHeight, 1); },
      /** Frees the eye's textures, buffers and program (nothing to free on a lost context). */
      drop: function () {
        if (gl.isContextLost()) return;
        dropGrid(); dropSource(); gl.deleteProgram(prog);
      },
    };
  }

  window.SonicVizMap = { create: create, fifths: fifths, eye: eye };
})();
