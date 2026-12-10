// The stage family of club modes (data/visualizer.json, "pack": "stage"): the festival main
// stage, the classics of club lighting and LED, for a projector in a club. Loaded after
// static/js/viz-gl.js, only when one of its modes is shown, and built with SonicVizGL.kit.
//
//   lasers   laser fans and beams through haze: multi-beam fans sweeping on the bar, chases on
//            the beat, a tunnel of beams, a scanned figure; crisp cores, a soft haze scatter.
//            After the laser shows of festival main stages (generic: no one show).
//   beams    moving heads on an overhead truss in haze: volumetric cones, pan chases locked to
//            the beat and the bar, gobo breakups, fans, crosses and scissors.
//            After the moving-head rigs of main stages.
//   ledwall  an LED wall whose pixel pitch shows: spectrum columns as pixels, chases, scans,
//            concentric frames, a pyramid of LEDs, mirrored halves, a section's change a wipe.
//            After the LED pyramid of Daft Punk's Alive 2006/2007 tour (an original picture).
//   chroma   hard-edged colour fields that recompose on the bar (duotones of the key, stripes,
//            discs, rings, split screens), every whole-frame change a wipe, never a cut.
//            After the colour-blocked visuals of Bicep's live shows (2022; an original picture).
//   holo     three depth layers of a holographic stage: a widescreen LED wall at the back, a
//            vast wireframe form on a gauze in the middle, a see-through LED mesh in front,
//            parted by the bass. After holographic festival productions.
//
// Every mode speaks the grammar of static/js/viz-map.js as the core modes do: the palette is the
// key's (tone(), accentC()), brightness rides the slow loudness only (club() exposes by uExpo),
// impulses move, scale and colour, and the light they add is scaled by uFlash; a new section
// draws a new variant, crossfaded or wiped (uVariant, uPrevVariant, uMorph); reduced motion caps
// motion (uMotion). The beat-locked chases ride uLive, how much music is heard (eased, 0 in
// silence and at react 0), so a quiet room shows a resting picture that drifts by the clock; a
// chase's phase is a clock of its own (uChase, chaseStep) that advances with the beats as far as
// music is heard and motion allowed, and never runs backwards. Section parameters come from the
// section's own variant (varyOf) in each of the two pictures a change crossfades or wipes.
// For a projector: club() keeps black black and dithers the gradients, every line is at least
// 2.5 output pixels (stroke(), pxw()), no field is a large grey or white one, nothing allocates
// per frame and nothing reads the GPU back.
(function () {
  'use strict';
  var G = window.SonicVizGL;
  var K = window.SonicVizGL.kit;
  var THREE = window.THREE;

  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
  /** A stable pseudo-random 0..1 from a number (a bar's composition). */
  function rnd(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  /** The frame's step in seconds, as the WebGL clocks take it (a stalled frame held to 0.3 s). */
  function step(a) { return clamp(a.dt || 1 / 60, 0, 0.3); }
  /**
   * How much music is heard, 0..1, eased over a quarter second: the level against its last
   * seconds (as viz-gl.js gates the beat's pulses), times react (0 at react 0: a resting picture).
   * @param {number} was @param {SonicVizScratch} s @param {number} dt
   */
  function live(was, s, dt) {
    var to = Math.min(1, s.params.react) * clamp((s.m.level - 0.1) / 0.5, 0, 1);
    return to + (was - to) * Math.exp(-dt / 0.25);
  }
  /**
   * The chases' clock, in beats modulo 4: it advances by the beats counted since the last frame
   * (at most half a beat a frame; a beat clock that steps back is ignored), as far as music is
   * heard (lv) and motion allowed (reduced motion 0.35), and never runs backwards. A pattern
   * phase-locked as fract(uBeats * k) * uLive jumped back whenever uLive or uMotion were neither
   * 0 nor 1 (a review, 2026-11-29); every pattern of the family reads uChase * k instead, with 4k
   * a whole number of its periods, so the wrap at 4 is seamless.
   * @param {number} chase @param {number} was @param {number} now
   * @param {number} lv @param {number} motion
   */
  function chaseStep(chase, was, now, lv, motion) {
    return (chase + clamp(now - was, 0, 0.5) * lv * motion) % 4;
  }
  // The latest chase phase any mode of the family drew with, for the smoke test's check that it
  // never runs backwards under reduced motion.
  var lastChase = 0;
  /** @type {any} */ (window).SonicVizStage = {
    chaseStep: chaseStep,
    chase: function () { return lastChase; },
  };

  // ---- GLSL every mode of the family shares (after the kit's PRELUDE). --------------------------

  var STAGE = [
    'uniform float uLive, uChase;',
    // A section's own value k of its variant v (uVariant in the new picture, uPrevVariant in the
    // old): varyNow() in an outgoing picture cut its parameters to the new section's at once.
    'float varyOf(float v, float k) { return h1(v * 91.7 + k); }',
    // A colour's saturation pushed out from the grey of its own luminance (a laser, an LED).
    'vec3 vivid(vec3 c, float k) { float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); return max(mix(vec3(l), c, k), 0.0); }',
    'float wrapA(float a) { return mod(a + PI, TAU) - PI; }',
    // A hard edge (inside where d < 0), antialiased over px output pixels.
    'float edgeAA(float d, float px) { float w = pxw(px) * 0.5; return 1.0 - smoothstep(-w, w, d); }',
    // A section's kind among n: this section's and the last one's.
    'float kindNow(float n, float k) { return floor(h1(uVariant * 91.7 + k) * n); }',
    'float kindPrev(float n, float k) { return floor(h1(uPrevVariant * 91.7 + k) * n); }',
    'float morphS() { return smoothstep(0.0, 1.0, uMorph); }',
    // A triangle wave 0..1..0 over a period of 1 (a sweep there and back).
    'float tri(float x) { return 1.0 - abs(2.0 * fract(x) - 1.0); }',
    'float halfW() { return 0.5 * uRes.x / min(uRes.x, uRes.y); }',
    'float segD(vec2 p, vec2 a, vec2 b) {',
    '  vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);',
    '  return length(pa - ba * h);',
    '}',
    // The smoke of the haze at p, drifting slowly by the clock: where it is thick a beam scatters
    // more of its light (0.35 thin .. 1.2 thick).
    'float smoke(vec2 p) { return 0.15 + 1.1 * smoothstep(0.3, 0.72, fbm2(p * 2.3 + vec2(uTime * 0.06, -uTime * 0.09))); }',
    '',
  ].join('\n');

  // ---- lasers. ----------------------------------------------------------------------------------

  // Laser fans from the stage floor or the roof, one beam per direction: the nearest beams of a
  // fan are found from the pixel's angle, so a fan of any count costs three beams a pixel. A beam
  // is a crisp core of at least 2.5 output pixels and a scatter that widens with the distance in
  // the haze. Four looks, one per section: a fan from the floor, two fans crossing from the
  // wings, a tunnel of beams (a cone seen from inside, its mouth a ring), and a scanned figure
  // between two fans from the roof. The fans sweep with the bar; a chase runs across them (a
  // pulse there and back, or every other beam cross-fading) on the beat.
  // Within WCAG 2.3.1 (2026-12-01: 4-9.5 flashes a second at 175 bpm, react 1, density 1, by the
  // concurrent reading, in every look; at most 2 after, at every setting): what lit many beams at
  // once on an impulse is gone (the hats' glints, the kick's accent colour on the middle beams,
  // the tunnel's step and its ring's flare and growth on the kick, the figure's pulse); the
  // chase's alternate beams cross-fade over the beat instead of swapping on it; and, as a fan's
  // sixteen beams sweeping together crossed the haze many times a second, the fans sweep a sixth
  // as far, drift half as far, no longer open on the kick and scatter half as much light.
  var LASERS = [
    'uniform float uN;',
    'float gHaze, gV;',
    // The harmony's three hues, computed once a pixel (tone() three hsv() each; a beam's ink
    // asked for them a dozen times a pixel, and the mode fell to 60% of 1080p).
    'vec3 gT0, gT1, gT2, gAc;',
    'vec3 inkOf(float t) {',
    '  vec3 c = t < 0.5 ? mix(gT0, gT1, t * 2.0) : mix(gT1, gT2, t * 2.0 - 1.0);',
    '  return vivid(c, 1.6);',
    '}',
    'vec3 beam(float perp, float along, vec3 ink) {',
    '  if (along <= 0.0) return vec3(0.0);',
    '  float core = stroke(perp, 2.5);',
    '  float halo = pow(max(0.0, 1.0 - abs(perp) / (4.0 * (0.0056 + along * 0.014))), 3.0);',
    '  float hot = stroke(perp, 1.0);',
    '  return exp(-along * 0.45) * (mix(ink, vec3(1.0), 0.55 * hot) * core * (0.6 + 0.4 * gHaze) + ink * halo * 0.25 * gHaze);',
    '}',
    // Beam k of n, lit by the chase while music is heard.
    'float lit(float k, float n, float side) {',
    '  float t = n > 1.0 ? k / (n - 1.0) : 0.5;',
    '  float x = (t - tri(uChase * 0.25 + side * 0.5)) * 3.5;',
    '  float run = exp(-x * x);',
    '  float alt = 0.5 + 0.5 * cos(PI * (k + uChase + side));',
    '  float pat = mix(run, alt, step(0.5, varyOf(gV, 7.0)));',
    '  return mix(1.0, 0.3 + pat, uLive);',
    '}',
    'vec3 fan(vec2 p, vec2 o, float th, float sp, float n, float side) {',
    '  vec2 d = p - o; float r = length(d);',
    '  float a = wrapA(atan(d.y, d.x) - th);',
    '  float gap = 2.0 * sp / max(n - 1.0, 1.0);',
    '  float k0 = floor((a + sp) / gap + 0.5);',
    '  vec3 c = vec3(0.0);',
    // The nearest beam and its neighbour on this side: two a pixel (a third never lit it).
    '  float side2 = (a + sp) / gap + 0.5 - k0 < 0.5 ? -1.0 : 1.0;',
    '  for (int j = 0; j <= 1; j++) {',
    '    float k = k0 + float(j) * side2;',
    '    if (k < 0.0 || k > n - 1.0) continue;',
    '    float da = a + sp - k * gap;',
    '    c += beam(r * sin(da), r * cos(da), inkOf(n > 1.0 ? k / (n - 1.0) : 0.5)) * lit(k, n, side);',
    '  }',
    '  return c + inkOf(0.5) * exp(-r / pxw(7.0)) * 0.7;',
    '}',
    // A tunnel of beams: a hollow cone of rays from the projector, seen from inside, turning by
    // the clock; where it meets the haze, its mouth, a ring that breathes with the loudness.
    'vec3 tunnel(vec2 p) {',
    '  vec2 d = p - panC() * 0.4; float r = length(d);',
    '  float n = floor(10.0 + uN); float s = TAU / n;',
    '  float a = atan(d.y, d.x) + uTime * 0.2;',
    '  float k = floor(a / s + 0.5); float da = a - k * s;',
    '  float ki = mod(k, n);',
    '  float R = 0.25 + 0.05 * sin(uTime * 0.5) + 0.08 * loud();',
    '  vec3 c = beam(r * sin(da), r * cos(da), inkOf(tri(ki / n * 2.0))) * lit(ki, n, 0.0)',
    '    * (0.35 + 0.75 * smoothstep(0.0, R, r));',
    '  float ring = stroke(r - R, 3.0) + 0.45 * pow(max(0.0, 1.0 - abs(r - R) / pxw(60.0)), 3.0) * gHaze;',
    '  return c + vivid(mix(inkOf(0.5), gAc, 0.4), 1.4) * ring * (0.5 + 0.3 * uLive);',
    '}',
    // A figure scanned by the galvos: x = sin(A t + delta), y = sin(B t), its ratio this
    // section's, its phase drifting so it turns. The method is algoglyph's Lissajous plate
    // (kernels/signal/lissajous.ts, https://korczis.github.io/algoglyph/). The nearest point is
    // found on a polyline of 144 segments, then refined by two Newton steps on (c(t) - q) . c'(t),
    // so the distance is the curve's own and the tight lobes show no corners.
    'vec2 liss(float t, float A, float B, float del) { return vec2(sin(A * t + del), sin(B * t)); }',
    'vec3 figure(vec2 p) {',
    '  vec2 C = vec2(panC().x * 0.4, 0.02);',
    '  float S = (0.25 + 0.06 * loud()) * (1.0 + 0.1 * uPunch * uMotion);',
    '  vec2 q = (p - C) / S;',
    '  if (abs(q.x) > 1.3 || abs(q.y) > 1.3) return vec3(0.0);',
    '  float A = 1.0 + floor(varyOf(gV, 3.0) * 3.0), B = A + 1.0 + floor(varyOf(gV, 4.0) * 2.0);',
    '  float del = uTime * 0.35 + 0.6 * sin(TAU * uBar) * uLive * uMotion;',
    '  float dm = 1e3, tb = 0.0; vec2 last = liss(0.0, A, B, del);',
    '  for (int i = 1; i <= 144; i++) {',
    '    float t = float(i) / 144.0 * TAU;',
    '    vec2 pt = liss(t, A, B, del);',
    '    vec2 pa = q - last, ba = pt - last;',
    '    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);',
    '    float di = length(pa - ba * h);',
    '    if (di < dm) { dm = di; tb = t - (1.0 - h) * TAU / 144.0; }',
    '    last = pt;',
    '  }',
    '  for (int j = 0; j < 2; j++) {',
    '    vec2 c = liss(tb, A, B, del);',
    '    vec2 c1 = vec2(A * cos(A * tb + del), B * cos(B * tb));',
    '    vec2 c2 = vec2(-A * A * c.x, -B * B * c.y);',
    '    float f = dot(c - q, c1), fp = dot(c1, c1) + dot(c - q, c2);',
    '    if (fp > 0.0) tb -= clamp(f / fp, -0.05, 0.05);',
    '  }',
    '  float d = min(dm, length(liss(tb, A, B, del) - q)) * S;',
    '  return inkOf(0.5 + 0.5 * sin(uTime * 0.2)) * (stroke(d, 3.0) * 0.85',
    '    + 0.35 * pow(max(0.0, 1.0 - d / pxw(44.0)), 3.0) * gHaze);',
    '}',
    'vec3 show(float kind, float v, vec2 p) {',
    '  gV = v;',
    '  float hw = halfW();',
    // The sweep, locked to the bar while music is heard; a drift by the clock at rest.
    '  float sw = 0.15 * sin(TAU * uBar) * uLive * uMotion;',
    '  float dr = 0.5 * sin(uTime * 0.31) * (1.0 - 0.6 * uLive);',
    '  float sp = 0.3 + 0.25 * vary(2.0) + 0.1 * loud();',
    '  float x0 = panC().x * 0.5;',
    '  if (kind < 0.5) return fan(p, vec2(x0, -0.58), PI * 0.5 + 0.45 * (dr + sw), sp, uN, 0.0);',
    '  if (kind < 1.5) {',
    '    return fan(p, vec2(-hw * 0.95, -0.58), PI * 0.5 - 0.55 + 0.38 * (dr + sw), sp * 0.75, uN, 0.0)',
    '      + fan(p, vec2(hw * 0.95, -0.58), PI * 0.5 + 0.55 - 0.38 * (dr + sw), sp * 0.75, uN, 1.0);',
    '  }',
    '  if (kind < 2.5) return tunnel(p);',
    '  float m = max(4.0, floor(uN * 0.5));',
    '  return figure(p) + 0.8 * (fan(p, vec2(-hw * 0.7, 0.58), -PI * 0.5 + 0.3 * (dr + sw), sp * 0.6, m, 0.0)',
    '    + fan(p, vec2(hw * 0.7, 0.58), -PI * 0.5 - 0.3 * (dr + sw), sp * 0.6, m, 1.0));',
    '}',
    'void main() {',
    '  vec2 p = centred(vUv);',
    '  gHaze = smoke(p);',
    '  gT0 = tone(-1.0); gT1 = tone(0.0); gT2 = tone(1.0); gAc = accentC();',
    '  float kn = kindNow(4.0, 5.0), kp = kindPrev(4.0, 5.0);',
    '  vec3 c = show(kn, uVariant, p);',
    // The old picture is drawn while it still shows (past 95% of the morph it is under 1%).
    '  if (uMorph < 0.95) c = mix(show(kp, uPrevVariant, p), c, morphS());',
    '  gl_FragColor = vec4(club(c * 0.9, vUv), 1.0);',
    '}',
  ];

  // ---- beams. -----------------------------------------------------------------------------------

  // Moving heads in a row on a truss above the frame, each a wide shaft of light into the haze
  // (never a laser's line): its edge soft over its outer two fifths, a hotter core, the gobo's
  // breakup turning inside it (sharp only where its spokes are wide enough not to shimmer), the
  // lens a bright point. Their pans follow one of four patterns locked to the bar (a fan that
  // opens and closes, a cross, a wave along the truss, a scissor of alternate heads), the
  // pattern this section's, and the heads swing over to a new section's pattern rather than
  // jump; a chase lights them on the beat; a kick snaps the beams narrower and a little brighter.
  // Within WCAG 2.3.1 (2026-12-01: 6.5-8 flashes a second at 175 bpm, react 1, density 1, by the
  // concurrent reading; 1-1.5 after): the pans swing half as far, the gobo's breakup is fixed
  // in the stage, not in the beam (a beam sweeping at the bar's pace carried its spokes over the
  // haze at about 13 a second), and the alternate heads of the chase cross-fade over the beat
  // instead of swapping on it.
  var BEAMS = [
    'uniform float uN;',
    'float gHaze;',
    'float panOf(float kind, float u, float i) {',
    '  float b = TAU * uBar; float c = u - 0.5;',
    '  if (kind < 0.5) return c * 1.8 * (0.5 + 0.5 * sin(b));',
    '  if (kind < 1.5) return -sign(c) * (0.25 + 0.4 * (0.5 + 0.5 * sin(b)));',
    '  if (kind < 2.5) return 0.6 * sin(b + u * TAU * 0.75);',
    '  return (0.15 + 0.5 * sin(b)) * (mod(i, 2.0) * 2.0 - 1.0);',
    '}',
    // The section's parameters crossfade with its pans (varyOf in both, mixed by the morph): the
    // chase's pattern and the gobo's spoke count and depth morph rather than cut.
    'float secP(float k) { return mix(varyOf(uPrevVariant, k), varyOf(uVariant, k), morphS()); }',
    'float lit(float i, float u) {',
    '  float x = (u - tri(uChase * 0.25)) * 4.0;',
    '  float run = 0.3 + 0.7 * exp(-x * x);',
    '  float alt = 0.25 + 0.75 * (0.5 + 0.5 * cos(PI * (i + uChase)));',
    '  float pat = mix(mix(run, alt, step(0.5, varyOf(uPrevVariant, 6.0))),',
    '    mix(run, alt, step(0.5, varyOf(uVariant, 6.0))), morphS());',
    '  return mix(1.0, pat, uLive) * (1.0 + 0.45 * uPunch * uFlash);',
    '}',
    'vec3 head(vec2 p, float i, float n, float kn, float kp) {',
    '  float u = (i + 0.5) / n;',
    '  vec2 o = vec2(mix(-halfW() * 0.9, halfW() * 0.9, u), 0.47);',
    '  float pan = mix(0.4 * sin(uTime * 0.35 + u * 4.0),',
    '    mix(panOf(kp, u, i), panOf(kn, u, i), morphS()), 0.5 * uLive * uMotion);',
    '  vec2 d = p - o; float r = length(d);',
    '  float a = wrapA(atan(d.y, d.x) + PI * 0.5 - pan);',
    '  vec3 ink = vivid(tone(u * 2.0 - 1.0), 1.8);',
    '  float on = lit(i, u);',
    '  vec3 lens = ink * exp(-r / pxw(7.0)) * on;',
    '  float w = (0.07 + 0.04 * vary(3.0)) * (1.0 - 0.28 * uPunch * uMotion);',
    '  float aa = pxw(1.5) / max(r, 1e-3);',
    '  float cone = 1.0 - smoothstep(w * 0.6 - aa, w + aa, abs(a));',
    '  if (cone <= 0.0) return lens;',
    '  float core = exp(-abs(a) / w * 2.2);',
    '  float hot = exp(-abs(a) * r / pxw(3.0)) * 0.5;',
    '  float gk = mix(2.0 + floor(varyOf(uPrevVariant, 4.0) * 3.0), 2.0 + floor(varyOf(uVariant, 4.0) * 3.0), morphS());',
    '  float g = 0.5 + 0.5 * cos((a + pan) / w * PI * gk + uTime * 1.6 * (mod(i, 2.0) * 2.0 - 1.0));',
    '  float gobo = mix(1.0, smoothstep(0.3, 0.7, g), smoothstep(0.06, 0.3, r) * (0.4 + 0.5 * secP(5.0)));',
    '  return mix(ink, vec3(1.0), hot) * cone * (0.3 + 0.9 * core) * gobo * exp(-r * 0.5) * (0.3 + 0.7 * gHaze) * on * 1.25 + lens;',
    '}',
    'void main() {',
    '  vec2 p = centred(vUv);',
    '  gHaze = smoke(p);',
    '  float kn = kindNow(4.0, 5.0), kp = kindPrev(4.0, 5.0);',
    '  vec3 c = vec3(0.0);',
    '  for (int i = 0; i < 16; i++) {',
    '    if (float(i) >= uN) break;',
    '    c += head(p, float(i), uN, kn, kp);',
    '  }',
    '  gl_FragColor = vec4(club(c, vUv), 1.0);',
    '}',
  ];

  // ---- ledwall. ---------------------------------------------------------------------------------

  // An LED wall: the picture is computed once per LED (its centre), and every LED is a round
  // emitter with a dark gap round it (a third of the cell), so the pixel pitch shows (rows from
  // the detail control, an LED at least about 12 output pixels at 1080p). Five contents, one per
  // section, each new section wiping in column by column behind a bright front: the spectrum
  // as columns of LEDs from the centre line (mirrored halves), diagonal chase heads with
  // decaying tails, scanning bars, concentric frames running out on the beat, and a pyramid of
  // LEDs whose two faces run with stripes; under each, the mirrored spectrum columns at 30% in
  // the key's own hue; a kick zooms the content; the hats sparkle a few single LEDs. No text.
  var LEDWALL = [
    'uniform float uRows, uZoomK, uKickE;',
    // The spectrum as columns from the centre line, mirrored: the base of every content, at 30%.
    'vec3 columns(vec2 q, float pitch) {',
    '  float bx = abs(q.x) / halfW();',
    '  float h = 0.05 + 0.4 * spec(0.03 + 0.85 * bx) * (0.6 + 0.4 * loud());',
    '  float y = abs(q.y);',
    '  return vivid(tone(0.0), 2.6) * step(y, h);',
    '}',
    'vec3 wall(float kind, float v, vec2 q, vec2 cell, float pitch) {',
    '  float hw = halfW();',
    // A kick's growth is motion, and its light share follows the flash gain.
    '  float kick = uKickE * uMotion * mix(0.4, 1.0, uFlash);',
    '  if (kind < 0.5) {',
    '    float bx = abs(q.x) / hw;',
    '    float h = (0.05 + 0.4 * spec(0.03 + 0.85 * bx) * (0.6 + 0.4 * loud())) * (1.0 + kick);',
    '    float y = abs(q.y);',
    '    float on = step(y, h);',
    '    float cap = step(abs(y - h - pitch), pitch * 0.5);',
    '    return vivid(tone(y / 0.5 * 2.0 - 1.0), 2.6) * on + accentC() * 0.75 * cap;',
    '  }',
    '  if (kind < 1.5) {',
    // Chase heads with decaying tails, running out diagonally on the beat.
    '    float k = 2.0 + floor(varyOf(v, 8.0) * 3.0);',
    '    float dg = (abs(q.x) + q.y * (varyOf(v, 9.0) < 0.5 ? 1.0 : -1.0)) * k;',
    '    float ph = fract(dg - uChase * 0.5 - uTime * 0.12);',
    '    float tail = 1.0 - ph;',
    '    float on = max(step(ph, 0.08 + 0.1 * kick), tail * tail * tail * tail * 0.8);',
    '    return vivid(tone(sin(q.x * 2.0 + uTime * 0.2)), 2.6) * on;',
    '  }',
    '  if (kind < 2.5) {',
    // Scanning bars, mirrored: two rows sweeping out from the centre line and back every two
    // beats, two pairs of columns sweeping across every four, a trail behind each.
    '    float ys = 0.48 * mix(0.5 + 0.45 * sin(uTime * 0.3), tri(uBeats * 0.5), uLive * uMotion);',
    '    float xs = hw * mix(0.5 + 0.4 * sin(uTime * 0.23), tri(uBeats * 0.25), uLive * uMotion);',
    '    float bw = pitch * (5.0 + 3.0 * kick);',
    '    float hy = pow(max(0.0, 1.0 - abs(abs(q.y) - ys) / bw), 1.5);',
    '    float vx = max(pow(max(0.0, 1.0 - abs(abs(q.x) - xs) / bw), 1.5),',
    '      pow(max(0.0, 1.0 - abs(abs(q.x) - (hw - xs)) / bw), 1.5));',
    '    return vivid(tone(-0.8), 2.6) * hy + vivid(tone(0.8), 2.6) * vx * (1.0 - 0.5 * hy);',
    '  }',
    '  if (kind < 3.5) {',
    '    float d = max(abs(q.x) * 0.56, abs(q.y));',
    // Frames running out one period every two beats (a beat each ran at 3 Hz at 175 bpm), each
    // a bright head and a decaying tail.
    '    float ph = fract(d * (4.0 + 2.0 * varyOf(v, 10.0)) - uChase * 0.5 - uTime * 0.1);',
    '    float tail = 1.0 - ph;',
    '    float on = max(step(ph, 0.1 + 0.15 * kick), tail * tail * tail * 0.6);',
    '    return vivid(tone(cos(d * 9.0 - uTime * 0.3)), 2.6) * on;',
    '  }',
    // The pyramid: its apex near the top, its base near the bottom, the faces either side of the
    // ridge in two of the harmony's hues, stripes running up them on the beat, its edges in the
    // accent; a few LEDs of the sky around it twinkle.
    '  float apex = 0.42, base = -0.44, half_ = 0.86 * (1.0 + 0.08 * kick);',
    '  float t = (q.y - base) / (apex - base);',
    '  float wAt = (1.0 - t) * half_;',
    '  float inside = step(abs(q.x), wAt) * step(0.0, t) * step(t, 1.0);',
    '  float st = fract(t * 6.0 - uChase * 0.5 - uTime * 0.1);',
    '  float edge = step(abs(abs(q.x) - wAt), pitch * 0.75) * step(0.0, t) * step(t, 1.0)',
    '    + step(abs(q.y - base), pitch * 0.5) * step(abs(q.x), half_);',
    '  vec3 face = vivid(q.x < 0.0 ? tone(-0.9) : tone(0.9), 2.6);',
    '  float star = step(0.985, hash(cell * 0.37 + 3.1)) * (0.5 + 0.5 * sin(uTime * 2.0 + hash(cell) * TAU));',
    '  return face * inside * (0.12 + 0.88 * step(st, 0.34)) + accentC() * 0.8 * min(edge, 1.0)',
    '    + tone(0.0) * star * 0.5 * (1.0 - inside);',
    '}',
    'void main() {',
    '  vec2 p = centred(vUv);',
    '  float pitch = 1.0 / uRows;',
    '  vec2 g = p / pitch; vec2 cell = floor(g); vec2 f = fract(g) - 0.5;',
    '  vec2 q = (cell + 0.5) * pitch;',
    '  float aa = pxw(1.2) / pitch;',
    '  float dd = length(f) - 0.36;',
    '  float led = 1.0 - smoothstep(-aa, aa, dd);',
    // A little of an LED's light bleeds round it, gone before the middle of the gap (it lit
    // every gap of a busy wall: the darkest tenth at 15/255).
    '  float bl = max(0.0, 1.0 - max(dd, 0.0) / 0.08);',
    '  float bleed = bl * bl * 0.1;',
    '  float kn = kindNow(5.0, 5.0), kp = kindPrev(5.0, 5.0);',
    // A kick zooms the content (not the LEDs) a little, eased in over a few frames (at once, a
    // zoom moved half the wall's LEDs in one frame, as a cut does).
    '  vec2 qz = q * (1.0 - uZoomK * uMotion);',
    '  vec3 c = wall(kn, uVariant, qz, cell, pitch);',
    '  if (uMorph < 0.999) {',
    '    float front = mix(-halfW() - pitch, halfW() + pitch, morphS());',
    '    if (q.x > front) c = wall(kp, uPrevVariant, qz, cell, pitch);',
    '    c += accentC() * 0.7 * step(abs(q.x - front), pitch * 0.5);',
    '  }',
    '  c = max(c, columns(qz, pitch) * 0.3);',
    '  c += accentC() * step(0.993, hash(cell + mod(floor(uTime * 15.0), 997.0))) * uShimmer * uFlash;',
    '  gl_FragColor = vec4(club(c * (led + bleed), vUv), 1.0);',
    '}',
  ];

  // ---- chroma. ----------------------------------------------------------------------------------

  // Hard-edged colour fields: a composition is a duotone of the key's harmony (two hues brought
  // to one luminance, and the accent) on black, one of six kinds (a split screen with a sliced
  // disc, stripes, rings, quadrants, wedges, sliding bars), its counts from the symmetry
  // control. The composition is drawn anew on the bar (uSeedA the last bar's, uSeedB this one's,
  // chosen in the script), only while music is heard, and every change is a wipe (left to
  // right, top down, an iris or a diagonal; a slide moved every cell of the frame at once)
  // behind a bright front (uWipe its progress, uWipeK its kind), never a cut. Within the bar the
  // stripes slide by the clock, the rings run out on the beat, a kick swells the disc and the
  // rings and a snare shifts the slices.
  var CHROMA = [
    'uniform float uSeedA, uSeedB, uWipe, uWipeK;',
    'vec3 comp(float seed, vec2 p) {',
    '  float kind = floor(h1(seed * 13.1 + 1.0) * 6.0);',
    '  float s2 = h1(seed * 7.7 + 2.0), s3 = h1(seed * 3.3 + 3.0);',
    '  vec3 A = vivid(even(tone(-1.0)), 2.2) * 0.3, B = vivid(even(tone(1.0)), 2.2) * 0.3, X = vivid(even(accentC()), 2.0) * 0.4;',
    '  if (s3 < 0.5) { vec3 t = A; A = B; B = t; }',
    '  float n = floor(uSymmetry);',
    '  float hw = halfW();',
    '  float kick = (0.08 * uPunch + 0.04 * uSnap) * uMotion;',
    // A snare nudges the stripes and bars a little; a whole period's jump recomposed the field
    // in one frame.
    '  float slide = 0.012 * uSnap * uMotion;',
    '  if (kind < 0.5) {',
    // A split screen: one side a field, the other black with a disc sliced by bars.
    '    float xs = (s2 - 0.5) * hw * 0.7;',
    '    float side = s2 < 0.5 ? 1.0 : -1.0;',
    '    vec3 c = A * edgeAA((p.x - xs) * side, 1.5);',
    '    vec2 dc = p - vec2(xs - side * hw * 0.45, 0.0);',
    '    float R = 0.3 * (1.0 + kick);',
    '    float bars = edgeAA((abs(fract(p.y * n * 1.3 + uTime * 0.15 + slide * 8.0) - 0.5) - 0.29) / (n * 1.3), 1.5);',
    '    c = mix(c, B * bars, edgeAA(length(dc) - R, 1.5));',
    '    return c;',
    '  }',
    '  if (kind < 1.5) {',
    // Stripes at this bar's angle, sliding; every third in the second hue.
    '    float an = floor(s2 * 4.0) * PI * 0.25;',
    '    float v = dot(p, vec2(cos(an), sin(an))) * n * 0.9 + uTime * 0.25 + slide * 6.0;',
    '    float id = floor(v), fv = fract(v);',
    '    float on = edgeAA((abs(fv - 0.5) - 0.24) / (n * 0.9), 1.5);',
    '    return (mod(id, 3.0) < 0.5 ? B : A) * on;',
    '  }',
    '  if (kind < 2.5) {',
    // Rings round a centre off the middle, running out a ring every two beats; black beyond.
    '    vec2 C = vec2((s2 - 0.5) * hw, 0.0);',
    // A kick swells the rings' reach and the centre, never their phase (scaled, every ring
    // flipped colour at once).
    '    float r = length(p - C);',
    '    float v = r * n * 1.1 - uChase * 0.5 - uTime * 0.05;',
    '    float on = edgeAA((abs(fract(v) - 0.5) - 0.25) / (n * 1.1), 1.5) * edgeAA(r - 0.75 * (1.0 + kick), 1.5);',
    '    return (mod(floor(v), 2.0) < 0.5 ? A : B) * on + X * edgeAA(r - 0.05 * (1.0 + 2.0 * kick), 1.5);',
    '  }',
    '  if (kind < 3.5) {',
    // Quadrants: two fields and two black about a crossing off the middle, a disc of the accent
    // at the crossing.
    '    vec2 C = vec2((s2 - 0.5) * hw * 0.6, (s3 - 0.5) * 0.3);',
    '    vec2 d = p - C;',
    '    float qa = edgeAA(-d.x, 1.5) * edgeAA(-d.y, 1.5), qb = edgeAA(d.x, 1.5) * edgeAA(d.y, 1.5);',
    '    vec3 c = A * qa + B * qb;',
    '    return mix(c, X, edgeAA(length(d) - 0.1 * (1.0 + 2.5 * kick), 1.5));',
    '  }',
    '  if (kind < 4.5) {',
    // Wedges round the middle, the symmetry's count, alternate wedges black, turning slowly.
    '    float a = atan(p.y, p.x) + uTime * 0.08 + uTurn * TAU / n * 0.5 * uMotion;',
    '    float w = fract(a / TAU * n);',
    '    float id = floor(a / TAU * n);',
    '    float on = edgeAA((abs(w - 0.5) - 0.25) * TAU / n * length(p), 1.5) * edgeAA(length(p) - 0.62 * (1.0 + kick), 1.5);',
    '    return (mod(id, 2.0) < 0.5 ? A : B) * on;',
    '  }',
    // Bars: horizontal bands, each a field reaching in from alternate sides to its own length.
    '  float bandN = max(3.0, floor(n * 0.75));',
    '  float y = (p.y + 0.5) * bandN; float id = floor(y);',
    '  float dir = mod(id, 2.0) < 0.5 ? 1.0 : -1.0;',
    '  float len = (0.25 + 0.6 * h1(id + seed * 17.0)) * hw * 2.0 + 0.15 * sin(uTime * 0.4 + id) + slide * 3.0;',
    '  float gapY = abs(fract(y) - 0.5) - 0.38;',
    '  float on = edgeAA(dir * p.x + hw - len, 1.5) * edgeAA(gapY / bandN, 1.5);',
    '  return (mod(id, 3.0) < 0.5 ? B : A) * on;',
    '}',
    'void main() {',
    '  vec2 p = centred(vUv);',
    '  float hw = halfW();',
    '  vec3 c;',
    '  if (uWipe >= 1.0) c = comp(uSeedB, p);',
    '  else {',
    '    float w = smoothstep(0.0, 1.0, uWipe);',
    '    float d;',
    '    if (uWipeK < 0.5) d = p.x - mix(-hw - 0.02, hw + 0.02, w);',
    '    else if (uWipeK < 1.5) d = (0.52 - w * 1.04) - p.y;',
    '    else if (uWipeK < 2.5) d = length(p) - w * (hw * 1.15);',
    '    else d = (p.x + p.y * 0.6) - mix(-hw - 0.32, hw + 0.32, w);',
    '    c = mix(comp(uSeedA, p), comp(uSeedB, p), edgeAA(d, 1.5));',
    '    c += even(accentC()) * 0.7 * stroke(d, 4.0);',
    '  }',
    '  gl_FragColor = vec4(club(c, vUv), 1.0);',
    '}',
  ];

  // ---- holo. ------------------------------------------------------------------------------------

  // The middle layer: a vast wireframe form (an icosphere whose every triangle draws its edges at
  // a constant 2-3 output pixels from its barycentric coordinates, at any render scale),
  // projected on a gauze, drawn additively into a buffer of its own; its far side dim. Its
  // shape is this section's (a sphere, a star, a crystal), crossfaded; it swells with its band,
  // the beat and a kick, and it emerges: a bright front scans the new section's form in from
  // the bottom up.
  var HOLO_VS = [
    'attribute vec3 bary;',
    'uniform float uTime, uPulse, uPunch, uSnap, uMotion, uVariant, uPrevVariant, uMorph, uReact;',
    'uniform sampler2D uSpec;',
    'varying vec3 vB; varying float vH; varying float vDepth; varying float vY; varying vec2 vUv;',
    'float hv(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }',
    'vec3 form(vec3 n, float v) {',
    '  float k = floor(hv(v * 91.7 + 11.0) * 3.0);',
    '  if (k < 0.5) return n * (1.0 + 0.05 * sin(n.y * 6.0 + uTime));',
    '  if (k < 1.5) return n * (0.8 + 0.55 * abs(sin(n.x * 3.0 + uTime * 0.3) * sin(n.y * 3.0) * sin(n.z * 3.0 + 1.0)));',
    '  return n / max(abs(n.x), max(abs(n.y), abs(n.z))) * 0.72;',
    '}',
    'void main() {',
    '  vec3 n = normalize(position);',
    '  vec3 P = mix(form(n, uPrevVariant), form(n, uVariant), smoothstep(0.0, 1.0, uMorph));',
    '  float sp = texture2D(uSpec, vec2(n.y * 0.4 + 0.45, 0.25)).r * min(uReact, 1.5);',
    '  P *= 1.0 + 0.1 * sp + (0.05 * uPulse + 0.08 * uPunch + 0.04 * uSnap) * uMotion;',
    '  vB = bary; vH = n.y; vY = P.y; vUv = vec2(0.0);',
    '  vec4 mv = modelViewMatrix * vec4(P, 1.0);',
    '  vDepth = -mv.z;',
    '  gl_Position = projectionMatrix * mv;',
    '}',
  ];
  var HOLO_FORM = [
    'varying vec3 vB; varying float vH; varying float vDepth; varying float vY;',
    'void main() {',
    '  float e = min(vB.x, min(vB.y, vB.z));',
    '  float w = fwidth(e);',
    '  float lw = max(1.2, 2.4 * uRes.y / 1080.0);',
    '  float ln = 1.0 - smoothstep(w * lw * 0.45, w * lw, e);',
    '  float halo = exp(-e / max(w * lw * 3.0, 1e-4)) * 0.22;',
    // Most of a triangle is empty: discarded before its colour is worked out (overdraw of a
    // large form at zoom 2 dropped the picture to 60% of 1080p).
    '  if (ln + halo < 0.004) discard;',
    // The far side of the form is dimmer, as a gauze holds back what is behind the image.
    '  float near = clamp(1.7 - vDepth * 0.42, 0.08, 1.0);',
    // A new section's form is scanned in from the bottom up.
    '  float scan = mix(-1.6, 1.6, smoothstep(0.0, 1.0, uMorph));',
    '  float shown = 1.0 - smoothstep(scan - 0.05, scan + 0.05, vY);',
    '  float front = exp(-abs(vY - scan) * 14.0) * (1.0 - smoothstep(0.98, 1.0, uMorph));',
    '  vec3 ink = vivid(mix(tone(vH), accentC(), 0.2 + 0.35 * front), 1.9);',
    // The form keeps its light through a change (it fell to a quarter): only the scan's front
    // says that it emerges.
    '  gl_FragColor = vec4(ink * (ln + halo) * near * (0.9 + 0.1 * shown + 1.2 * front) * 0.6, 1.0);',
    '}',
  ];
  // The composite: the back wall (a widescreen band of coarse LEDs: the spectrum from its centre
  // line, mirrored, waves running out), the gauze's image (the form, diffused by its own mipmaps,
  // with soft scan lines six pixels apart and a slow scanning band; the gauze holds back the wall
  // behind its image), and the front mesh (a sparse grid of small LEDs, curtains of light falling
  // by the clock, a chase on the beat, the hats glinting); the bass parts the three (uPar).
  var HOLO_COMP = [
    'uniform sampler2D uHolo; uniform vec2 uPar;',
    'vec3 backWall(vec2 p) {',
    '  float hw = halfW(), H = 0.3;',
    '  if (abs(p.y) > H || abs(p.x) > hw) return vec3(0.0);',
    '  float pitch = 0.6 / 46.0;',
    '  vec2 g = p / pitch; vec2 cell = floor(g); vec2 f = fract(g) - 0.5;',
    '  vec2 q = (cell + 0.5) * pitch;',
    '  float led = 1.0 - smoothstep(0.3, 0.3 + pxw(1.2) / pitch, max(abs(f.x), abs(f.y)));',
    '  float bx = abs(q.x) / hw;',
    '  float s = spec(0.04 + 0.8 * bx);',
    '  float bar = step(abs(q.y), 0.02 + s * H * 0.85);',
    '  float wv = 0.5 + 0.5 * sin(bx * 14.0 - uTime * 1.4 - uChase * TAU);',
    '  vec3 ink = vivid(tone(1.0 - bx * 2.0), 2.0);',
    '  return ink * led * (0.5 * bar * (0.5 + 0.5 * wv) + 0.08 * wv * (1.0 - bar));',
    '}',
    'vec3 frontMesh(vec2 p) {',
    '  float pitch = 1.0 / 28.0;',
    '  vec2 g = p / pitch; vec2 cell = floor(g); vec2 f = (fract(g) - 0.5) * pitch;',
    '  float dot_ = 1.0 - smoothstep(max(pxw(1.0), 2.2 / 1080.0), max(pxw(2.0), 3.7 / 1080.0), length(f));',
    '  float sp = 0.5 + h1(cell.x * 1.37) * 0.9;',
    '  float y = fract(cell.y * pitch * 0.7 + uTime * 0.25 * sp + h1(cell.x * 3.1));',
    // Which columns rain changes every ten units of the clock, faded over the last fifth.
    '  float ep = uTime * 0.1;',
    '  float on = mix(step(0.45, h1(cell.x * 7.7 + floor(ep))), step(0.45, h1(cell.x * 7.7 + floor(ep) + 1.0)),',
    '    smoothstep(0.8, 1.0, fract(ep)));',
    '  float rain = smoothstep(0.7, 1.0, y) * on;',
    '  float chase = step(0.5, fract(cell.x / 8.0 - uChase * 0.5));',
    '  float glint = step(0.99, hash(cell + mod(floor(uTime * 14.0), 997.0))) * uShimmer * uFlash;',
    '  float lit = rain * (0.55 + 0.45 * mix(1.0, chase, uLive)) + glint;',
    '  return vivid(mix(accentC(), tone(1.0), 0.4), 1.3) * dot_ * lit * 0.55;',
    '}',
    'void main() {',
    '  vec2 p = centred(vUv);',
    '  vec3 c = backWall(p - uPar * 0.45) * 0.4;',
    '  vec3 h = texture2D(uHolo, vUv).rgb;',
    '  h += (textureLod(uHolo, vUv, 2.5).rgb * 0.25 + textureLod(uHolo, vUv, 4.5).rgb * 0.15) * uGlow;',
    // Scan lines six pixels apart at 1080p, in the picture's own units (as wide at any render
    // scale); a slow scanning band that enters and leaves off the screen.
    '  float lines = 0.8 + 0.2 * sin(p.y / pxw(6.0) * TAU);',
    '  float by = (vUv.y - (-0.5 + 2.0 * fract(uTime * 0.12))) * 5.0;',
    '  float band = exp(-by * by);',
    '  h *= lines * (0.85 + 0.45 * band);',
    '  c = c * (1.0 - 0.6 * clamp(dot(h, vec3(0.333)) * 2.0, 0.0, 1.0)) + h;',
    '  c += frontMesh(p + uPar);',
    '  gl_FragColor = vec4(club(c, vUv), 1.0);',
    '}',
  ];

  // ---- The modes. -------------------------------------------------------------------------------

  /** A one-pass mode of this family: the fragment and its own uniforms, set each frame by `set`. */
  function single(frag, own, set) {
    return function (ctx) {
      var u = Object.assign({ uLive: { value: 0 }, uChase: { value: 0 } }, own());
      var p = K.pass(ctx, STAGE + frag.join('\n'), u);
      var lv = 0, beats = ctx.U.uBeats.value;
      return {
        frame: function (a, s) {
          var dt = step(a);
          lv = live(lv, s, dt);
          p.u.uLive.value = lv;
          lastChase = chaseStep(p.u.uChase.value, beats, ctx.U.uBeats.value, lv, s.m.motion);
          p.u.uChase.value = lastChase;
          beats = ctx.U.uBeats.value;
          set(p.u, a, s, dt, lv);
          p.render(null);
        },
        resize: function () {},
        dispose: function () { p.dispose(); },
      };
    };
  }

  G.define('lasers', {
    palette: [0.3, K.TRIAD],
    heavy: true,
    build: single(LASERS, function () { return { uN: { value: 16 } }; }, function (u, a, s) {
      u.uN.value = Math.round(6 + 10 * s.params.density);
    }),
  });

  G.define('beams', {
    palette: [0.82, K.ANALOG],
    build: single(BEAMS, function () { return { uN: { value: 8 } }; }, function (u, a, s) {
      u.uN.value = Math.min(16, Math.round(4 + 4 * s.params.density));
    }),
  });

  G.define('ledwall', {
    palette: [0.88, K.SPLIT],
    build: single(LEDWALL, function () {
      return { uRows: { value: 36 }, uZoomK: { value: 0 }, uKickE: { value: 0 } };
    }, function (u, a, s, dt) {
      u.uRows.value = Math.round(18 + 18 * s.params.detail);
      // The kick's zoom of the content (5% at most) and its growth of the shapes, each in over
      // 60 ms and out over 250 ms: at once, they moved half the wall's LEDs in one frame.
      var rr = Math.min(1, s.params.react);
      var z = 0.05 * s.m.punch * rr, k = (0.18 * s.m.punch + 0.1 * s.m.snap) * rr;
      u.uZoomK.value = z + (u.uZoomK.value - z) * Math.exp(-dt / (z > u.uZoomK.value ? 0.06 : 0.25));
      u.uKickE.value = k + (u.uKickE.value - k) * Math.exp(-dt / (k > u.uKickE.value ? 0.06 : 0.25));
    }),
  });

  // The bar's composition is chosen here: a new one on every bar line while music is heard,
  // wiped in over 45% of the bar; at react 0, which follows no music and no tempo, a new one
  // every 16 s of real time, wiped in over 1.2 s. A bar line that comes while a wipe is still
  // under way is passed over: the bar jumps when its count re-elects the downbeat or restarts
  // (static/js/viz-audio.js count()), and a new composition there swapped the wipe's part still
  // showing the old one in one frame (48-58% of the cells at 60 fps, smoke 'viz chroma wipes').
  G.define('chroma', {
    palette: [0.05, K.ANALOG],
    build: function (ctx) {
      var bar = 0, n = 1, rest = 0;
      return single(CHROMA, function () {
        return { uSeedA: { value: 0.37 }, uSeedB: { value: 0.37 },
          uWipe: { value: 1 }, uWipeK: { value: 0 } };
      }, function (u, a, s, dt, lv) {
        var m = s.m, still = s.params.react === 0;
        rest = still ? rest + dt : 0;
        if (u.uWipe.value >= 1 && ((!still && (a.bar || 0) < bar - 0.5 && lv > 0.5) || rest > 16)) {
          rest = 0;
          n += 1;
          u.uSeedA.value = u.uSeedB.value;
          u.uSeedB.value = rnd(n * 1.618 + m.variant * 97) * 10;
          u.uWipeK.value = Math.floor(rnd(n * 2.71 + 5) * 4);
          u.uWipe.value = 0;
        }
        bar = a.bar || 0;
        var len = still ? 1.2 : 0.45 * 4 * 60 / (120 * m.rate);
        u.uWipe.value = Math.min(1, u.uWipe.value + dt / len);
      })(ctx);
    },
  });

  G.define('holo', {
    palette: [0.52, K.SPLIT],
    build: function (ctx) {
      var lvU = { value: 0 };
      var scene = new THREE.Scene();
      var cam = new THREE.PerspectiveCamera(42, ctx.w / ctx.h, 0.05, 50);
      var geo = new THREE.IcosahedronGeometry(1, 3);
      var count = geo.attributes.position.count;
      var bary = new Float32Array(count * 3);
      for (var i = 0; i < count; i++) bary[i * 3 + (i % 3)] = 1;
      geo.setAttribute('bary', new THREE.BufferAttribute(bary, 3));
      var mat = new THREE.ShaderMaterial({
        vertexShader: HOLO_VS.join('\n'), fragmentShader: K.PRELUDE + STAGE + HOLO_FORM.join('\n'),
        uniforms: Object.assign({}, ctx.U, { uLive: lvU }),
        transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        depthTest: false, depthWrite: false,
      });
      var form = new THREE.Mesh(geo, mat);
      form.frustumCulled = false;
      scene.add(form);
      var chU = { value: 0 };
      mat.uniforms.uChase = chU;
      var comp = K.pass(ctx, STAGE + HOLO_COMP.join('\n'),
        { uHolo: { value: null }, uLive: lvU, uChase: chU, uPar: { value: new THREE.Vector2() } });
      var rt = null, lv = 0, spin = 0, par = 0, beats = ctx.U.uBeats.value;
      function make(W, H) {
        if (rt) rt.dispose();
        rt = K.target(ctx, W, H, false, true);
      }
      make(ctx.w, ctx.h);
      return {
        frame: function (a, s) {
          var m = s.m, dt = step(a), t = ctx.U.uTime.value, rr = Math.min(1, s.params.react);
          lv = live(lv, s, dt);
          lvU.value = lv;
          chU.value = lastChase = chaseStep(chU.value, beats, ctx.U.uBeats.value, lv, m.motion);
          beats = ctx.U.uBeats.value;
          // The form turns at the tempo's pace (as far as react follows the music: at react 0 at
          // a resting pace), faster as the passage is loud; vast, as far as the zoom and the
          // loudness take it (zoom 2 at the unit form, never filling the frame).
          var loud = clamp((m.exposure - 0.4) / 0.6, 0, 1);
          var rate = 1 + (m.rate - 1) * rr;
          spin += dt * ctx.pace * rate * 0.22 * (0.6 + 0.8 * loud * rr + 0.4 * (1 - rr)) * m.motion;
          form.rotation.set(0.35 * Math.sin(t * 0.13), spin, 0.12 * Math.sin(t * 0.07));
          form.scale.setScalar((0.5 + 0.25 * s.params.zoom) * (0.95 + 0.15 * loud * rr));
          // The bass parts the layers (eased); at rest they sway by the clock.
          var to = (Math.max(0, m.drive.bass) * 0.6 + m.punch * 0.5 * rr) * m.motion;
          par += (to - par) * (1 - Math.exp(-dt / 0.08));
          comp.u.uPar.value.set(0.03 * Math.sin(t * 0.17) * m.motion + 0.035 * par, -0.02 * par);
          cam.position.set(-0.25 * comp.u.uPar.value.x * 10, 0.1 * Math.sin(t * 0.09),
            3.3 / Math.pow(Math.min(1, ctx.w / ctx.h), 0.85));
          cam.lookAt(0, 0, 0);
          ctx.renderer.setRenderTarget(rt);
          ctx.renderer.render(scene, cam);
          comp.u.uHolo.value = rt.texture;
          comp.render(null);
        },
        resize: function (W, H) {
          cam.aspect = W / H;
          cam.updateProjectionMatrix();
          make(W, H);
        },
        dispose: function () {
          geo.dispose(); mat.dispose(); comp.dispose();
          if (rt) rt.dispose();
        },
      };
    },
  });
})();
