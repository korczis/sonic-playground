// The kick detector of static/js/viz-audio.js replayed on a virtual clock: its own code, run in a
// Node context whose AudioContext hands it the spectrum of a synthetic kick drum (the smoke test's
// reduced-motion kick: 150 to 45 Hz in 120 ms, a 3 ms attack, 60 dB down after 350 ms) at a
// frame pattern chosen exactly, so a frame rate's effect on the onsets reads the same in every run.
// A browser's frames come as its display and its load allow, and its audio as its audio thread
// does; CI's 52 fps with frames of 17 and 33 ms lost 6 of 11 kicks (run 47087938637) where a Mac
// found every one, and no local run could say why.
//
//   node test/viz_kicks.cjs <pattern> [bpm] [seconds] [source] [phase]
//        pattern  'cap:<fps>' as SMOKE_FPS caps a 60 Hz display (frames of 1/60 s and 1/30 s),
//                 or 'even:<fps>' (every frame alike)
//        source   the detector's file (static/js/viz-audio.js by default; '' for it)
//        phase    ms by which every kick comes later against the frames (0 by default)
// Prints one JSON line: the kicks played and found after the first 4 s, the onsets heard where
// no kick was, the frames' mean rate and their longest; test/test_viz_kicks.py judges it.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const [pattern = 'cap:52', bpmArg, secondsArg, sourceArg, phaseArg] = process.argv.slice(2);
const BPM = Number(bpmArg) || 175;
const SECONDS = Number(secondsArg) || 12;
const SOURCE = sourceArg || path.join(__dirname, '..', 'static', 'js', 'viz-audio.js');
// The first seconds are the detector settling (its statistics forget over about a second).
const JUDGE_FROM = 4;

const SR = 44100;
// Chrome's audio clock advances in blocks of 256 samples here (5.8 ms; read from a page's
// AudioContext.currentTime frame by frame, 2026-12-03).
const BLOCK = 256 / SR;
const N = 2048;
const PERIOD = 60 / BPM;
// The first kick; a phase (ms) moves every kick against the frames.
const FIRST = 0.5 + (Number(phaseArg) || 0) / 1000;

/** The kick drum's sample at audio time t (s), as the smoke test's oscillator plays it. */
function kickAt(u) {
  if (u < 0 || u >= 0.4) return 0;
  const g = u < 0.003 ? 1.2 * u / 0.003 : 1.2 * Math.pow(0.001 / 1.2, (u - 0.003) / 0.347);
  const k = Math.log(45 / 150) / 0.12;
  const ph = u < 0.12 ? 2 * Math.PI * 150 * (Math.exp(k * u) - 1) / k
    : 2 * Math.PI * (150 * (Math.exp(k * 0.12) - 1) / k + 45 * (u - 0.12));
  return 0.8 * g * Math.sin(ph);
}
// The whole replay's sound, sample by sample (a read between samples takes the one before).
const SOUND = Float64Array.from({ length: Math.ceil((SECONDS + 1) * SR) }, (_, n) => {
  const t = n / SR;
  if (t < FIRST) return 0;
  const i = Math.floor((t - FIRST) / PERIOD);
  return kickAt(t - FIRST - i * PERIOD) + (i > 0 ? kickAt(t - FIRST - (i - 1) * PERIOD) : 0);
});
function sample(t) {
  const n = Math.round(t * SR);
  return n >= 0 && n < SOUND.length ? SOUND[n] : 0;
}
const blackman = new Float64Array(N);
for (let i = 0; i < N; i++) blackman[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / N) + 0.08 * Math.cos(4 * Math.PI * i / N);

// The bins the kick's sound reaches (up to 260 Hz) are computed; every other bin is a room's
// floor, -110 dB with a fixed ripple, so the range's level is never digital silence.
const LOW_BINS = 12;
let audioNow = 0;
const COS = [], SIN = [];
for (let k = 0; k < LOW_BINS; k++) {
  COS.push(Float64Array.from({ length: N }, (_, i) => Math.cos(2 * Math.PI * k * i / N)));
  SIN.push(Float64Array.from({ length: N }, (_, i) => Math.sin(2 * Math.PI * k * i / N)));
}
/** The 2048 samples up to the audio clock's block at `end`, windowed. */
function windowed(end) {
  const x = new Float64Array(N);
  for (let i = 0; i < N; i++) x[i] = sample(end - (N - i) / SR) * blackman[i];
  return x;
}
function floorDb(k, end) {
  const s = Math.sin(k * 12.9898 + end * 78.233) * 43758.5453;
  return -110 + 6 * (s - Math.floor(s) - 0.5);
}

