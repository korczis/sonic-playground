// The flash governor of static/js/viz-map.js replayed on a virtual clock against a strobe: its own
// code, run in a Node context, its meter fed as eye() feeds it, so a frame rate's effect on the
// strobe's onset reads the same in every run. A browser's frames come as its display and its load
// allow: the smoke test's onset check read 3.5 flashes in 2 of 3 runs at a capped 30 fps and passed
// the third, and no browser run could say at which phase of the strobe against the frames.
//
//   node test/viz_strobe.cjs <pattern> [hz] [fence] [source]
//        pattern  'cap:<fps>' as SMOKE_FPS caps a 60 Hz display, or 'even:<fps>'
//        hz       the strobe's flashes a second (window.__vizStrobe; 5 by default)
//        fence    frames from a pair's readback to its read reaching the meter (1 by default;
//                 a GPU behind by its fences' latency, 2 and more)
//        source   the governor's file (static/js/viz-map.js by default; '' for it)
// For each of 40 phases of the strobe against the frames (0 to 195 ms in steps of 5) one replay of
// 6 s: the picture before the strobe for a frame, then the whole frame white every other half
// period, dimmed by the governor's gain as viz-gl.js dim() dims it (black over the encoded
// frame). The screen is read as the smoke test reads a field (transitions of 0.1 in linear light
// whose darker state is below 0.8, the most in any one second, halved).
// The eye's pipeline (static/js/viz-map.js eye(), static/js/viz-gl.js look()): in frame k the
// governor's gain is set first, then the eye feeds the meter every finished read and blits frame
// k-1 (stamped with frame k's time), and frame k is drawn; frames are read in pairs, a pair's
// readback issued with its second frame and fed `fence` frames later. So the meter reads a frame
// two to four frames after it was drawn, and more behind a slow fence.
// Prints one JSON line: per phase the flashes, the transitions (ms from the strobe's start), the
// margin (ms from the frame the gain was cut on to the strobe's edge that would have drawn the
// seventh transition on screen) and the transitions the meter had read when it cut;
// test/test_viz_strobe.py judges it.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const [pattern = 'cap:30', hzArg, fenceArg, sourceArg] = process.argv.slice(2);
const HZ = Number(hzArg) || 5;
const FENCE = Number(fenceArg) || 1;
const SOURCE = sourceArg || path.join(__dirname, '..', 'static', 'js', 'viz-map.js');
const CODE = fs.readFileSync(SOURCE, 'utf8');
const [kind, rate] = pattern.split(':');
const FPS = Number(rate);
const SECONDS = 6;

/** The frames' times (s): as test/e2e/smoke.cjs capFrames holds a 60 Hz display, or even. */
function frameTimes() {
  const out = [];
  if (kind === 'even') {
    for (let k = 0; k < SECONDS * FPS; k++) out.push(k / FPS);
    return out;
  }
  const gap = 1000 / FPS;
  let next = 0;
  for (let v = 0; v < SECONDS * 1000; v += 1000 / 60) {
    if (v + 2 < next) continue;
    next = Math.max(next + gap, v - gap / 2);
    out.push(v / 1000);
  }
  return out;
}
const enc = (l) => (l <= 0.0031308 ? 12.92 * l : 1.055 * Math.pow(l, 1 / 2.4) - 0.055);
const lin = (e) => (e <= 0.04045 ? e / 12.92 : Math.pow((e + 0.055) / 1.055, 2.4));
// The picture under the strobe (liquid's dark frame, in light).
const DARK = 0.02;
const W = 64, H = 48;

function replay(phase) {
  const page = { matchMedia: () => ({ matches: false, addEventListener() {} }), performance: { now: () => 0 },
    Math, Float32Array, Float64Array, Int8Array, Uint8Array, Int32Array, console };
  page.window = page;
  vm.createContext(page);
  vm.runInContext(CODE, page, { filename: SOURCE });
  const map = page.SonicVizMap.create();
  const meter = map.meter;
  meter.layout(1024, 768);
  const a = { t: 0, dt: 1 / 60, level: 0.3, bands: new Float32Array(32), wave: new Float32Array(64),
    kick: 0, snare: 0, hat: 0, beat: false, bpm: 0, phase: 0, energy: 0.3, bass: 0.3, mid: 0.3,
    high: 0.3, flux: 0, key: 0, change: 0, section: 0 };
  const T0 = 1;
  const shown = [], queue = [], pairT = [0, 0], pairV = [0, 0];
  let half = 0, last = null, before = null, cut = null, readAtCut = null;
  for (const f of frameTimes()) {
    const t = T0 + f;
    a.dt = before === null ? 1 / 60 : t - before;
    a.t = before = t;
    map.frame(a, { react: 1, density: 1 });
    while (queue.length && queue[0].ready <= t + 1e-9) {
      const q = queue.shift();
      const px = new Uint8Array(W * 2 * H * 4);
      for (let i = 0; i < W * 2 * H; i++) {
        const b = Math.round(255 * enc(i % (W * 2) < W ? q.v[0] : q.v[1]));
        px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = b; px[i * 4 + 3] = 255;
      }
      meter.feed(px, q.t[0], 0, W * 2);
      meter.feed(px, q.t[1], W, W * 2);
      meter.late(t, q.t[0]);
    }
    if (last !== null) {
      pairT[half] = t; pairV[half] = last;
      meter.drew(t, 1);
      half ^= 1;
      if (half === 0) queue.push({ t: pairT.slice(), v: pairV.slice(), ready: t + FENCE / FPS });
    }
    const on = shown.length > 0 && Math.floor((t - T0 + phase) * 2 * HZ) % 2 === 1;
    const v = lin(enc(on ? 1 : DARK) * map.map.gain);
    if (cut === null && map.map.gain <= 0.351) { cut = t; readAtCut = meter.reading.n; }
    shown.push([t, v]);
    last = v;
  }
  // The screen's transitions, as the smoke test's fieldFlashes counts a field.
  const tr = [];
  let dir = 0, ext = 0, lo = 9, hi = -9;
  for (const [t, v] of shown) {
    let ev = false;
    if (dir === 0) {
      lo = Math.min(lo, v); hi = Math.max(hi, v);
      if (hi - lo >= 0.1) {
        ext = v;
        if (v >= hi) { dir = 1; ev = lo < 0.8; } else { dir = -1; ev = v < 0.8; }
      }
    } else if (dir === 1) {
      if (v > ext) ext = v;
      else if (ext - v >= 0.1) { dir = -1; ext = v; ev = v < 0.8; }
    } else if (v < ext) ext = v;
    else if (v - ext >= 0.1) { ev = ext < 0.8; dir = 1; ext = v; }
    if (ev) tr.push(t);
  }
  let most = 0;
  for (const s of tr) most = Math.max(most, tr.filter((q) => q >= s && q < s + 1).length);
  let margin = null;
  if (cut !== null) {
    const need = 7 - tr.filter((x) => x < cut).length;
    const edges = [];
    for (let m = 1; edges.length < Math.max(need, 1); m++) {
      const e = T0 + m / (2 * HZ) - phase;
      if (e >= cut - 1e-9) edges.push(e);
    }
    margin = need >= 1 ? Math.round((edges[need - 1] - cut) * 1000) : -1;
  }
  return { phase: Math.round(phase * 1000), flashes: most / 2, margin, read: readAtCut,
    transitions: tr.map((x) => Math.round((x - T0) * 1000)) };
}

const runs = [];
for (let ms = 0; ms < 200; ms += 5) runs.push(replay(ms / 1000));
console.log(JSON.stringify({ pattern, hz: HZ, fence: FENCE, runs }));
