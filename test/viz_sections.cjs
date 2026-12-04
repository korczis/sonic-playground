// The section detector of static/js/viz-audio.js, run in node on the groove of the smoke check
// "a new texture counts one new section" (test/e2e/smoke.cjs), synthesised here, at chosen frame
// times (test/test_viz_sections.py). An approximation: no output limiter, no capture resampling.
//
//   node test/viz_sections.cjs <viz-audio.js>    prints {runs, before, missed, after} as JSON:
//       sections counted before the switch, real ones missed, sections counted 4 s after or later
'use strict';
const fs = require('fs'), vm = require('vm');
const SR = 48000, N = Math.round(21 * SR), T0 = 0.3, SW = 12.3;
function biquad(x, type, f0, Q, g) { // Web Audio cookbook; Q in dB for lowpass/highpass
  const w = 2 * Math.PI * f0 / SR, c = Math.cos(w), s = Math.sin(w), q = Math.pow(10, Q / 20), al = s / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lowpass') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === 'highpass') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else { const A = Math.pow(10, g / 40), als = s / 2 * Math.SQRT2, r = 2 * Math.sqrt(A) * als;
    b0 = A * ((A + 1) + (A - 1) * c + r); b1 = -2 * A * ((A - 1) + (A + 1) * c); b2 = A * ((A + 1) + (A - 1) * c - r);
    a0 = (A + 1) - (A - 1) * c + r; a1 = 2 * ((A - 1) - (A + 1) * c); a2 = (A + 1) - (A - 1) * c - r; }
  const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}
const mix = new Float32Array(N);
const add = (y, g) => { for (let i = 0; i < N; i++) mix[i] += 0.5 * y[i] * (typeof g === 'number' ? g : g(i / SR)); };
function pad(type, hz, cut, level, from, to) { const y = new Float32Array(N), a = from * SR | 0, b = Math.min(N, to * SR | 0);
  for (let k = 1; k * hz < SR / 2; k++) { if (type === 'triangle' && k % 2 === 0) continue;
    const amp = type === 'triangle' ? (8 / (Math.PI * Math.PI)) * (((k - 1) / 2) % 2 ? -1 : 1) / (k * k) : (2 / Math.PI) * (k % 2 ? 1 : -1) / k;
    for (let i = a; i < b; i++) y[i] += amp * Math.sin(2 * Math.PI * k * hz * (i - a) / SR); }
  add(biquad(y, 'lowpass', cut, 1, 0), level); }
[220, 261.6, 329.6].forEach((h) => pad('triangle', h, 1200, 0.06, T0, SW));
[440, 554.4, 659.3, 880].forEach((h) => pad('sawtooth', h, 6000, 0.08, SW, SW + 9));
const noise = new Float32Array(SR * 2); { let s = 5; for (let i = 0; i < noise.length; i++) { s = (s * 16807) % 2147483647; noise[i] = s / 1073741823.5 - 1; } }
function hiss(cut, level, at, len) { const a = at * SR | 0, e = len > 0 ? Math.min(N, a + SR * 2) : N, y = new Float32Array(N);
  for (let i = a; i < e; i++) y[i] = noise[(i - a) % noise.length];
  const f = biquad(y, 'highpass', cut, 1, 0);
  add(f, (t) => len > 0 ? (t < at ? 0 : level * Math.pow(0.001 / level, Math.min(1, (t - at) / len))) : level); }
hiss(3000, 0.15, SW, -1);
for (let i = 0; i * 0.5 < 20.5; i++) { const t = T0 + i * 0.5, pk = i % 4 === 1 ? 1 : 0.5; let ph = 0;
  for (let n = t * SR | 0; n < Math.min(N, (t + 0.35) * SR | 0); n++) { const u = n / SR - t;
    ph += 2 * Math.PI * 150 * Math.pow(45 / 150, Math.min(1, u / 0.12)) / SR;
    const g = u < 0.003 ? pk * u / 0.003 : pk * Math.pow(0.001 / pk, Math.min(1, (u - 0.003) / 0.297));
    mix[n] += 0.5 * g * Math.sin(ph); }
  if (t + 0.25 < 20.9) hiss(8000, 0.3, t + 0.25, 0.05); }