/** An AnalyserNode of the fake context: the spectrum in dB as Chrome scales it (|X|/N). */
function analyser() {
  const node = {
    fftSize: 2048, smoothingTimeConstant: 0,
    get frequencyBinCount() { return node.fftSize / 2; },
    connect: (n) => n, disconnect() {},
    getFloatFrequencyData(out) {
      const end = Math.floor(audioNow / BLOCK) * BLOCK;
      for (let k = 0; k < out.length; k++) out[k] = floorDb(k, end);
      // Only the main analyser's low bins hear the kick (the pitch's longer window reads the floor).
      if (node.fftSize !== N) return;
      const x = windowed(end);
      for (let k = 0; k < LOW_BINS; k++) {
        let re = 0, im = 0;
        const c = COS[k], s = SIN[k];
        for (let i = 0; i < N; i++) { re += x[i] * c[i]; im -= x[i] * s[i]; }
        const p = (re * re + im * im) / N / N;
        out[k] = Math.max(10 * Math.log10(p + 1e-30), out[k]);
      }
    },
    getFloatTimeDomainData(out) {
      const end = Math.floor(audioNow / BLOCK) * BLOCK;
      for (let i = 0; i < out.length; i++) out[i] = sample(end - (out.length - i) / SR);
    },
  };
  return node;
}
const plain = () => ({ connect: (n) => n, disconnect() {}, gain: { value: 1 }, frequency: { value: 0 },
  Q: { value: 0 }, channelCount: 2, channelCountMode: '', channelInterpretation: '', type: '' });
class FakeAudioContext {
  constructor() { this.sampleRate = SR; this.state = 'running'; }
  get currentTime() { return Math.floor(audioNow / BLOCK) * BLOCK; }
  resume() { return Promise.resolve(); }
  suspend() { return Promise.resolve(); }
  createAnalyser() { return analyser(); }
  createMediaStreamSource() { return plain(); }
  createGain() { return plain(); }
  createBiquadFilter() { return plain(); }
  createChannelSplitter() { return plain(); }
}

let now = 1000;
const track = { label: 'synthetic kick', stop() {}, addEventListener() {} };
const stream = { getAudioTracks: () => [track], getVideoTracks: () => [], getTracks: () => [track] };
const store = new Map();
const page = {
  AudioContext: FakeAudioContext,
  document: { documentElement: { getAttribute: () => null, setAttribute() {} } },
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  navigator: { userAgent: 'node', mediaDevices: { getUserMedia: () => Promise.resolve(stream) } },
  performance: { now: () => now },
  // The analysis's own frames are this replay's: the page's animation frames never come.
  requestAnimationFrame: () => 1,
  cancelAnimationFrame() {},
  addEventListener() {},
  removeEventListener() {},
  localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
  setTimeout, clearTimeout, console, Math, Float32Array, Float64Array, Promise,
};
page.window = page;
vm.createContext(page);
vm.runInContext(fs.readFileSync(SOURCE, 'utf8'), page, { filename: SOURCE });

/** The frames' steps (ms): a capped page as SMOKE_FPS caps it on a 60 Hz display, or even. */
function steps(spec, count) {
  const [kind, fpsText] = spec.split(':');
  const fps = Number(fpsText);
  if (!(fps > 0) || (kind !== 'cap' && kind !== 'even')) throw new Error(`pattern '${spec}': cap:<fps> or even:<fps>`);
  if (kind === 'even') return Array(count).fill(1000 / fps);
  // test/e2e/smoke.cjs capFrames: a display frame is drawn when the next is due (2 ms early at
  // most), the next due a cap's gap later.
  const out = [];
  const gap = 1000 / fps;
  let next = 0, last = 0;
  for (let i = 1; out.length < count; i++) {
    const t = i * 1000 / 60;
    if (t + 2 < next) continue;
    next = Math.max(next + gap, t - gap / 2);
    if (last) out.push(t - last);
    last = t;
  }
  return out;
}

(async () => {
  await page.SonicAudio.listen('mic');
  const start = now;
  const found = new Set();
  let highest = -Infinity, longest = 0, framesJudged = 0, judgedMs = 0;
  for (const step of steps(pattern, Math.ceil(SECONDS * 70))) {
    if (now - start >= SECONDS * 1000) break;
    now += step;
    audioNow = (now - start) / 1000;
    page.SonicAudio.analyse();
    const snap = page.SonicAudio.snapshot();
    snap.onsets.forEach((o) => { if (o.name === 'kick') found.add(o.t); });
    if (audioNow >= JUDGE_FROM) {
      longest = Math.max(longest, step);
      framesJudged += 1;
      judgedMs += step;
    }
  }
  const kicks = [];
  for (let t = FIRST; t < SECONDS - 0.3; t += PERIOD) if (t >= JUDGE_FROM) kicks.push(start / 1000 + t);
  // A kick is found by an onset within 100 ms of it: the attack is in the analyser's window from
  // the first block after it.
  const onsets = [...found];
  const heard = kicks.filter((k) => onsets.some((o) => o - k >= 0 && o - k < 0.1));
  // An onset with no kick, from the first judged kick on to the last one's attack.
  const from = kicks[0] - 0.01, to = kicks[kicks.length - 1] + 0.1;
  const extra = onsets.filter((o) => o >= from && o < to && !kicks.some((k) => o - k >= 0 && o - k < 0.1));
  console.log(JSON.stringify({ pattern, bpm: BPM, played: kicks.length, found: heard.length, extra: extra.length,
    fps: Math.round(framesJudged / judgedMs * 1000 * 10) / 10, longest: Math.round(longest * 10) / 10,
    // When, in seconds of the replay, each kick missed was played and each onset with no kick came.
    missed: kicks.filter((k) => !heard.includes(k)).map((k) => Math.round((k - start / 1000) * 1000) / 1000),
    unplayed: extra.map((o) => Math.round((o - start / 1000) * 1000) / 1000) }));
})().catch((e) => { console.error(e); process.exit(1); });
