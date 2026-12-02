// The demoscene family (data/visualizer.json, pack "demo"): the classic effects of the Amiga and
// PC intros, rebuilt for a club's projector at 1080p and 4K. static/js/visualizer.js loads this
// file after viz-gl.js, only when one of its modes is shown; each mode is registered through
// SonicVizGL.define and built with SonicVizGL.kit (one fullscreen pass each, the shared uniforms).
//
//   wormhole  the texture-mapped tunnel: a polar mapping of a neon texture (hexagons or checks),
//             rings racing out on the beat, the far end swaying with the bar
//   rotozoom  a tile texture turned and zoomed, both phase-locked to the bar; a kaleidoscope
//             folds it in some sections
//   rasters   copper bars as broad, softly edged scan bands circling in depth, a sine band woven
//             through them (no text): no fine bars that alias or flicker on a projector
//   twister   a column of square cross-section twisted along its height, its faces shaded by
//             how far they turn to you; three columns on a drop
//   glenz     glenz vectors: translucent polyhedra drawn with both faces (additive glass),
//             nested, morphing between the cube, octahedron, dodecahedron and icosahedron
//
// For a projector (the owner's order of 2026-11-29): every picture ends in club() (black stays
// black, dithered gradients), lines are at least 2-3 output pixels, the forms are saturated on
// black, nothing white fills the screen; an impulse moves, scales and colours, and the light it
// adds is scaled by the flash gain (uFlash, WCAG 2.3.1). Everything runs on elapsed time.
(function () {
  'use strict';
  var G = window.SonicVizGL;
  var K = G.kit;
  var THREE = window.THREE;

  // GLSL every mode of the family shares, after the kit's PRELUDE.
  var DEMO = [
    // A filled shape's edge antialiased over one pixel whatever the scale (d < 0 inside).
    'float fillA(float d) { float w = max(fwidth(d), 1e-5); return 1.0 - smoothstep(-w, w, d); }',
    // A line of a texture: wt texture units wide (it grows as it nears), never under px output
    // pixels (no hairline far away) nor over 8 px (no slab of light up close).
    // uOut: render pixels per output pixel (below 1 where the resolution adapted down); opx(px)
    // is px output pixels in render pixels, never under 1.25 (no aliasing). Given in render
    // pixels, the minimums fattened every line at a low scale: rotozoom's mean luminance rose
    // from 0.25 to 0.48 at 0.38 of the resolution, its black grout filled.
    'uniform float uOut;',
    'float opx(float px) { return max(px * uOut, 1.25); }',
    'float lineT(float d, float wt, float px) {',
    '  float f = max(fwidth(d), 1e-5); float w = clamp(wt, opx(px) * 0.5 * f, opx(max(px, 8.0)) * f);',
    '  return 1.0 - smoothstep(w, w + 1.5 * f, abs(d));',
    '}',
    // A rounded box's distance (negative inside): b its half size, k its corner radius.
    'float roundBox(vec2 p, float b, float k) { vec2 q = abs(p) - b + k; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - k; }',
    'float ease(float x) { return x * x * (3.0 - 2.0 * x); }',
    // An ink pushed away from grey: through the filmic curve the harmony's hues read pastel.
    'vec3 vivid(vec3 c) { float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); return max(mix(vec3(l), c, 1.45), 0.0); }',
    '',
  ].join('\n');

  /** A bar counter: the bars passed plus the phase in this one, summed frame by frame. With the
   *  music (react 1) it follows the analysis's bar (0..1, wrapping on the downbeat); at react 0 it
   *  is a steady 120 bpm clock that neither the tempo nor the music moves, and between the two by
   *  the react control. */
  function barClock() {
    var B = 0, Bm = 0;
    return function (an, s) {
      var dt = clamp(an.dt, 0, 0.3), rr = Math.min(1, s.params.react);
      // Locked to the analysis's bar, never jumping with it: it runs at the tempo's rate and
      // pulls its phase towards the bar's over about a quarter second. Following the bar frame by
      // frame, a new tempo's re-anchored bar swept the bars and tiles across the screen in one
      // frame (half the field changed; the review checklist, item 3).
      var err = (an.bar || 0) - (Bm - Math.floor(Bm));
      err -= Math.round(err);
      var music = dt * (an.bpm || 120) / 240 + err * (1 - Math.exp(-dt / 0.25));
      Bm += Math.max(0, music);
      B += rr * Math.max(0, music) + (1 - rr) * dt / 2;
      return B;
    };
  }
  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
  /** The paced step of this frame: real time, the speed control, the tempo's rate (towards 1 as
   *  the react control falls: at react 0 the tempo moves nothing) and the pace. */
  function pacedStep(ctx, an, s) {
    var rr = Math.min(1, s.params.react);
    return clamp(an.dt, 0, 0.3) * s.params.speed * (1 + (s.m.rate - 1) * rr) * ctx.pace;
  }
  /** How far the music drives a bar-locked motion, eased: the bar clock runs on through a silence,
   *  so the motion it locks rests there (0.12 of its pace) and runs fully with music; at react 0
   *  it runs at its resting pace, as every mode's clock does. */
  function driver() {
    var w = 1;
    return function (an, s) {
      var rr = Math.min(1, s.params.react);
      var heard = clamp((s.m.level - 0.1) / 0.5, 0, 1);
      var want = (1 - rr) + rr * (0.12 + 0.88 * heard);
      w += (want - w) * (1 - Math.exp(-clamp(an.dt, 0, 0.3) / 0.4));
      return w;
    };
  }
  /** A kick's hit as a displacement: up in 40 ms, back over decay seconds. A picture moved by the
   *  latched punch itself jumped in one frame, half the field changing at once (a cut). */
  function hit(decay) {
    var peak = 0, v = 0, last = 0;
    return function (an, punch) {
      var dt = clamp(an.dt, 0, 0.3);
      if (punch > last + 0.2) peak = 1;
      last = punch;
      v += (peak - v) * (1 - Math.exp(-dt / 0.04));
      peak *= Math.exp(-dt / decay);
      return v;
    };
  }
  /** This section's sense of a turn, +1 or -1, crossfaded from the last section's (it passes 0
   *  only while the sections crossfade). */
  function sense(m) {
    var was = m.prevVariant < 0.5 ? 1 : -1, now = m.variant < 0.5 ? 1 : -1;
    return was + (now - was) * clamp(m.morph, 0, 1);
  }
  /** Render pixels per output pixel (uOut): the drawing buffer against the canvas's own pixels. */
  function outScale(ctx) {
    var c = ctx.renderer.domElement;
    return clamp(ctx.w / Math.max(1, c.clientWidth * (window.devicePixelRatio || 1)), 0.1, 1);
  }
  /** A mode's own uniforms with uOut, which its frame keeps current (render(p, ctx)). */
  function own(extra) { return Object.assign({ uOut: { value: 1 } }, extra || {}); }
  /** Draw a pass to the screen, its output scale current. */
  function render(p, ctx) { p.u.uOut.value = outScale(ctx); p.render(null); }
  /** How loud the passage is, 0..1, as loud() in the shaders (the exposure, undone). */
  function loudOf(ctx) { return clamp((ctx.U.uExpo.value - 0.36) / 0.6, 0, 1); }

  // ---- wormhole ---------------------------------------------------------------------------------

  // The 90s PC demo tunnel: every pixel's angle and distance from the tunnel's far end give a
  // texture coordinate (around and 1/r deep), flown along at the tempo's pace. The texture is
  // this section's: hexagons or checks, six to twelve around, each cell coloured by its place in
  // the harmony and lit by its band; far cells fade into black before they alias. The far end
  // sways with the bar (the tunnel bends), the warp control twists it into a spiral; a ring
  // races out on every beat; a kick lunges in, a snare twists, the hats glint on the walls.
  var WORMHOLE = [
    'uniform vec4 uRingR, uRingA;',
    'uniform float uSpin, uB;',
    // After algoglyph's plate kernels/geometry/h3-hex-binning.ts (hexCell),
    // https://korczis.github.io/algoglyph/: the pointy-top hexagon of
    // circumradius 1 holding p, in axial coordinates from a linear map, rounded in cube
    // coordinates (q + r + s = 0) to the nearest centre. Returns the offset from it and q, r.
    'vec4 hexCell(vec2 p) {',
    '  float fq = 0.57735027 * p.x - p.y / 3.0, fr = 2.0 / 3.0 * p.y, fs = -fq - fr;',
    '  float q = floor(fq + 0.5), r = floor(fr + 0.5), t = floor(fs + 0.5);',
    '  float dq = abs(q - fq), dr = abs(r - fr), ds = abs(t - fs);',
    '  if (dq > dr && dq > ds) q = -r - t; else if (dr > ds) r = -q - t;',
    '  return vec4(p - vec2(1.7320508 * (q + r * 0.5), 1.5 * r), q, r);',
    '}',
    // The distance to the hexagon's edge (its inradius at the centre, 0 on the edge).
    'float hexEdge(vec2 l) { l = abs(l); return 0.8660254 - max(l.x, dot(l, vec2(0.5, 0.8660254))); }',
    // One section's skin of the walls at angle a and depth z: v its variant.
    'vec3 skin(float a, float z, float r, float v) {',
    '  float n = 6.0 + 2.0 * floor(h1(v * 91.7 + 1.0) * 4.0);',
    '  bool hex = h1(v * 91.7 + 2.0) < 0.6;',
    '  float u = a / TAU * n;',
    '  float k = n / TAU * 0.35;',
    '  float e, cellPx; vec2 id;',
    '  if (hex) {',
    '    vec4 c = hexCell(vec2(u * 1.7320508, z * k * 1.7320508));',
    '    e = hexEdge(c.xy); id = vec2(mod(c.z, n), c.w);',
    '    cellPx = min(TAU * r / n, 1.5 * r * r / (k * 1.7320508)) * min(uRes.x, uRes.y);',
    '  } else {',
    '    vec2 g = vec2(u, z * k); id = floor(g); id.x = mod(id.x, n);',
    '    vec2 f = abs(fract(g) - 0.5); e = 0.5 - max(f.x, f.y);',
    '    cellPx = min(TAU * r / n, r * r / k) * min(uRes.x, uRes.y);',
    '  }',
    // The depth row wrapped as rotozoom wraps its tiles: the fly grows without bound, and an
    // hour in, the hash's fract of a huge row collapsed and the glints lit whole spokes at once.
    '  id.y = mod(id.y, 64.0);',
    '  float hs = hash(id + 0.5);',
    '  float b = spec(fract(hs * 0.83 + 0.05));',
    // Cells under 14 output pixels fade out, under 6 they are gone: no moire at the far end.
    '  float lod = smoothstep(6.0, 14.0, cellPx);',
    '  float glint = step(0.86, hash(id + floor(mod(uTime * 21.0, 1021.0)))) * uShimmer * uFlash;',
    '  vec3 ink = vivid(tone(hs * 2.0 - 1.0));',
    '  float ln = lineT(e, 0.05, 3.0);',
    // A white-hot core in a coloured halo: a single-chip DLP projector shows saturated colour
    // much dimmer than white, so the line's light is in its core (club tuning notes, 2026-11-29).
    '  float core = lineT(e, 0.016, 1.5);',
    '  vec3 c = (ink * ln * 0.8 + mix(ink, vec3(1.0), 0.6) * core * 0.45) * (0.55 + 0.35 * b + 0.9 * glint);',
    // Every other cell's floor glows with its band (a dim fill: no grey wall).
    '  float lit = step(0.5, fract(hs * 7.31)) * (0.04 + 0.16 * b) * smoothstep(0.0, 0.25, e) * (1.0 - smoothstep(0.35, 0.8, r));',
    '  c += ink * lit;',
    '  return c * lod;',
    '}',
    'void main() {',
    '  vec2 p = centred(vUv) * (1.0 - 0.07 * uPunch * uMotion);',
    '  float ld = loud();',
    // The camera sways with the bar: the far end moves, the near walls hold, so the tunnel bends.
    '  vec2 sway = vec2(sin(uB * TAU), 0.45 * sin(uB * TAU * 2.0 + 0.6)) * (0.05 + 0.04 * ld) * uMotion;',
    '  vec2 q = p - (sway + panC() * 0.3) * exp(-length(p) * 3.0);',
    '  float r = max(length(q), 1e-4);',
    '  float z = 1.0 / r + uTravel * 1.6;',
    '  float a = atan(q.y, q.x) + uWarp * 0.22 / r * (0.6 + 0.4 * sin(uTime * 0.13))',
    '    + uSpin + (uTurn * TAU / 12.0 + 0.14 * uSnap) * uMotion;',
    '  vec3 col = skin(a, z, r, uVariant);',
    '  if (uMorph < 0.999) col = mix(skin(a, z, r, uPrevVariant), col, smoothstep(0.0, 1.0, uMorph));',
    // The rings: each beat's ring races from the far end out past the screen, as wide as it is
    // near; it lights the walls it passes.
    '  for (int i = 0; i < 4; i++) {',
    '    float rr = uRingR[i]; float amp = uRingA[i];',
    '    if (amp <= 0.0) continue;',
    '    float ring = stroke(r - rr, 3.0 + 24.0 * rr) + 0.3 * exp(-abs(r - rr) * 40.0);',
    '    col += mix(tone(0.0), accentC(), 0.5) * ring * amp * (0.35 + 0.65 * uFlash) * smoothstep(0.03, 0.12, rr);',
    '    col *= 1.0 + 1.2 * amp * exp(-abs(r - rr) * 14.0) * uFlash;',
    '  }',
    // The far end: black, with a small light in the accent breathing with the beat.
    '  col *= smoothstep(0.02, 0.16, r);',
    '  col += accentC() * 0.22 * exp(-r * r * 500.0) * (0.5 + 0.5 * uPulse);',
    '  gl_FragColor = vec4(club(col, vUv), 1.0);',
    '}',
  ];

  function wormhole(ctx) {
    var ring = { r: [0, 0, 0, 0], a: [0, 0, 0, 0], next: 0 };
    var p = K.pass(ctx, DEMO + WORMHOLE.join('\n'), own({
      uRingR: { value: new THREE.Vector4(0, 0, 0, 0) }, uRingA: { value: new THREE.Vector4(0, 0, 0, 0) },
      uSpin: { value: 0 }, uB: { value: 0 },
    }));
    var lastBeat = -1, lastBeats = 0, bars = barClock(), drive = driver(), spin = 0, lastB = 0;
    return {
      frame: function (an, s) {
        var U = ctx.U, m = s.m;
        var beats = U.uBeats.value;
        var step = clamp(beats - lastBeats, 0, 0.5);
        lastBeats = beats;
        // A ring on every beat while music sounds (as strong as the kick), none under reduced
        // motion: the walls' colour carries the beat there.
        var beat = Math.floor(beats);
        if (beat !== lastBeat && U.uPulse.value > 0.05 && !m.reduced) {
          ring.r[ring.next] = 0.035;
          ring.a[ring.next] = 0.45 + 0.55 * Math.min(1, U.uKick.value);
          ring.next = (ring.next + 1) % 4;
        }
        lastBeat = beat;
        // The walls spin a turn every eight bars (the fly runs on the tempo's own clock, apart),
        // the sense this section's; resting in silence.
        var B = bars(an, s);
        p.u.uB.value = B;
        spin += clamp(B - lastB, -0.1, 0.5) / 8 * Math.PI * 2 * sense(m) * drive(an, s) * m.motion;
        lastB = B;
        p.u.uSpin.value = spin;
        for (var i = 0; i < 4; i++) {
          if (ring.a[i] <= 0) continue;
          // Out as a point of the tunnel nears: exponentially, about 1.6 beats from end to edge.
          ring.r[i] *= Math.exp(step * 2.2);
          if (ring.r[i] > 1.4) ring.a[i] = 0;
        }
        p.u.uRingR.value.set(ring.r[0], ring.r[1], ring.r[2], ring.r[3]);
        p.u.uRingA.value.set(ring.a[0], ring.a[1], ring.a[2], ring.a[3]);
        render(p, ctx);
      },
      resize: function () {},
      dispose: function () { p.dispose(); },
    };
  }

  // ---- rotozoom ---------------------------------------------------------------------------------

  // The Amiga and PC rotozoomer: one tile, repeated, turned and zoomed. Its turn steps an eighth
  // of a circle every two bars (easing in and out) and its zoom breathes over two bars,
  // both phase-locked to the bar; a kick zooms in. The tile is a neon emblem on black grout:
  // alternate tiles a lit plate in one harmony hue with a diamond, or a ring in the other, each
  // glowing with its band. Some sections fold it into a kaleidoscope of three, four or six.
  var ROTOZOOM = [
    'uniform float uAng, uScale;',
    'vec3 tile(vec2 uv) {',
    '  vec2 id = floor(uv); vec2 f = fract(uv) - 0.5;',
    '  float par = mod(id.x + id.y, 2.0);',
    '  float hs = hash(mod(id, 64.0) + 0.5);',
    '  float b = spec(fract(hs * 0.9 + 0.04));',
    '  float d = roundBox(f, 0.36, 0.09);',
    '  float rim = lineT(d, 0.022, 3.0);',
    '  float body = fillA(d);',
    // A beat's growth of the lit area is impulse light: under the flash gain too.
    '  float swell = 1.0 + (0.22 * uPulse + 0.12 * uSnap) * uMotion * mix(0.4, 1.0, uFlash);',
    '  float e = par < 0.5 ? (abs(f.x) + abs(f.y)) - 0.2 * swell : length(f) - 0.17 * swell;',
    // Only inside the plate: e jumps from tile to tile, and its fwidth there lit the grout.
    '  float em = lineT(e, 0.035, 3.0) * step(d, 0.0);',
    '  vec3 ink = vivid(tone(par * 2.0 - 1.0)), ink2 = vivid(tone(1.0 - par * 2.0));',
    '  float glint = step(0.9, hash(mod(id, 64.0) + floor(mod(uTime * 19.0, 1021.0)))) * uShimmer * uFlash;',
    // Dim plates, the light in the lines: drawn at a quarter of the resolution (a slow GPU), the
    // lines' pixel minimum widens them, and the mean luminance read 0.37 at 1.3x this light.
    '  vec3 c = ink * body * (0.025 + 0.1 * b) * (1.0 - par * 0.6);',
    '  float core = lineT(d, 0.007, 1.5);',
    '  c += ink * rim * (0.32 + 0.4 * glint) + mix(ink, vec3(1.0), 0.6) * core * 0.26',
    '    + mix(ink2, accentC(), 0.35 * uPunch) * em * (0.45 + 0.2 * b);',
    '  return c;',
    '}',
    // This section's view: none, or a kaleidoscope of three, four or six mirrored wedges.
    'vec3 view(vec2 p, float v) {',
    '  float k = floor(h1(v * 91.7 + 3.0) * 4.0);',
    '  if (k > 0.5) {',
    '    float n = k < 1.5 ? 3.0 : k < 2.5 ? 4.0 : 6.0; float s = TAU / n;',
    '    float a = abs(mod(atan(p.y, p.x) + uTime * 0.05, s) - s * 0.5);',
    '    p = vec2(cos(a), sin(a)) * length(p);',
    '  }',
    '  vec2 uv = rot(p, uAng) * uScale + vec2(uTime * 0.11, uTime * 0.07) * (0.5 + h1(v * 91.7 + 4.0));',
    '  return tile(uv);',
    '}',
    'void main() {',
    '  vec2 p = centred(vUv) - panC() * 0.2;',
    '  vec3 col = view(p, uVariant);',
    '  if (uMorph < 0.999) col = mix(view(p, uPrevVariant), col, smoothstep(0.0, 1.0, uMorph));',
    '  gl_FragColor = vec4(club(col, vUv), 1.0);',
    '}',
  ];

  function rotozoom(ctx) {
    var p = K.pass(ctx, DEMO + ROTOZOOM.join('\n'), own({ uAng: { value: 0 }, uScale: { value: 4 } }));
    var bars = barClock(), drive = driver(), kick = hit(0.15), ang = 0, last = 0;
    return {
      frame: function (an, s) {
        var m = s.m, B = bars(an, s), H = B / 2, f = H - Math.floor(H), w = drive(an, s);
        // An eighth of a turn every two bars, eased within them (it settles on a downbeat), its
        // sense this section's; the turn is summed, so neither a section nor the speed control
        // jumps it. A turn a bar swept the tiles' edges past a corner about 3 times a second at
        // 175 bpm, half the field changing in a frame (the review checklist, item 4).
        var turn = (Math.floor(H) + f * f * (3 - 2 * f)) * Math.PI / 4;
        ang += clamp(turn - last, -0.2, 0.6) * s.params.speed * sense(m) * m.motion * w;
        last = turn;
        p.u.uAng.value = ang + 0.25 * Math.sin(ctx.U.uTime.value * 0.3) * m.motion;
        // Two to seven tiles across the short side: a tile is never under 150 output pixels.
        var breathe = 1 + 0.32 * Math.cos(B * Math.PI) * m.motion * w;
        p.u.uScale.value = clamp(4 / s.params.zoom * breathe * (1 - 0.07 * kick(an, ctx.U.uPunch.value) * m.motion), 1.8, 7);
        render(p, ctx);
      },
      resize: function () {},
      dispose: function () { p.dispose(); },
    };
  }

  // ---- rasters ----------------------------------------------------------------------------------

  // The Amiga's copper bars, broad: each bar a scan band about a tenth of the screen high, a
  // copper gradient in one hue of the harmony from its bright core to softly fading edges, the
  // bars circling in depth (a near bar over a far one, the far ones dimmer), phase-locked to the
  // bar; a sine band (no text) weaves through them, as tall as the passage is loud. The beat
  // swells the circle, a kick throws the bars up, a snare thickens the sine band.
  // At most eight bars with black between them: never a screen of stripes (ITU-R BT.1702).
  var MAXBARS = 8;
  var RASTERS = [
    'uniform float uBY[' + MAXBARS + '], uBZ[' + MAXBARS + '], uBT[' + MAXBARS + '];',
    'uniform float uN, uH, uSineA, uSineK, uSineP;',
    'vec3 copper(float d, float t, float z, float b) {',
    '  float prof = max(cos(clamp(d, -1.0, 1.0) * PI * 0.5), 0.0);',
    '  vec3 ink = vivid(tone(t));',
    '  vec3 c = ink * (0.12 + 0.6 * prof * prof) * (0.8 + 0.4 * b);',
    // The copper ramp round a white-hot highlight: what reads as metal on the Amiga.
    '  c += mix(ink, vec3(1.0), 0.5) * pow(prof, 14.0) * 0.3;',
    '  return c * mix(0.4, 1.0, z);',
    '}',
    'void main() {',
    '  vec2 p = centred(vUv);',
    '  float hw = 0.5 * uRes.x / min(uRes.x, uRes.y);',
    '  float xs = clamp(p.x / hw * 0.5 + 0.5, 0.0, 1.0);',
    // The sine band: its centre line, its slope (so its height is the same where it climbs).
    '  float ph = p.x * uSineK + uSineP;',
    '  float ys = uSineA * sin(ph) + 0.03 * sin(ph * 2.3 - uTime * 0.9);',
    '  float sl = uSineA * uSineK * cos(ph) + 0.069 * uSineK * cos(ph * 2.3 - uTime * 0.9);',
    '  float hsn = 0.024 * (0.8 + 0.5 * spec(xs)) * (1.0 + (0.4 * uPulse + 0.7 * uSnap) * uMotion * mix(0.4, 1.0, uFlash));',
    '  float ds = (p.y - ys) / sqrt(1.0 + sl * sl) / hsn;',
    '  float sa = 1.0 - smoothstep(0.7, 1.0, abs(ds));',
    '  float sp = max(cos(clamp(ds, -1.0, 1.0) * PI * 0.5), 0.0);',
    '  float glint = step(0.8, hash(vec2(floor(p.x * 18.0), floor(mod(uTime * 17.0, 1021.0))))) * uShimmer * uFlash;',
    '  vec3 sine = vivid(even(mix(tone(sin(p.x * 1.7 + uTime * 0.4)), accentC(), 0.3 * uPunch))) * (0.15 + 0.6 * sp * sp + 0.5 * glint * sp);',
    // Back to front (the bars come sorted by depth); the sine band at middle depth.
    '  vec3 col = vec3(0.0); bool sineDrawn = false;',
    '  for (int i = 0; i < ' + MAXBARS + '; i++) {',
    '    if (float(i) >= uN) break;',
    '    if (!sineDrawn && uBZ[i] > 0.5) { col = mix(col, sine, sa); sineDrawn = true; }',
    '    float d = (p.y - uBY[i]) / uH;',
    '    float a = 1.0 - smoothstep(0.7, 1.0, abs(d));',
    '    if (a <= 0.0) continue;',
    '    col = mix(col, copper(d, uBT[i], uBZ[i], spec(0.05 + 0.85 * (uBT[i] * 0.5 + 0.5))), a);',
    '  }',
    '  if (!sineDrawn) col = mix(col, sine, sa);',
    '  gl_FragColor = vec4(club(col, vUv), 1.0);',
    '}',
  ];

  function rasters(ctx) {
    var Y = new Float32Array(MAXBARS), Z = new Float32Array(MAXBARS), T = new Float32Array(MAXBARS);
    var order = [];
    for (var o = 0; o < MAXBARS; o++) order.push(o);
    var y = new Float32Array(MAXBARS), z = new Float32Array(MAXBARS), t = new Float32Array(MAXBARS);
    var p = K.pass(ctx, DEMO + RASTERS.join('\n'), own({
      uBY: { value: Y }, uBZ: { value: Z }, uBT: { value: T },
      uN: { value: 6 }, uH: { value: 0.05 }, uSineA: { value: 0.15 }, uSineK: { value: 4 }, uSineP: { value: 0 },
    }));
    var bars = barClock(), drive = driver(), kick = hit(0.18), jump = 0, ride = 0, wave = 0, last = 0;
    return {
      frame: function (an, s) {
        var m = s.m, U = ctx.U, B = bars(an, s), v = K.varied(m), w = drive(an, s);
        // The bars' ride and the sine's phase are summed bar by bar: a section that turns them the
        // other way, or the speed control, never jumps them.
        var dB = clamp(B - last, -0.1, 0.5) * w;
        last = B;
        // A circle every four bars: at two, the bars swept a pixel about 5 times a second at 175 bpm.
        ride += dB * 0.25 * s.params.speed * sense(m);
        wave += dB * Math.PI * s.params.speed * (0.4 + 0.6 * m.motion);
        var n = Math.round(clamp(3 + 2.5 * s.params.density, 3, MAXBARS));
        var ld = loudOf(ctx);
        // A kick throws the bars up; they fall back over a beat (time constants in seconds).
        jump = kick(an, U.uPunch.value);
        var amp = (0.24 + 0.05 * ld + 0.05 * U.uPulse.value) * (0.7 + 0.3 * m.motion);
        // This section's arrangement: how far apart the bars ride on their circle, whether every
        // other one rides opposite (a split), how many circles a bar takes.
        // Each section's own arrangement, crossfaded over the section's change: read off the
        // crossfaded variant, the split's steep ramp threw half the bars across the screen in a
        // few frames (half the field changing in one).
        var mo = clamp(m.morph, 0, 1), e = mo * mo * (3 - 2 * mo);
        var gap = 0.5 + 0.5 * (m.prevVariant + (m.variant - m.prevVariant) * e);
        var split = (m.prevVariant > 0.6 ? 1 : 0) * (1 - e) + (m.variant > 0.6 ? 1 : 0) * e;
        for (var i = 0; i < n; i++) {
          var ph = Math.PI * 2 * (ride + i / n * gap) + (i % 2) * Math.PI * split;
          y[i] = amp * Math.sin(ph) + 0.05 * jump * m.motion * (1 - (i % 2) * 2 * split);
          z[i] = 0.5 + 0.5 * Math.cos(ph);
          t[i] = n > 1 ? i / (n - 1) * 2 - 1 : 0;
        }
        // Painter's order, far to near (insertion sort: no allocation).
        for (var a = 0; a < n; a++) order[a] = a;
        for (var j = 1; j < n; j++) {
          var k = order[j], w = j - 1;
          while (w >= 0 && z[order[w]] > z[k]) { order[w + 1] = order[w]; w -= 1; }
          order[w + 1] = k;
        }
        for (var q = 0; q < n; q++) { Y[q] = y[order[q]]; Z[q] = z[order[q]]; T[q] = t[order[q]]; }
        p.u.uN.value = n;
        p.u.uH.value = clamp(0.34 / n, 0.034, 0.07);
        p.u.uSineA.value = (0.1 + 0.08 * ld + 0.04 * Math.max(0, m.drive.bass)) * (0.6 + 0.4 * m.motion);
        p.u.uSineK.value = 2.5 + 4 * (1 - v);
        p.u.uSineP.value = wave;
        render(p, ctx);
      },
      resize: function () {},
      dispose: function () { p.dispose(); },
    };
  }

  // ---- twister ----------------------------------------------------------------------------------

  // The Amiga twister: a column of square cross-section, every scanline its own turn of it, so
  // the faces wind round as they climb. A face shows while it turns to you, as wide as it turns
  // and as lit; the four faces are four hues of the harmony, striped across in bands that glow
  // with their part of the spectrum (low at the bottom), dark seams between them. It turns at the
  // tempo's pace, its twist breathes over two bars, a kick sends a kink up it, a snare makes it
  // wobble; on a drop two more columns slide in beside it.
  var TWISTER = [
    'uniform float uSpin, uTwist, uCols, uWob;',
    'vec3 column(vec2 p, float xc, float R, float th, float seed, inout float hit) {',
    '  float x = p.x - xc;',
    '  float W = R * 1.4142136;',
    '  if (abs(x) > W + pxw(opx(3.0))) return vec3(0.0);',
    '  vec3 c = vec3(0.0);',
    '  for (int i = 0; i < 4; i++) {',
    '    float phi = th + float(i) * PI * 0.5;',
    '    float facing = cos(phi);',
    '    if (facing <= 0.0) continue;',
    '    float xl = W * sin(phi - PI * 0.25), xr = W * sin(phi + PI * 0.25);',
    '    if (x < xl - pxw(opx(2.0)) || x > xr + pxw(opx(2.0))) continue;',
    // Inside the face, a seam of at least two output pixels at either edge (dark, crisp).
    '    float in0 = min(x - xl, xr - x);',
    '    float seam = smoothstep(pxw(opx(1.0)), pxw(opx(3.0)), in0);',
    '    float s = clamp((x - xl) / max(xr - xl, 1e-4), 0.0, 1.0);',
    '    float fi = mod(float(i) + seed, 4.0);',
    '    vec3 ink = vivid(tone(fi / 3.0 * 2.0 - 1.0));',
    '    float yy = p.y * (4.0 + 4.0 * uDetail) + seed * 3.7;',
    '    float band = spec(clamp(p.y + 0.5, 0.0, 1.0) * 0.9 + 0.03);',
    '    float stripe = 0.55 + 0.45 * smoothstep(0.2, 0.3, abs(fract(yy) - 0.5));',
    '    float light = 0.12 + 0.68 * pow(facing, 1.6);',
    '    float spc = pow(max(cos(phi - 0.5), 0.0), 24.0) * 0.25;',
    '    c += (ink * light * stripe * (0.75 + 0.25 * sin(s * PI)) * (0.75 + 0.45 * band)',
    '      + mix(ink, vec3(1.0), 0.3) * spc) * seam;',
    '    hit = 1.0;',
    '  }',
    '  return c;',
    '}',
    'void main() {',
    '  vec2 p = centred(vUv);',
    '  float hw = 0.5 * uRes.x / min(uRes.x, uRes.y);',
    // A kick sends a kink up the column (its age the shockwave's), a snare a wobble.
    '  float yk = -0.7 + uShock * 1.8;',
    '  float kink = 1.4 * exp(-uShock * 1.6) * exp(-(p.y - yk) * (p.y - yk) * 18.0) * uMotion;',
    '  float wob = (0.35 + uWob) * sin(p.y * 2.6 + uTime * 0.8);',
    '  float th = uSpin + uTwist * p.y + wob * mix(0.5, 1.0, vary(1.0)) + kink;',
    '  float sway = 0.04 * sin(p.y * 1.7 + uTime * 0.5) * uMotion;',
    '  float R = mix(0.15, 0.115, clamp(uCols - 1.0, 0.0, 1.0));',
    '  float hit = 0.0;',
    '  vec3 col = column(p, sway + panC().x * 0.3, R, th, 0.0, hit);',
    // The side columns slide in from beyond the screen's edges, each twisted against the middle.
    '  for (int j = 1; j < 3; j++) {',
    '    float w = clamp(uCols - 1.0, 0.0, 1.0);',
    '    if (w <= 0.0) break;',
    '    float side = j == 1 ? -1.0 : 1.0;',
    '    float xc = side * mix(hw + 0.3, min(0.55, hw * 0.62), ease(w)) + sway;',
    '    col += column(p, xc, R, -th * 0.8 + side * 0.6, float(j), hit);',
    '  }',
    '  gl_FragColor = vec4(club(col, vUv), 1.0);',
    '}',
  ];

  function twister(ctx) {
    var p = K.pass(ctx, DEMO + TWISTER.join('\n'), own({
      uSpin: { value: 0 }, uTwist: { value: 1 }, uCols: { value: 1 }, uWob: { value: 0 },
    }));
    var bars = barClock(), spin = 0, cols = 1, want = 1, wob = 0;
    return {
      frame: function (an, s) {
        var m = s.m, U = ctx.U, B = bars(an, s), dt = clamp(an.dt, 0, 0.3);
        var ld = loudOf(ctx), rr = Math.min(1, s.params.react);
        spin += pacedStep(ctx, an, s) * (0.9 + 1.4 * ld * rr) * m.motion;
        // A drop: the passage near the song's loudest (with hysteresis), at react 0 never.
        if (rr > 0 && m.exposure > 0.8) want = 3;
        else if (rr === 0 || m.exposure < 0.6) want = 1;
        cols += (want - cols) * (1 - Math.exp(-dt / 0.6));
        wob = Math.max(wob * Math.exp(-dt / 0.25), U.uSnap.value * 1.2 * m.motion);
        p.u.uSpin.value = spin;
        // The twist, a half to a whole turn over the screen's height, breathes over two bars; its
        // sense is this section's, crossfaded (it untwists and winds the other way, never jumps).
        p.u.uTwist.value = (4.2 + 2.2 * Math.sin(B * Math.PI)) * (0.4 + 0.6 * m.motion) * sense(m);
        p.u.uCols.value = cols;
        p.u.uWob.value = wob;
        render(p, ctx);
      },
      resize: function () {},
      dispose: function () { p.dispose(); },
    };
  }

  // ---- glenz ------------------------------------------------------------------------------------

  // The Amiga megademos' glenz vectors: polyhedra of glass, every face drawn front and back,
  // added like light, alternate faces tinted and clear, the edges bright. Each solid is the
  // intersection of its faces' slabs |n.x| <= r, so a ray meets it exactly (the latest entry,
  // the earliest exit). Morphing moves two families of planes at once: the next solid's planes
  // come in from where they touch this one's vertices until this one's planes reach the next
  // one's (a cube truncates through the cuboctahedron to the octahedron). Two or three solids are
  // nested and turn against each other; a new section morphs the outer one, the inner ones every
  // eight bars. The beat and a kick scale it, a snare spins it, the hats glint along the edges.
  var PHI = (1 + Math.sqrt(5)) / 2;
  /** Every combination of signs of v's nonzero entries. */
  function signs(v) {
    var out = [[]];
    v.forEach(function (x) {
      var next = [];
      out.forEach(function (o) {
        next.push(o.concat([x]));
        if (x !== 0) next.push(o.concat([-x]));
      });
      out = next;
    });
    return out;
  }
  /** The cyclic permutations of each point. */
  function cyclic(points) {
    var out = [];
    points.forEach(function (v) { out.push(v, [v[2], v[0], v[1]], [v[1], v[2], v[0]]); });
    return out;
  }
  function unit(v) { var l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  // The four solids' vertices, each on the unit sphere: cube, octahedron, dodecahedron,
  // icosahedron.
  var VERTS = [
    signs([1, 1, 1]),
    cyclic(signs([1, 0, 0])),
    signs([1, 1, 1]).concat(cyclic(signs([0, 1 / PHI, PHI]))),
    cyclic(signs([0, 1, PHI])),
  ].map(function (vs) { return vs.map(unit); });
  // A solid's face normals are its dual's vertices (cube and octahedron, dodecahedron and
  // icosahedron), one of each opposite pair: 3, 4, 6 and 10 slabs.
  var DUAL = [1, 0, 3, 2];
  var FAMILY = DUAL.map(function (d) {
    return VERTS[d].filter(function (v) {
      var first = v[0] !== 0 ? v[0] : v[1] !== 0 ? v[1] : v[2];
      return first > 0;
    });
  });
  // How far solid s reaches along family f's normals (the most of them): its own family's is its
  // inradius; another's is where those planes just touch its vertices.
  var SUP = VERTS.map(function (vs) {
    return FAMILY.map(function (ns) {
      return Math.max.apply(null, ns.map(function (n) {
        return Math.max.apply(null, vs.map(function (v) { return dot(v, n); }));
      }));
    });
  });
  var NORMALS = [].concat.apply([], FAMILY);
  var STARTS = [0];
  FAMILY.forEach(function (f, i) { STARTS.push(STARTS[i] + f.length); });
  var GLENZ = [
    'const int NN = ' + NORMALS.length + ';',
    'const vec3 NRM[' + NORMALS.length + '] = vec3[](' + NORMALS.map(function (n) {
      return 'vec3(' + n.map(function (x) { return x.toFixed(6); }).join(', ') + ')';
    }).join(', ') + ');',
    'uniform vec4 uR0, uR1, uR2;',
    'uniform vec3 uA0, uA1, uA2;',
    'uniform float uS0, uS1, uS2, uShells, uF;',
    'float famR(vec4 R, int i) { return i < ' + STARTS[1] + ' ? R.x : i < ' + STARTS[2] + ' ? R.y : i < ' + STARTS[3] + ' ? R.z : R.w; }',
    'mat3 rotm(vec3 a) {',
    '  float cx = cos(a.x), sx = sin(a.x), cy = cos(a.y), sy = sin(a.y), cz = cos(a.z), sz = sin(a.z);',
    '  mat3 X = mat3(1.0, 0.0, 0.0, 0.0, cx, sx, 0.0, -sx, cx);',
    '  mat3 Y = mat3(cy, 0.0, -sy, 0.0, 1.0, 0.0, sy, 0.0, cy);',
    '  mat3 Z = mat3(cz, sz, 0.0, -sz, cz, 0.0, 0.0, 0.0, 1.0);',
    '  return Z * Y * X;',
    '}',
    // The distance from a point on face k to the face's nearest edge (the closest other plane).
    'float edgeD(vec3 x, vec4 R, int k) {',
    '  float d = 9.0;',
    '  for (int j = 0; j < NN; j++) {',
    '    float r = famR(R, j);',
    '    if (j == k || r > 5.0) continue;',
    '    d = min(d, r - abs(dot(NRM[j], x)));',
    '  }',
    '  return d;',
    '}',
    'vec3 faceInk(float id) { return vivid(tone(mod(id, 3.0) - 1.0)); }',
    // One solid of glass seen along the ray: its front face and its back face, added.
    'vec3 glass(vec3 ro, vec3 rd, mat3 M, float S, vec4 R, float seed) {',
    '  vec3 o = M * ro / S, d = M * rd / S;',
    '  float tn = -1e9, tf = 1e9; int ni = 0, fi = 0; float ns = 1.0, fs = 1.0;',
    '  for (int i = 0; i < NN; i++) {',
    '    float r = famR(R, i);',
    '    if (r > 5.0) continue;',
    '    vec3 n = NRM[i]; float a = dot(n, o), b = dot(n, d);',
    '    if (abs(b) < 1e-6) { if (abs(a) > r) return vec3(0.0); continue; }',
    '    float t1 = (-r - a) / b, t2 = (r - a) / b;',
    '    float lo = min(t1, t2), hi = max(t1, t2);',
    '    if (lo > tn) { tn = lo; ni = i; ns = b < 0.0 ? 1.0 : -1.0; }',
    '    if (hi < tf) { tf = hi; fi = i; fs = b > 0.0 ? 1.0 : -1.0; }',
    '  }',
    '  if (tn >= tf || tf < 0.0) return vec3(0.0);',
    // A pixel's size there in the solid's own units: the edges stay 2.5-4 output pixels wide.
    '  float pix = 1.0 / (uF * min(uRes.x, uRes.y) * S);',
    '  vec3 pf = o + d * tn, pb = o + d * tf;',
    '  float ef = edgeD(pf, R, ni), eb = edgeD(pb, R, fi);',
    '  float wf = tn * pix, wb = tf * pix;',
    '  float lf = 1.0 - smoothstep(wf * opx(2.5), wf * opx(4.0), ef), lb = 1.0 - smoothstep(wb * opx(2.5), wb * opx(4.0), eb);',
    '  float idf = float(ni) * 2.0 + (ns > 0.0 ? 1.0 : 0.0) + seed, idb = float(fi) * 2.0 + (fs > 0.0 ? 1.0 : 0.0) + seed;',
    '  vec3 nf = transpose(M) * (NRM[ni] * ns);',
    '  float facing = clamp(-dot(nf, rd), 0.0, 1.0);',
    '  float lamp = pow(max(dot(nf, normalize(vec3(-0.5, 0.6, -0.6))), 0.0), 6.0);',
    '  float tf0 = mod(idf, 2.0), tb0 = mod(idb, 2.0);',
    '  float b = spec(fract(idf * 0.071 + 0.05));',
    '  vec3 front = faceInk(idf) * (0.05 + tf0 * (0.2 + 0.18 * facing + 0.15 * b)) + mix(faceInk(idf), vec3(1.0), 0.4) * lamp * 0.3;',
    // The back faces in the opposite hue of the harmony: the glass reads as two tints.
    '  vec3 back = vivid(tone(1.0 - mod(idb, 3.0))) * (0.03 + tb0 * 0.13);',
    '  float glint = step(0.75, hash(vec2(float(ni) + seed * 7.0, floor(mod(uTime * 18.0, 1021.0))))) * uShimmer * uFlash;',
    '  vec3 edge = mix(tone(0.0), vec3(1.0), 0.3) * (lf * (0.75 + 0.6 * glint) + lb * 0.35);',
    '  return front + back + edge;',
    '}',
    'void main() {',
    '  vec2 p = centred(vUv) - panC() * 0.25;',
    '  vec3 ro = vec3(0.0, 0.0, -3.2), rd = normalize(vec3(p, uF));',
    '  vec3 col = glass(ro, rd, rotm(uA0), uS0, uR0, 0.0);',
    '  if (uShells > 1.5) col += glass(ro, rd, rotm(uA1), uS1, uR1, 1.0) * 0.85;',
    '  if (uShells > 2.5) col += glass(ro, rd, rotm(uA2), uS2, uR2, 2.0) * 0.75;',
    '  gl_FragColor = vec4(club(col, vUv), 1.0);',
    '}',
  ];

  /** The slab radii of a solid morphing from a to b by t, one per family (9: no cut). */
  function radii(a, b, t, out) {
    var r = [9, 9, 9, 9];
    [a, b].forEach(function (f) { r[f] = SUP[a][f] + (SUP[b][f] - SUP[a][f]) * t; });
    out.set(r[0], r[1], r[2], r[3]);
  }

  function glenz(ctx) {
    var p = K.pass(ctx, DEMO + GLENZ.join('\n'), own({
      uR0: { value: new THREE.Vector4() }, uR1: { value: new THREE.Vector4() }, uR2: { value: new THREE.Vector4() },
      uA0: { value: new THREE.Vector3() }, uA1: { value: new THREE.Vector3() }, uA2: { value: new THREE.Vector3() },
      uS0: { value: 0.62 }, uS1: { value: 0.36 }, uS2: { value: 0.2 }, uShells: { value: 3 }, uF: { value: 1.9 },
    }));
    var bars = barClock(), drive = driver(), spin = 0, tilt = 0, jolt = 0, Bi = 0, lastB = 0;
    return {
      frame: function (an, s) {
        var m = s.m, U = ctx.U, B = bars(an, s), dt = clamp(an.dt, 0, 0.3);
        // The inner solids' bars run as far as music is heard: their morph rests in silence.
        Bi += (B - lastB) * drive(an, s);
        lastB = B;
        var ld = loudOf(ctx), mo = Math.min(1, m.morph);
        // A snare spins it on (a push that decays over half a second).
        jolt = Math.max(jolt * Math.exp(-dt / 0.5), U.uSnap.value * 2.5 * m.motion);
        var paced = pacedStep(ctx, an, s);
        // As fast as music is heard (the driver), not only as the exposure, which falls for
        // seconds into a silence: glenz spun on there and moved as much without music as with it.
        var w = drive(an, s);
        spin += paced * (0.6 + 1.6 * ld) * (0.2 + 0.8 * w) + dt * jolt * m.motion;
        tilt += paced * (0.2 + 0.4 * ld) * (0.2 + 0.8 * w);
        // The outer solid is this section's, morphed from the last section's.
        var now = Math.floor(m.variant * 4) % 4, was = Math.floor(m.prevVariant * 4) % 4;
        radii(was, now, mo * mo * (3 - 2 * mo), p.u.uR0.value);
        // The inner ones step every eight bars, morphing over the eighth (on their own cycle, so a
        // new section never jumps them).
        var q = Bi / 8, k = Math.floor(q), f = clamp((q - k - 0.875) * 8, 0, 1);
        var e = f * f * (3 - 2 * f);
        radii((1 + k) % 4, (2 + k) % 4, e, p.u.uR1.value);
        radii((3 + k) % 4, k % 4, e, p.u.uR2.value);
        p.u.uA0.value.set(Math.sin(tilt) * 0.6 + 0.4, spin, tilt * 0.5);
        p.u.uA1.value.set(-tilt * 0.9, -spin * 1.3, 0.3);
        p.u.uA2.value.set(spin * 1.1, tilt, -spin * 0.7);
        // The beat's growth of the glass is impulse light: under the flash gain.
        var beat = 1 + (0.1 * U.uPulse.value + 0.1 * U.uPunch.value) * m.motion * (0.4 + 0.6 * m.flashGain);
        p.u.uS0.value = 0.6 * beat;
        p.u.uS1.value = 0.34 * beat;
        p.u.uS2.value = 0.19 * beat;
        p.u.uShells.value = Math.round(clamp(1 + s.params.detail * 1.2, 1, 3));
        render(p, ctx);
      },
      resize: function () {},
      dispose: function () { p.dispose(); },
    };
  }

  // Each mode's place on the wheel round the key's hue, between those of viz-gl.js.
  G.define('wormhole', { palette: [0.29, K.TRIAD], build: wormhole });
  G.define('rotozoom', { palette: [0.62, K.SPLIT], build: rotozoom });
  G.define('rasters', { palette: [0.96, K.ANALOG], build: rasters });
  G.define('twister', { palette: [0.37, K.COMPL], build: twister });
  G.define('glenz', { palette: [0.54, K.TRIAD], build: glenz });
})();