// hp 38 Hz Q .5 dB, shelf; a mono source up-mixed to both channels.
const kw = biquad(biquad(mix, 'highpass', 38, 0.5, 0), 'highshelf', 1500, 0, 4);
const COS = Float64Array.from({ length: 1024 }, (_, i) => Math.cos(2 * Math.PI * i / 2048));
const SIN = Float64Array.from({ length: 1024 }, (_, i) => -Math.sin(2 * Math.PI * i / 2048));
const WINDOW = Float64Array.from({ length: 2048 }, (_, i) => 0.42 - 0.5 * Math.cos(2 * Math.PI * i / 2048) + 0.08 * Math.cos(4 * Math.PI * i / 2048));
/** In place, 2048 points. */
function fft(re, im) {
  const n = 2048;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; }
  }
  for (let L = 2; L <= n; L <<= 1) {
    const h = L >> 1, turn = n / L;
    for (let k = 0; k < h; k++) {
      const wr = COS[k * turn], wi = SIN[k * turn];
      for (let i = k; i < n; i += L) {
        const m = i + h, tr = re[m] * wr - im[m] * wi, ti = re[m] * wi + im[m] * wr;
        re[m] = re[i] - tr; im[m] = im[i] - ti; re[i] += tr; im[i] += ti;
      }
    }
  }
}
const code = fs.readFileSync(process.argv[2], 'utf8');
async function run(times) {
  let now = 0;
  const an = (buf) => ({ fftSize: 2048, get frequencyBinCount() { return this.fftSize / 2; }, smoothingTimeConstant: 0, connect(x) { return x; },
    end() { return Math.max(0, Math.min(N, Math.floor(now / 1000 * SR / 128) * 128)); },
    getFloatTimeDomainData(o) { const e = this.end(); for (let i = 0; i < o.length; i++) { const k = e - o.length + i; o[i] = k >= 0 ? buf[k] : 0; } },
    getFloatFrequencyData(o) { if (this.fftSize !== 2048) { o.fill(-200); return; } const re = new Float64Array(2048), im = new Float64Array(2048), e = this.end();
      for (let i = 0; i < 2048; i++) { const k = e - 2048 + i; re[i] = (k >= 0 ? mix[k] : 0) * WINDOW[i]; }
      fft(re, im); for (let i = 0; i < o.length; i++) o[i] = 20 * Math.log10(Math.hypot(re[i], im[i]) / 2048); } });
  const node = () => ({ connect(x) { return x; }, frequency: {}, Q: {}, gain: {} }); let made = 0;
  function AC() { return { state: 'running', sampleRate: SR, get currentTime() { return Math.floor(now / 1000 * SR / 128) * 128 / SR; }, createAnalyser() { return an(made++ < 3 ? mix : kw); }, createMediaStreamSource: node, createGain: node, createBiquadFilter: node, createChannelSplitter: node }; }
  const track = { label: 'x', stop() {}, addEventListener() {} };
  const stream = { getAudioTracks: () => [track], getVideoTracks: () => [], getTracks: () => [track] };
  const window = { matchMedia: () => ({ matches: false }), AudioContext: AC };
  const g = { window, document: { documentElement: { dataset: {} }, addEventListener() {} }, navigator: { mediaDevices: { getUserMedia: async () => stream }, userAgent: '' },
    performance: { now: () => now }, requestAnimationFrame: () => 0, cancelAnimationFrame() {}, console, Math, Float32Array, Float64Array, Array, Object, Promise, Infinity, setTimeout, localStorage: { getItem: () => null, setItem() {} } };
  vm.runInNewContext(code, g); const S = window.SonicAudio; await S.listen('mic'); const A = S.features;
  const steps = []; let sec = A.section;
  for (const t of times) { now = t * 1000; S.analyse(); if (A.section !== sec) { sec = A.section; steps.push(t - SW); } }
  return steps;
}

let seed = 4242;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
/** Frame times: steady, or on a 60 Hz display's steps with each frame up to half longer or shorter. */
function frames(fps, jitter) {
  const out = [];
  let t = 0.05 + rnd() / fps;
  while (t < 20.8) {
    out.push(t);
    const d = (1 + (rnd() * 2 - 1) * jitter) / fps;
    t += jitter ? Math.max(1, Math.round(d * 60)) / 60 : d;
  }
  return out;
}
(async () => {
  const said = { runs: 0, before: 0, missed: 0, after: 0 };
  for (const [fps, jitter] of [[60, 0], [30, 0.5], [14, 0], [14, 0.5], [12, 0], [12, 0.5], [10, 0], [10, 0.5], [8, 0], [8, 0.5], [5, 0.5]]) {
    for (let r = 0; r < 8; r++) {
      const steps = await run(frames(fps, jitter));
      said.runs++;
      if (steps.some((s) => s <= 0.05)) said.before++;
      if (!steps.some((s) => s > 0.05 && s < 4)) said.missed++;
      if (steps.some((s) => s >= 4)) said.after++;
    }
  }
  console.log(JSON.stringify(said));
})();
