// The mapping mode's pattern clocks (static/js/viz-sim.js) at every speed, without a browser:
// the family file is loaded with stand-ins for three.js and the visualiser's kit, the mode is
// built, and its frame() driven for a span of simulated time at a tempo and a speed. Prints, as
// JSON, how fast each pattern clock ran (units a second) and the beats a second it was given.
//
//   node test/viz_sim_clocks.cjs <bpm> <speed> <fps> [seconds] [jumps]
//
// jumps: "<second>:<beats>,..." moves the beat clock by that many beats at that second, as the
// analysis does (a kick's pull, the phase set to 0, a new tempo lock). `off` then says how far the
// fills are from the beat (in beats, -0.5 to 0.5), just before each later jump and at the end;
// `fastest` and `slowest` are the fills' extremes over a frame, in beats a second.
// VIZ_SIM=<file> runs another build of the family file (a revert proof).
//
// The caps (project.viz-flash-safe: a mode's light changes are capped in real time at every
// speed) are judged by test/test_viz_sim_clocks.py; with them reverted, speed 3 at 175 bpm runs
// the grid's relight and the bars' sweep at 4.4 a second and the fills at 8.75 beats a second.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const [bpm, speed, fps, seconds = 10] = process.argv.slice(2, 6).map(Number);
const jumps = (process.argv[6] || '').split(',').filter(Boolean).map((j) => j.split(':').map(Number));

// Any three.js object: every property is a callable stand-in that returns the object again, so
// set(), lookAt(), position.set() and the like are accepted and do nothing.
function inert() {
  const fn = function () { return proxy; };
  const proxy = new Proxy(fn, {
    get(target, key) {
      if (key === Symbol.toPrimitive) return () => 0;
      if (!(key in target)) target[key] = inert();
      return target[key];
    },
    set(target, key, value) { target[key] = value; return true; },
    apply() { return proxy; },
    construct() { return inert(); },
  });
  return proxy;
}
const defined = {};
const kit = {
  TRIAD: [], SPLIT: [], ANALOG: [], COMPL: [], BLOOM: [],
  material: (ctx, fs_, uniforms) => ({ uniforms, dispose() {} }),
  pass: (ctx, fs_, uniforms) => ({ u: uniforms, render() {}, dispose() {} }),
  target: () => inert(),
};
const sandbox = { window: { SonicVizGL: { define: (id, spec) => { defined[id] = spec; }, kit }, THREE: inert() } };
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(process.env.VIZ_SIM || path.join(__dirname, '..', 'static', 'js', 'viz-sim.js'), 'utf8'),
  sandbox, { filename: 'viz-sim.js' });

const beats = { value: 0 };
const ctx = { w: 1920, h: 1080, pace: 1, small: false, U: { uBeats: beats },
  renderer: { domElement: { setAttribute() {} }, setRenderTarget() {}, render() {} } };
// The mode keeps its material's uniforms; the clocks are read from them.
let uniforms = null;
const material = kit.material;
kit.material = (c, f, u) => { uniforms = u; return material(c, f, u); };
const mode = defined.mapping.build(ctx);
const m = { prevVariant: 0, variant: 0, morph: 1, punch: 0, motion: 1, flashGain: 1, pan: 0, level: 0.8 };
const params = { react: 1, speed, detail: 1, hue: 0 };
const h = 1 / fps;
const start = {};
let t = 0, fastest = 0, slowest = Infinity, last = null;
const off = [];
const apart = () => { const d = uniforms.uB.value - beats.value; return d - Math.round(d); };
const left = [...jumps];
for (let f = 0; t < seconds; f++, t += h) {
  beats.value += h * bpm / 60;
  if (left.length && t >= left[0][0]) { off.push(apart()); beats.value += left.shift()[1]; }
  mode.frame({ dt: h, t, section: 0 }, { m, params });
  if (last !== null) {
    fastest = Math.max(fastest, (uniforms.uB.value - last) / h);
    slowest = Math.min(slowest, (uniforms.uB.value - last) / h);
  }
  last = uniforms.uB.value;
  if (f === Math.round(fps)) for (const k of ['uB', 'uSweep', 'uRelight', 'uScan']) start[k] = uniforms[k].value;
}
off.push(apart());
const span = t - 1;
const rate = (k) => (uniforms[k].value - start[k]) / span;
mode.dispose();
process.stdout.write(JSON.stringify({ bpm, speed, fps, beatsGiven: bpm / 60 * speed,
  fills: rate('uB'), sweep: rate('uSweep'), relight: rate('uRelight'), scan: rate('uScan'),
  off, fastest, slowest }) + '\n');
