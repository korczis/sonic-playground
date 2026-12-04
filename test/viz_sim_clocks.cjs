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
// NAN=<from>:<to>[:phase|level] makes the beat clock (or that number of the map's) NaN between
// those seconds; FRAMES=<ms,ms,...> repeats those frame lengths instead of an even rate.
// VIZ_MODE=particles drives that mode instead and prints the fastest its flow, its turn and its tilt
// ran in any frame (units and radians a second).
// VIZ_MODE=fluid drives that mode at <bpm> and <fps> with no kick heard, and prints how many times
// it threw dye on the beat in <seconds>.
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
// The particles' clocks, as the mode hands them to three.js: the flow's phases (a Vector4) and the
// sculpture's rotation.
const seen = { flow: 0, turn: 0, tilt: 0 };
const three = inert();
const vec4s = [];
three.Vector4 = function () {
  this.x = this.y = this.z = this.w = 0;
  this.set = (x, y, z, w) => { Object.assign(this, { x, y, z, w }); seen.flow = x / 0.7; return this; };
  vec4s.push(this);
};
three.Points = function () {
  this.rotation = { set: (x, y) => { seen.tilt = x / 0.35; seen.turn = y; } };
};
const defined = {};
const kit = {
  TRIAD: [], SPLIT: [], ANALOG: [], COMPL: [], BLOOM: [],
  material: (ctx, fs_, uniforms) => ({ uniforms, dispose() {} }),
  pass: (ctx, fs_, uniforms) => ({ u: uniforms, render() {}, dispose() {} }),
  target: () => inert(),
};
const sandbox = { window: { SonicVizGL: { define: (id, spec) => { defined[id] = spec; }, kit }, THREE: three } };
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(process.env.VIZ_SIM || path.join(__dirname, '..', 'static', 'js', 'viz-sim.js'), 'utf8'),
  sandbox, { filename: 'viz-sim.js' });

if (process.env.VIZ_MODE === 'particles') {
  const at = { w: 1920, h: 1080, pace: 1, small: false, renderer: inert(), U: {} };
  const made = defined.particles.build(at);
  const music = { variant: 0, prevVariant: 0, morph: 1, punch: 0, snap: 1, motion: 1, flashGain: 1, pan: 0,
    level: 1, rate: bpm / 120 };
  const worst = { flow: 0, turn: 0, tilt: 0 };
  let was = null;
  // Over the first 2 s the tilt's sine is near its argument, so its slope is the tilt's rate.
  for (let t = 0; t < 2; t += 1 / fps) {
    made.frame({ dt: 1 / fps, t, section: 0, bpm }, { m: music, params: { react: 1, speed, density: 1, warp: 1 } });
    if (was) for (const k of Object.keys(worst)) worst[k] = Math.max(worst[k], (seen[k] - was[k]) * fps);
    was = { ...seen };
  }
  process.stdout.write(JSON.stringify(worst) + '\n');
  process.exit(0);
}
if (process.env.VIZ_MODE === 'fluid') {
  const at = { w: 1920, h: 1080, pace: 1, small: false, renderer: inert(), U: { uBeats: { value: 0 } } };
  const made = defined.fluid.build(at);
  // The splats' slots: the first four Vector4s the mode makes (slot 0 the emitter, 1-2 a throw).
  const slots = vec4s.slice(0, 4);
  // A steady passage the analysis hears no kick in: the punch never rises, the beat runs on.
  const music = { variant: 0, punch: 0, snap: 0, motion: 1, flashGain: 1, pan: 0, level: 1, rate: bpm / 120 };
  let throws = 0;
  for (let f = 0, t = 0; t < seconds; f++, t = f / fps) {
    const phase = (t * bpm / 60) % 1;
    at.U.uBeats.value = t * bpm / 60;
    made.frame({ dt: 1 / fps, t, phase, bpm }, { m: music, params: { react: 1, speed: 1, warp: 1, trails: 0.5 } });
    if (slots[1].w > 0) throws++;
  }
  process.stdout.write(JSON.stringify({ bpm, fps, seconds, throws }) + '\n');
  process.exit(0);
}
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
const apart = () => { const d = uniforms.uB.value - speed * clock; return d - Math.round(d); };
const left = [...jumps];
const lengths = (process.env.FRAMES || '').split(',').filter(Boolean).map((v) => Number(v) / 1000);
const [badFrom, badTo, bad = 'phase'] = (process.env.NAN || '').split(':').map((v, i) => (i < 2 ? Number(v) : v));
let clock = 0;
for (let f = 0, even = h; t < seconds; f++, t += even) {
  even = lengths.length ? lengths[f % lengths.length] : h;
  // Read before the clock moves: the fills and the clock then both stand at the last frame.
  const jump = left.length && t >= left[0][0] ? left.shift()[1] : 0;
  if (jump) off.push(apart());
  const broken = t >= badFrom && t < badTo;
  clock += even * bpm / 60 + jump;
  beats.value = broken && bad === 'phase' ? NaN : clock;
  m.level = broken && bad === 'level' ? NaN : 0.8;
  mode.frame({ dt: even, t, section: 0 }, { m, params });
  if (last !== null) {
    fastest = Math.max(fastest, (uniforms.uB.value - last) / even);
    slowest = Math.min(slowest, (uniforms.uB.value - last) / even);
  }
  last = uniforms.uB.value;
  if (f === Math.round(fps)) for (const k of ['uB', 'uSweep', 'uRelight', 'uScan']) start[k] = uniforms[k].value;
}
off.push(apart());
const span = t - 1;
const finite = [uniforms.uB, uniforms.uSweep, uniforms.uRelight, uniforms.uScan, uniforms.uLit].every((u) => Number.isFinite(u.value));
const rate = (k) => (uniforms[k].value - start[k]) / span;
mode.dispose();
process.stdout.write(JSON.stringify({ bpm, speed, fps, beatsGiven: bpm / 60 * speed,
  fills: rate('uB'), sweep: rate('uSweep'), relight: rate('uRelight'), scan: rate('uScan'),
  off, fastest, slowest, finite, ends: [uniforms.uB.value, uniforms.uSweep.value, uniforms.uRelight.value, uniforms.uScan.value] }) + '\n');
