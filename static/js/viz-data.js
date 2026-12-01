// The visualiser's "data" family (data/visualizer.json, pack "data", group "club"): five WebGL
// modes for a club's projector, the audiovisual art of data, glitch, signal and generative
// mathematics. static/js/visualizer.js loads this file after static/js/viz-gl.js, only when one
// of its modes is shown; each mode is registered with SonicVizGL.define and built with the
// shared kit (its GLSL prelude, passes, targets), never a copy of it.
//
//   datamatrix  monochrome data fields: barcodes, binary grids, streams of digits, the spectrum
//               as LED columns, the waveform, a timeline; white on black, the key's colour a rare
//               accent; the kicks cut the fields (a jump every second kick, travelling over 0.25 s, a
//               new layout wiped in every eight), the snare tears them, a section wipes in a new layout. After the data-driven concerts of
//               Japanese sound artists (Ryoji Ikeda's datamatics).
//   glitch      a datamosh of a bold neon base (a polygon, frames running outward, the spectrum's
//               blocks): macroblocks of a feedback buffer keep the last picture and drag it along
//               the base's motion instead of refreshing, as a video's P-frames do without their
//               I-frame, more of them on a snare, all of them at a new section (the next scene is
//               revealed block by block); on a snare blocks are displaced and slices thrown sideways.
//   scope       an X-Y oscilloscope: the left channel against the right, delayed by a few samples
//               (a delay embedding after algoglyph's plate kernels/numeric/takens-embedding.ts, so a
//               mono source draws a figure, not a line; the X-Y figure after its plate
//               kernels/signal/lissajous.ts, https://korczis.github.io/algoglyph/), a beam that
//               burns brighter where it moves slowly, on a phosphor that fades by the trails.
//   marquee     kinetic type of what plays: the artist and the title (SonicProjector.playing(),
//               the controller's track in a projector's output window), set huge in rows that
//               scroll against each other, cut into slices that jump on every second kick and shear
//               on the snare, stretched on the beat, sliding down half a row on every second kick
//               (each jump and slide travels over 0.25 s: WCAG 2.3.1's three flashes); the site's
//               name while nothing plays. The text is drawn once per track into a canvas texture.
//   emergence   dendritic crystals grown on the GPU by Kobayashi's phase-field model of
//               solidification (Physica D 63, 1993): a kick nucleates a seed, the passage's level
//               sets the growth's pace, the crystal's interior records how loud it was when it
//               grew, the latent heat glows at the tips; a section melts the field and a new
//               habit (four- or six-fold) crystallises.
//
// The grammar (static/js/viz-map.js) as everywhere: the palette from the key (tone(), accentC()),
// brightness only from the slow loudness (club() exposes by uExpo), impulses move, scale and
// colour and any light they add is scaled by uFlash, a section changes the variant through a wipe
// or a crossfade (never a cut of the whole frame), reduced motion through uMotion, react 0 a
// resting picture. Every picture ends in club(): black stays exactly black on a projector, lines
// are a few output pixels wide at least, nothing is a large white field.
(function () {
  'use strict';
  var G = window.SonicVizGL;
  var K = window.SonicVizGL.kit;
  var THREE = window.THREE;

  /** The music's events as counters, the clocks of the data the modes redraw: a big event (the
   *  kick), a snare, a hat, each counted on the rise of its impulse while the music moves the
   *  picture (react above 0), and a new section. In silence and at react 0 they stand still. */
  function events() {
    // kick, snare: whether one came on this frame; fresh: whether a new section began on it.
    var c = { kicks: 0, snaps: 0, hats: 0, punch: 0, snap: 0, shim: 0, variant: -1,
      kick: false, snare: false, fresh: false,
      /** @param {SonicVizScratch} s */
      step: function (s) {
        var m = s.m, on = s.params.react > 0;
        c.kick = on && m.punch > c.punch + 0.2;
        c.snare = on && m.snap > c.snap + 0.15;
        if (c.kick) c.kicks += 1;
        if (c.snare) c.snaps += 1;
        if (on && m.shimmer > c.shim + 0.15) c.hats += 1;
        c.punch = m.punch;
        c.snap = m.snap;
        c.shim = m.shimmer;
        c.fresh = c.variant >= 0 && m.variant !== c.variant;
        c.variant = m.variant;
      } };
    return c;
  }
  /** The counters as uniforms, wrapped so a hash of them keeps its precision. */
  function counters(u, ev) {
    u.uKicks.value = ev.kicks % 997;
    u.uSnaps.value = ev.snaps % 997;
    u.uHats.value = ev.hats % 997;
  }
  function own(extra) {
    return Object.assign({ uKicks: { value: 0 }, uSnaps: { value: 0 }, uHats: { value: 0 },
      uJumpK: { value: 0 }, uJump: { value: 1 } }, extra || {});
  }
  // Photosensitivity (WCAG 2.3.1; rule project.viz-flash-safe): a jump of the picture's structure
  // comes on every second kick (at most 1.5 a second at 175 bpm) and travels over JUMP seconds,
  // never within one frame. On every kick and in one frame, datamatrix and marquee read 4 and 3.5
  // flashes a second at 124 bpm (main's reader, 2026-12-01).
  var JUMP = 0.25;
  /** The jump's clock: uJumpK the count of jumps, uJump how far the last one has travelled (0..1). */
  function jumper() {
    var k = -1, at = 1;
    return function (u, ev, dt) {
      var n = Math.floor(ev.kicks / 2) % 997;
      if (k < 0) k = n;
      if (n !== k) { k = n; at = 0; }
      at = Math.min(1, at + dt / JUMP);
      u.uJumpK.value = k;
      u.uJump.value = at * at * (3 - 2 * at);
    };
  }
  var HASH2 = 'float h2(float a, float b) { return fract(sin(a * 127.1 + b * 311.7) * 43758.5453); }';
  // A colour pushed away from its grey, for strong saturated forms on a projector's black (the
  // palette's tones, evened to one luminance, read pastel there).
  var VIVID = 'vec3 vivid(vec3 c) { return max(mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.7), 0.0); }';

  // ---- datamatrix. --------------------------------------------------------------------------------

  // Design pixels: the screen's height is 1080 of them at any resolution, so a bar, a digit's pixel
  // and a gap keep their size against the picture (at least 3-4 output pixels at 1080p).
  var DATAMATRIX = [
    'uniform float uKicks, uSnaps, uHats, uJumpK, uJump, uCut, uCutPrev, uCutMorph;',
    'uniform float uCols[32];',
    HASH2, VIVID,
    // The bar's phase: the music's, at react 0 a clock of its own (a resting picture does not keep
    // the tempo).
    'float barPh() { return uReact > 0.0 ? uBar : fract(uTime * 0.125); }',
    // A digit of a 3x5 font, 15 bits from the top left; q is the cell, x 0..2, y 0..4 from below.
    'float glyph(float d, vec2 q) {',
    '  if (q.x < 0.0 || q.x > 2.0 || q.y < 0.0 || q.y > 4.0) return 0.0;',
    '  int g = d < 0.5 ? 31599 : d < 1.5 ? 11415 : d < 2.5 ? 29671 : d < 3.5 ? 29647 : d < 4.5 ? 23497',
    '    : d < 5.5 ? 31183 : d < 6.5 ? 31215 : d < 7.5 ? 29257 : d < 8.5 ? 31727 : 31695;',
    '  int bit = 2 + 3 * int(q.y) - int(q.x);',
    '  return float((g >> bit) & 1);',
    '}',
    // One field of layout v at p (design pixels: x along the rows, y across them), E the extent
    // across, L along. The layout is cut anew every eight kicks; a row jumps on every second kick
    // (travelling over 0.25 s) and tears on the snare. Returns how lit the pixel is; acc the share of the key's colour, tt its
    // place in the harmony.
    'float field(vec2 p, float v, float cut, float E, float L, out float acc, out float tt) {',
    '  acc = 0.0; tt = 0.0;',
    '  float seed = v * 113.0 + cut * 7.31;',
    '  float n = 4.0 + floor(h1(seed) * 3.0 + 1.5 * clamp(uDensity - 0.5, 0.0, 1.0));',
    '  float total = 0.0;',
    '  for (int i = 0; i < 8; i++) { if (float(i) < n) total += 0.35 + h1(seed + float(i) * 1.7); }',
    '  float y = p.y / E * total, y0 = 0.0, wi = 1.0, ri = -1.0;',
    '  for (int i = 0; i < 8; i++) {',
    '    if (float(i) >= n || ri >= 0.0) continue;',
    '    float w = 0.35 + h1(seed + float(i) * 1.7);',
    '    if (y < y0 + w) { ri = float(i); wi = w; } else y0 += w;',
    '  }',
    '  if (ri < 0.0) return 0.0;',
    '  float H = wi / total * E, ly = (y - y0) / total * E;',
    '  if (ly < 7.0 || ly > H - 7.0) return 0.0;',
    '  ly -= 7.0; H -= 14.0;',
    '  float rs = seed + ri * 5.3;',
    '  float t = floor(h1(rs + 0.5) * 6.0);',
    '  float dir = h1(rs + 0.9) > 0.5 ? 1.0 : -1.0;',
    // The rows scroll on the music's travel (viz-gl.js: it runs with the level and the kicks, and
    // rests in silence): on the clock's time they scrolled in silence as much as with the music.
    '  float x = p.x + dir * uTravel * (40.0 + 220.0 * h1(rs + 1.3));',
    '  x += mix(floor((h2(rs, uJumpK - 1.0) - 0.5) * 12.0), floor((h2(rs, uJumpK) - 0.5) * 12.0), uJump) * 32.0 * uMotion;',
    '  x += (h2(rs, uSnaps) - 0.5) * 140.0 * uSnap * uMotion;',
    '  float fine = 1.0 / max(uDetail, 0.25);',
    // Barcodes, half of them changing their data every second kick (under 3 Hz at 175 bpm).
    '  if (t < 0.5) {',
    '    float u = max(4.0, floor(mix(4.0, 9.0, h1(rs + 2.1)) * fine));',
    '    float k = floor(x / u);',
    '    return step(0.52, h2(k + rs * 31.0, floor(uKicks / 2.0) * step(0.5, h1(rs + 3.1))));',
    '  }',
    // A binary grid of cells with 3 px gaps: some flip every second kick, others every eighth hat
    // (1.5 a second for 16ths at 175 bpm: a large high-contrast field changing faster than 3 Hz
    // flickers; every third hat read 3.9 Hz there); a few cells in the key's colour.
    '  if (t < 1.5) {',
    '    float c = max(12.0, floor(mix(16.0, 44.0, h1(rs + 4.1)) * sqrt(fine)));',
    '    vec2 id = floor(vec2(x, ly) / c); vec2 f = mod(vec2(x, ly), c);',
    '    if (f.x < 3.0 || f.y < 3.0 || (id.y + 1.0) * c > H) return 0.0;',
    '    float ep = h2(id.x, id.y) > 0.5 ? floor(uKicks / 2.0) : floor(uHats / 8.0);',
    '    float d = h2(id.x + rs * 17.0, id.y + ep * 3.1);',
    '    float on = step(1.0 - (0.2 + 0.14 * uDensity + 0.3 * spec(fract(id.x * 0.031))), d);',
    '    if (on > 0.0 && h2(id.y + ep, id.x * 1.3) > 0.93) { acc = 1.0; tt = sin(id.x + rs); }',
    '    return on;',
    '  }',
    // Streams of digits in groups of six, each changing every six to eight hats.
    '  if (t < 2.5) {',
    '    float g = max(3.0, floor(mix(4.0, 7.0, h1(rs + 5.1)) * sqrt(fine)));',
    '    vec2 cs = vec2(4.0, 7.0) * g;',
    '    vec2 id = floor(vec2(x, ly) / cs); vec2 q = floor(mod(vec2(x, ly), cs) / g);',
    '    if ((id.y + 1.0) * cs.y > H || mod(id.x, 7.0) > 5.5) return 0.0;',
    '    float k = 6.0 + floor(h2(id.x, id.y + rs) * 3.0);',
    '    float d = floor(h2(id.x + rs, id.y + floor((uHats + h2(id.y, id.x) * 7.0) / k)) * 10.0);',
    '    float on = glyph(d, q - vec2(0.0, 1.0));',
    '    if (on > 0.0 && h2(id.x * 0.7, id.y + floor(uKicks)) > 0.95) { acc = 1.0; tt = 0.8; }',
    '    return on;',
    '  }',
    // The spectrum as columns of LED segments, standing still; each peak in the key's colour. The
    // columns follow the spectrum smoothed in time (uCols: rising over 0.15 s, falling over 0.4 s):
    // the frame's own spectrum lit a large area at every kick and dropped it again.
    '  if (t < 3.5) {',
    '    float bw = max(10.0, floor(mix(14.0, 34.0, h1(rs + 6.1)) * sqrt(fine)));',
    '    float b = floor(p.x / bw), nb = max(1.0, floor(L / bw));',
    // A rise of the columns is lit area: scaled by the flash gain.
    '    float s = clamp(uCols[int(clamp((b + 0.5) / nb, 0.0, 0.999) * 32.0)] * 0.7 * mix(0.4, 1.0, uFlash), 0.0, 0.8);',
    '    float lit = step(ly, s * H) * step(mod(ly, 12.0), 8.0) * step(mod(p.x, bw), bw - 4.0);',
    '    if (lit > 0.0 && ly > s * H - 12.0) { acc = 0.8; tt = -0.8 + 1.6 * b / nb; }',
    '    return lit;',
    '  }',
    // The waveform as a bar trace about the row's middle.
    '  if (t < 4.5) {',
    '    float xs = floor(p.x / 6.0) * 6.0;',
    '    float a = abs(wave(xs / L)) * H * 0.48;',
    '    return step(abs(ly - H * 0.5), a + 2.0) * step(mod(p.x, 6.0), 4.0);',
    '  }',
    // A timeline: ticks, every fourth tall, and a playhead that crosses the row once a bar.
    '  float tall = mod(floor(x / 24.0), 4.0) < 0.5 ? 0.75 : 0.32;',
    '  float on = step(mod(x, 24.0), 4.0) * step(ly, H * tall);',
    '  float dx = p.x - fract(barPh() + h1(rs)) * L;',
    '  on = max(on, step(abs(dx + 6.0), 6.0));',
    '  return max(on, 0.28 * step(dx, 0.0) * exp(dx / 160.0) * step(mod(p.x, 8.0), 5.0));',
    '}',
    // A layout: rows or (some sections) columns of fields, white with the key's colour as accent.
    'vec3 fields(vec2 p, float v, float cut, float W) {',
    '  bool cols = h1(v * 3.3 + 0.2) > 0.7;',
    '  vec2 q = cols ? vec2(p.y, p.x) : p;',
    '  float acc, tt;',
    '  float w = field(q, v, cut, cols ? W : 1080.0, cols ? 1080.0 : W, acc, tt);',
    // The accent is the key's own hue (tone() near 0): spread over the harmony, its complementary
    // half cancelled the base in the picture's mean hue, which then missed a change of key.
    '  return mix(vec3(0.75), vivid(even(tone(0.3 * tt))) * 1.1, acc) * w;',
    '}',
    'void main() {',
    '  float W = uRes.x / uRes.y * 1080.0;',
    '  vec2 p = vUv * vec2(W, 1080.0);',
    // Every eight kicks a new cut of the rows slides down over the last within 0.3 s (in one frame
    // it would change the whole field at once).
    '  float cy = (1.0 - uCutMorph) * 1100.0 - 10.0;',
    '  vec3 col = fields(p, uVariant, p.y > cy ? uCut : uCutPrev, W);',
    '  col = mix(col, vec3(0.75), step(abs(p.y - cy), 3.0) * step(uCutMorph, 0.999));',
    // A new section wipes its layout in from the left behind a line in the key's colour.
    '  if (uMorph < 0.999) {',
    '    float wx = uMorph * (W + 60.0) - 30.0;',
    '    if (p.x > wx) col = fields(p, uPrevVariant, uCut, W);',
    '    col = mix(col, vivid(even(tone(0.0))) * 1.2, step(abs(p.x - wx), 4.0));',
    '  }',
    // A scan line in the key's colour sweeps down twice a bar while the music sounds.
    '  float sy = (1.0 - fract(barPh() * 2.0)) * 1080.0;',
    '  col = mix(col, vivid(even(tone(0.0))) * 1.1, step(abs(p.y - sy), 4.0) * clamp(lvl(), 0.0, 1.0));',
    '  gl_FragColor = vec4(club(col, vUv), 1.0);',
    '}',
  ];

  G.define('datamatrix', {
    palette: [0.04, K.COMPL],
    build: function (ctx) {
      var ev = events();
      var cols = new Float32Array(32);
      var p = K.pass(ctx, DATAMATRIX.join('\n'), own({ uCut: { value: 0 }, uCutPrev: { value: 0 }, uCutMorph: { value: 1 },
        uCols: { value: cols } }));
      var cut = 0, morph = 1, jump = jumper();
      return {
        frame: function (an, s) {
          ev.step(s);
          counters(p.u, ev);
          var dt = Math.max(0, Math.min(0.3, an.dt));
          jump(p.u, ev, dt);
          // The spectrum's 32 columns, each the mean of its bands, smoothed in time.
          var nb = an.bands.length, rr = Math.min(1, s.params.react);
          for (var c = 0; c < 32; c++) {
            var lo = Math.floor(c * nb / 32), hi = Math.max(lo + 1, Math.floor((c + 1) * nb / 32)), sum = 0;
            for (var q = lo; q < hi; q++) sum += an.bands[q];
            var want = sum / (hi - lo) * rr;
            cols[c] += (want - cols[c]) * (1 - Math.exp(-dt / (want > cols[c] ? 0.15 : 0.4)));
          }
          // The rows are cut anew every eight kicks, wiped in over 0.3 s.
          var next = Math.floor(ev.kicks / 8) % 997;
          if (next !== cut) { p.u.uCutPrev.value = cut; cut = next; morph = 0; }
          morph = Math.min(1, morph + Math.max(0, an.dt) / 0.3);
          p.u.uCut.value = cut;
          p.u.uCutMorph.value = morph;
          p.render(null);
        },
        resize: function () {},
        dispose: function () { p.dispose(); },
      };
    },
  });

  // ---- glitch. ------------------------------------------------------------------------------------

  // The base: a polygon of this section's sides with a thick neon edge and striped inside, turning
  // and swelling on the beat, square frames running outward, the spectrum's blocks at the foot.
  var GLITCH_BASE = [
    VIVID,
    'float poly(vec2 p, float n, float r) {',
    '  float a = atan(p.y, p.x), s = TAU / n;',
    '  return cos(floor(0.5 + a / s) * s - a) * length(p) - r;',
    '}',
    'void main() {',
    '  vec2 p = centred(vUv) - panC() * 0.3;',
    '  float n = 3.0 + floor(varyNow(1.0) * 4.0);',
    '  float R = 0.3 * (1.0 + (0.06 * uPulse + 0.04 * uPunch + 0.03 * uSnap) * uMotion * mix(0.4, 1.0, uFlash));',
    '  vec2 q = rot(p, uTime * 0.35 * (varyNow(2.0) > 0.5 ? 1.0 : -1.0) + uTurn * TAU / n * 0.5 * uMotion);',
    '  float d = poly(q, n, R);',
    '  float sq = max(abs(p.x), abs(p.y));',
    '  float fd = (fract(sq * 6.0 - uTime * 0.5) - 0.5) / 6.0;',
    '  vec3 col = even(tone(-0.7)) * 0.3 * stroke(fd, 6.0) * smoothstep(0.08, 0.3, sq);',
    '  float sv = (q.x + q.y) * 9.0 + uTime * 0.8;',
    '  float st = smoothstep(-fwidth(sv), fwidth(sv), abs(fract(sv) - 0.5) - 0.25);',
    '  float inside = 1.0 - smoothstep(-pxw(1.5), pxw(1.5), d);',
    '  col = mix(col, even(tone(0.7)) * (0.16 + 0.3 * st), inside);',
    '  col += even(tone(0.1)) * 1.1 * stroke(d, 16.0);',
    '  col += accentC() * 0.5 * stroke(d + 0.045, 6.0);',
    '  float hw = 0.5 * uRes.x / min(uRes.x, uRes.y), bot = -0.5 * uRes.y / min(uRes.x, uRes.y);',
    '  float bx = (centred(vUv).x + hw) / (2.0 * hw) * 24.0;',
    '  float h = spec((floor(bx) + 0.5) / 24.0) * 0.24;',
    '  float onb = step(centred(vUv).y, bot + h) * step(fract(bx), 0.82);',
    '  col = mix(col, even(tone(floor(bx) / 12.0 - 1.0)) * 0.8, onb);',
    '  gl_FragColor = vec4(vivid(col), 1.0);',
    '}',
  ];
  // The datamosh: a block of 32 design pixels either refreshes from the base or (moshed) keeps the
  // last frame dragged along the base's motion, the new picture bleeding through faintly, as a
  // video's P-frames do when their I-frame is gone. Which blocks are moshed changes on a snare.
  var GLITCH_MOSH = [
    'uniform sampler2D uBase, uPrev; uniform float uMosh, uSnaps;',
    'void main() {',
    '  vec2 blk = floor(vUv * uRes / (32.0 * uRes.y / 1080.0));',
    '  float pick = h1(blk.x * 7.13 + blk.y * 131.7 + uSnaps * 3.31 + uVariant * 17.0);',
    '  float moshed = step(1.0 - uMosh, pick);',
    '  vec2 cp = centred(vUv);',
    '  vec2 flow = (vec2(-cp.y, cp.x) * 0.004 + cp * 0.003) * uPace',
    '    + (vec2(h1(blk.x + blk.y * 3.1), h1(blk.y + blk.x * 5.7)) - 0.5) * 0.006;',
    '  flow *= uWarp * uFr * uMotion;',
    '  vec3 was = texture2D(uPrev, vUv - flow * min(uRes.x, uRes.y) / uRes).rgb;',
    '  vec3 now = texture2D(uBase, vUv).rgb;',
    '  vec3 c = mix(now, max(was * pow(mix(0.9, 0.995, uTrails), uFr), now * 0.35), moshed);',
    '  gl_FragColor = vec4(max(c - 0.002 * uFr, 0.0), 1.0);',
    '}',
  ];
  // The screen: block displacement. On a snare, a few macroblocks (at most 15%) (of the mosh's grid) show a block a few
  // blocks away and a fifth of the horizontal slices are thrown sideways, both as far as the glitch still rings;
  // an RGB split of 2-12 design pixels on the kick. Moved, never lit: the picture's light stays its own.
  var GLITCH_SHOW = [
    'uniform sampler2D uMoshT; uniform float uKicks, uSnaps, uHats, uGl;',
    'void main() {',
    '  vec2 uv = vUv;',
    '  vec2 bs = 32.0 * uRes.y / 1080.0 / uRes;',
    '  vec2 blk = floor(uv / bs);',
    '  float jump = step(1.0 - 0.15 * uGl, h1(blk.x * 3.1 + blk.y * 17.3 + uSnaps * 5.7));',
    '  uv += floor((vec2(h1(blk.x + uSnaps * 1.3), h1(blk.y + uSnaps * 2.9)) - 0.5) * 8.0) * bs * jump * uWarp * uMotion;',
    '  float ns = 10.0 + floor(h1(uSnaps * 1.7 + uVariant) * 24.0);',
    '  float sl = floor(vUv.y * ns);',
    '  float hit = step(0.8, h1(sl * 3.7 + uSnaps * 11.1));',
    '  uv.x += (h1(sl * 9.1 + uSnaps) - 0.5) * 0.3 * uGl * hit * uWarp * uMotion;',
    '  uv = fract(uv);',
    '  float sh = (2.0 + 10.0 * uPunch) * uMotion / 1080.0 * uRes.y / uRes.x;',
    '  vec3 c = vec3(texture2D(uMoshT, uv + vec2(sh, 0.0)).r, texture2D(uMoshT, uv).g,',
    '    texture2D(uMoshT, uv - vec2(sh, 0.0)).b);',
    '  gl_FragColor = vec4(club(c, vUv), 1.0);',
    '}',
  ];

  G.define('glitch', {
    palette: [0.62, K.TRIAD],
    build: function (ctx) {
      var ev = events();
      var base = K.pass(ctx, GLITCH_BASE.join('\n'));
      var mosh = K.pass(ctx, GLITCH_MOSH.join('\n'), { uBase: { value: null }, uPrev: { value: null },
        uMosh: { value: 0 }, uSnaps: { value: 0 } });
      var show = K.pass(ctx, GLITCH_SHOW.join('\n'), own({ uMoshT: { value: null }, uGl: { value: 0 } }));
      var baseT = null, a = null, b = null;
      var gl = 0, moshAmt = 0;
      function make(W, H) {
        [baseT, a, b].forEach(function (t) { if (t) t.dispose(); });
        baseT = K.target(ctx, W, H);
        a = K.target(ctx, W, H);
        b = K.target(ctx, W, H);
      }
      make(ctx.w, ctx.h);
      return {
        frame: function (an, s) {
          ev.step(s);
          var rr = Math.min(1, s.params.react), dt = Math.max(0, Math.min(0.3, an.dt));
          // The glitch rings on a snare; a new section moshes every block, and the next scene shows
          // through block by block as the mosh lets go. Not on the kick: with a jump of the slices
          // on every kick and the polygon's edge thrown out by a sixth of its radius, it read 4
          // flashes a second at 175 bpm (main's reader, 2026-12-01).
          gl *= Math.exp(-dt / 0.35);
          moshAmt *= Math.exp(-dt / (0.6 + 2 * s.params.trails));
          if (ev.snare) { gl = Math.max(gl, 0.7 * rr); moshAmt = Math.max(moshAmt, 0.35 * rr); }
          if (ev.fresh) { gl = rr; moshAmt = rr; }
          counters(show.u, ev);
          mosh.u.uSnaps.value = ev.snaps % 997;
          mosh.u.uMosh.value = 0.08 * rr + moshAmt;
          show.u.uGl.value = gl;
          base.render(baseT);
          mosh.u.uBase.value = baseT.texture;
          mosh.u.uPrev.value = a.texture;
          mosh.render(b);
          var t = a; a = b; b = t;
          show.u.uMoshT.value = a.texture;
          show.render(null);
        },
        resize: make,
        dispose: function () {
          [baseT, a, b].forEach(function (t) { t.dispose(); });
          [base, mosh, show].forEach(function (p) { p.dispose(); });
        },
      };
    },
  });

  // ---- scope. -------------------------------------------------------------------------------------

  // The phosphor: the last frame fades by the trails (per 60th of a second) and spreads a little;
  // what is left under a floor goes to black. No pump on the kick (rule project.viz-flash-safe).
  var SCOPE_DECAY = K.FEED.concat([
    'void main() {',
    '  vec2 p = centred(vUv);',
    '  vec3 c = mix(prev(p), prevLod(p, 1.5), 0.1) * fade(0.55, 0.93);',
    '  gl_FragColor = vec4(max(c - 0.0015 * uFr, 0.0), 1.0);',
    '}',
  ]);
  // The beam: 510 segments through the figure's 256 points (Catmull-Rom between them), each a
  // quad as wide as the glow, its end capped; the figure turned slowly and breathing on the beat.
  var SCOPE_VS = [
    'attribute float seg; attribute vec2 corner;',
    'uniform sampler2D uLR; uniform vec2 uRes; uniform float uN, uWide, uScale, uSpin;',
    'varying vec2 vLoc; varying float vLen; varying float vK; varying vec2 vUv;',
    'vec2 pt(float i) { return texelFetch(uLR, ivec2(int(clamp(i, 0.0, 255.0)), 0), 0).xy; }',
    'vec2 at(float k) {',
    '  float i = floor(k), f = k - i;',
    '  vec2 a = pt(i - 1.0), b = pt(i), c = pt(i + 1.0), d = pt(i + 2.0);',
    '  vec2 q = 0.5 * (2.0 * b + (c - a) * f + (2.0 * a - 5.0 * b + 4.0 * c - d) * f * f',
    '    + (3.0 * b - a - 3.0 * c + d) * f * f * f);',
    '  float cs = cos(uSpin), sn = sin(uSpin);',
    '  return vec2(cs * q.x - sn * q.y, sn * q.x + cs * q.y) * uScale;',
    '}',
    'void main() {',
    '  vec2 A = at(seg / uN * 255.0), B = at((seg + 1.0) / uN * 255.0);',
    '  float m = min(uRes.x, uRes.y);',
    '  vec2 dpx = (B - A) * m;',
    '  float len = length(dpx);',
    '  vec2 dir = len > 1e-4 ? dpx / len : vec2(1.0, 0.0);',
    '  vec2 P = A * m + dir * corner.x * (len + uWide) + vec2(-dir.y, dir.x) * corner.y * uWide;',
    '  vLoc = vec2(corner.x * (len + uWide), corner.y * uWide);',
    '  vLen = len; vK = seg / uN; vUv = vec2(0.0);',
    '  gl_Position = vec4(P / uRes * 2.0, 0.0, 1.0);',
    '}',
  ].join('\n');
  // A slow beam burns brighter (a phosphor lit for longer), its core whiter than its glow; the
  // trace runs through the harmony's hues along its length.
  var SCOPE_FS = [
    VIVID,
    'uniform float uBeam, uWide, uDeposit;',
    'varying vec2 vLoc; varying float vLen; varying float vK;',
    'void main() {',
    '  float d = vLoc.x > vLen ? length(vec2(vLoc.x - vLen, vLoc.y)) : abs(vLoc.y);',
    '  float core = exp(-d * d / (uBeam * uBeam));',
    '  float halo = exp(-d * d * 4.0 / (uWide * uWide)) * 0.25;',
    '  float slow = 5.0 / (vLen + 5.0);',
    '  vec3 ink = vivid(even(tone(sin(vK * TAU + uTime * 0.2))));',
    '  gl_FragColor = vec4((mix(ink, vec3(1.0), 0.45 * core) * core + ink * halo) * slow * uDeposit, 1.0);',
    '}',
  ];
  var SCOPE_SHOW = K.BLOOM.concat([
    'void main() {',
    '  vec3 c = texture2D(uTex, vUv).rgb + bloom(vUv) * 0.5 * uGlow;',
    '  gl_FragColor = vec4(club(max(c - 0.003, 0.0), vUv), 1.0);',
    '}',
  ]);
  var SEGS = 510;
  var tmp = new Float32Array(256);
  /** A [1 2 1] smoothing of 256 points into out (which may be the input). */
  function smooth(src, out) {
    for (var i = 0; i < 256; i++) tmp[i] = (src[Math.max(0, i - 1)] + 2 * src[i] + src[Math.min(255, i + 1)]) / 4;
    out.set(tmp);
    return out;
  }
  // The delays of the embedding, in points of the 256 (about 0.7-2.3 ms at 48 kHz): a quarter of a
  // bass note's or a chord tone's period, so a mono voice draws an ellipse, a chord a rosette.
  var TAUS = [4, 7, 10, 14];

  G.define('scope', {
    palette: [0.3, K.ANALOG],
    build: function (ctx) {
      var ev = events();
      var decay = K.pass(ctx, SCOPE_DECAY.join('\n'), { uPrev: { value: null } });
      var show = K.pass(ctx, SCOPE_SHOW.join('\n'), { uTex: { value: null } });
      var lr = new Float32Array(256 * 4), sl = new Float32Array(256), sr = new Float32Array(256);
      var tex = new THREE.DataTexture(lr, 256, 1, THREE.RGBAFormat, THREE.FloatType);
      tex.minFilter = THREE.NearestFilter;
      tex.magFilter = THREE.NearestFilter;
      tex.needsUpdate = true;
      var seg = new Float32Array(SEGS * 4), corner = new Float32Array(SEGS * 8), index = [];
      for (var i = 0; i < SEGS; i++) {
        for (var c = 0; c < 4; c++) {
          seg[i * 4 + c] = i;
          corner[(i * 4 + c) * 2] = c & 1;
          corner[(i * 4 + c) * 2 + 1] = c & 2 ? 1 : -1;
        }
        index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2);
      }
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SEGS * 12), 3));
      geo.setAttribute('seg', new THREE.BufferAttribute(seg, 1));
      geo.setAttribute('corner', new THREE.BufferAttribute(corner, 2));
      geo.setIndex(index);
      var mat = K.material(ctx, SCOPE_FS.join('\n'), { uLR: { value: tex }, uN: { value: SEGS }, uWide: { value: 7 },
        uBeam: { value: 2 }, uScale: { value: 0.4 }, uSpin: { value: 0 }, uDeposit: { value: 0 } },
      { vertexShader: SCOPE_VS, transparent: true, blending: THREE.AdditiveBlending });
      var beam = new THREE.Mesh(geo, mat);
      beam.frustumCulled = false;
      var scene = new THREE.Scene();
      scene.add(beam);
      var a = null, b = null, spin = 0, tau = TAUS[1], fig = new Float32Array(512), drawn = false;
      function make(W, H) {
        if (a) { a.dispose(); b.dispose(); }
        a = K.target(ctx, W, H, false, true);
        b = K.target(ctx, W, H, false, true);
      }
      make(ctx.w, ctx.h);
      return {
        frame: function (an, s) {
          ev.step(s);
          var m = s.m, U = ctx.U, rr = Math.min(1, s.params.react), dt = Math.max(0, Math.min(0.3, an.dt));
          // The delay eases to this section's over half a second (cut, the figure changed at once).
          tau += (TAUS[Math.floor(m.variant * 3.999)] - tau) * (1 - Math.exp(-dt / 0.5));
          var ti = Math.floor(tau), tf = tau - ti;
          // Each channel smoothed twice by a [1 2 1] kernel (a low pass near 1.5 kHz): the hats and
          // the snare's noise scribbled over the figure the voices draw.
          var L = smooth(smooth(an.waveL, sl), sl), R = smooth(smooth(an.waveR, sr), sr);
          var t = U.uTime.value, sum = 0;
          // The beam follows the sound's figure over 60 ms, never jumping to a new one within a
          // frame: a figure drawn afresh every frame read 3.5 flashes a second at a capped 44 fps
          // by main's reader (scope, 124 bpm, 2026-12-01), where each frame laid more light.
          var ease = drawn ? 1 - Math.exp(-dt / 0.06) : 1;
          drawn = true;
          // At react 0 a 3:2 figure turning slowly stands in for the sound.
          for (var k = 0; k < 256; k++) {
            var x = L[k] * rr + (1 - rr) * 0.8 * Math.sin(k / 255 * Math.PI * 6 + t * 0.3);
            var y = (R[Math.min(255, k + ti)] * (1 - tf) + R[Math.min(255, k + ti + 1)] * tf) * rr + (1 - rr) * 0.8 * Math.sin(k / 255 * Math.PI * 4);
            fig[k * 2] += (x - fig[k * 2]) * ease;
            fig[k * 2 + 1] += (y - fig[k * 2 + 1]) * ease;
            lr[k * 4] = fig[k * 2];
            lr[k * 4 + 1] = fig[k * 2 + 1];
            sum += x * x + y * y;
          }
          tex.needsUpdate = true;
          var rms = Math.sqrt(sum / 512);
          // It turns slowly at the tempo's pace (a snare no longer twists it at once).
          spin += dt * 0.08 * ctx.pace * s.params.trails;
          var S = Math.max(0.5, Math.min(ctx.w, ctx.h) / 1080);
          var u = mat.uniforms;
          u.uSpin.value = -Math.PI / 4 + 0.3 * Math.sin(spin);
          u.uScale.value = 0.42 * (1 + 0.05 * U.uPulse.value * m.motion * (0.4 + 0.6 * m.flashGain));
          u.uBeam.value = Math.max(1.5, 2 * S);
          u.uWide.value = Math.max(4, 8 * S);
          // The beam's light: as bright as the passage is loud (the exposure does the rest), none
          // for a figure collapsed to a dot (silence), per 60th of a second; no pump on the kick.
          u.uDeposit.value = 0.32 * Math.min(1, rms / 0.12) * U.uFr.value;
          decay.u.uPrev.value = a.texture;
          decay.render(b);
          var r = ctx.renderer, clear = r.autoClear;
          r.autoClear = false;
          r.setRenderTarget(b);
          r.render(scene, ctx.ortho);
          r.autoClear = clear;
          show.u.uTex.value = b.texture;
          show.render(null);
          var x2 = a; a = b; b = x2;
        },
        resize: make,
        dispose: function () {
          a.dispose(); b.dispose(); decay.dispose(); show.dispose();
          geo.dispose(); mat.dispose(); tex.dispose();
        },
      };
    },
  });

  // ---- marquee. -----------------------------------------------------------------------------------

  // The text: two lines (the artist, the title) of 256 canvas pixels each, the letters in red and
  // their outline (a 12 px stroke) in green, on nothing, each repeated along its row with a
  // separator; uLen is each line's repeat in canvas pixels.
  var MARQUEE = [
    VIVID,
    'uniform sampler2D uText; uniform vec2 uLen; uniform float uKicks, uSnaps, uHats, uJumpK, uJump, uSlide;',
    'vec2 ink(float li, float x, float y) {',
    '  float len = li < 0.5 ? uLen.x : uLen.y;',
    '  vec2 uv = vec2(x / 2048.0, (li < 0.5 ? 0.5 : 0.0) + clamp(y, 0.0, 1.0) * 0.5);',
    // The derivatives of the unwrapped coordinate: the wrap would read a far mip level at its seam.
    '  vec2 gx = dFdx(uv), gy = dFdy(uv);',
    '  uv.x = mod(x, len) / 2048.0;',
    '  return textureGrad(uText, uv, gx, gy).rg * step(0.0, y) * step(y, 1.0);',
    '}',
    // Rows of type inside the middle 90% of the height (keystone and overscan crop a projector's
    // edges), artist and title in turn, scrolling against each other; each cut into slices
    // that jump on every second kick (travelling over 0.25 s) and shear on the snare; stretched
    // on the beat; filled or outlined.
    'vec3 board(vec2 uv, float v) {',
    '  float n = 3.0 + floor(h1(v * 7.7) * 3.0 + 1.5 * clamp(uDensity - 0.5, 0.0, 1.0));',
    '  float y = (uv.y - 0.05) / 0.9 * n + uSlide;',
    '  float row = floor(y), fy = fract(y);',
    '  float inRow = step(0.06, fy) * step(fy, 0.94) * step(0.05, uv.y) * step(uv.y, 0.95);',
    '  float ly = (fy - 0.06) / 0.88;',
    '  float rs = mod(row, 64.0) * 3.17 + v * 29.0;',
    '  float li = mod(row, 2.0);',
    '  float k = 256.0 / (uRes.y * 0.9 / n * 0.88);',
    '  float x = uv.x * uRes.x * k + (li < 0.5 ? 1.0 : -1.0) * uTime * (150.0 + 250.0 * h1(rs));',
    '  float ns = 2.0 + floor(h1(rs + 1.1) * 3.0);',
    '  float sl = floor(ly * ns);',
    '  x += mix(h1(rs + sl * 7.1 + (uJumpK - 1.0) * 0.37), h1(rs + sl * 7.1 + uJumpK * 0.37), uJump) * 360.0 * min(uReact, 1.0) * uMotion;',
    '  x += uSnap * (sl - ns * 0.5) * 70.0 * uMotion;',
    '  float sy = (ly - 0.5) / (1.0 + 0.12 * uPulse * uMotion * mix(0.4, 1.0, uFlash)) + 0.5;',
    '  vec2 a = ink(li, x, sy);',
    '  float fill = a.x, edge = a.y;',
    '  vec3 c = vivid(even(tone(sin(mod(row, 64.0) * 1.9 + v * 5.0))));',
    '  c = mix(c, accentC(), 0.35 * uSnap * step(0.5, h1(rs + uSnaps)));',
    '  float outline = step(0.5, h1(rs + 2.3));',
    '  return c * mix(fill * 0.42 + edge * 0.5, edge, outline) * inRow;',
    '}',
    'void main() {',
    '  vec3 col = board(vUv, uVariant);',
    // A new section's board wipes in on a slant behind a line in the key's colour.
    '  if (uMorph < 0.999) {',
    '    float wx = uMorph * 1.3 - 0.15 + (vUv.y - 0.5) * 0.2;',
    '    col = mix(col, board(vUv, uPrevVariant), step(wx, vUv.x));',
    '    col = mix(col, vivid(even(tone(0.0))) * 1.2, step(abs(vUv.x - wx) * uRes.x, 4.0));',
    '  }',
    '  gl_FragColor = vec4(club(col, vUv), 1.0);',
    '}',
  ];

  // What the marquee last set in type (a test reads it): its two lines and how often it was made.
  var shown = { lines: ['', ''], made: 0 };
  /** The two lines for what plays: the artist and the title, or the site's name twice. */
  function lines() {
    var P = window.SonicProjector;
    var t = P && P.playing ? P.playing() : null;
    if (t && (t.artist || t.title)) return [t.artist || t.title, t.title || t.artist];
    var meta = document.querySelector('meta[property="og:site_name"]');
    var name = (meta && meta.getAttribute('content')) || document.title;
    return [name, name];
  }

  G.define('marquee', {
    palette: [0.87, K.SPLIT],
    build: function (ctx) {
      var ev = events();
      var canvas = document.createElement('canvas');
      canvas.width = 2048;
      canvas.height = 512;
      var g2 = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
      var tex = new THREE.CanvasTexture(canvas);
      var p = K.pass(ctx, MARQUEE.join('\n'), own({ uText: { value: tex }, uLen: { value: new THREE.Vector2(2048, 2048) },
        uSlide: { value: 0 } }));
      var key = '', lookedAt = -1, slide = 0, jump = jumper();
      /** Each line in heavy capitals, repeated with a separator, squeezed to fit the canvas. */
      function draw(two) {
        g2.setTransform(1, 0, 0, 1, 0, 0);
        g2.clearRect(0, 0, 2048, 512);
        g2.globalCompositeOperation = 'lighter';
        g2.fillStyle = '#f00';
        g2.strokeStyle = '#0f0';
        g2.lineWidth = 12;
        g2.lineJoin = 'round';
        g2.textBaseline = 'alphabetic';
        g2.font = '900 280px "Helvetica Neue", Helvetica, Arial, system-ui, sans-serif';
        two.forEach(function (line, i) {
          var text = line.toLocaleUpperCase() + '   •   ';
          var w = Math.max(1, g2.measureText(text).width + 12);
          var sx = Math.min(1, 2048 / w);
          g2.setTransform(sx, 0, 0, 1, 0, 0);
          g2.fillText(text, 6, i * 256 + 236);
          g2.strokeText(text, 6, i * 256 + 236);
          p.u.uLen.value.setComponent(i, Math.min(2048, w));
        });
        g2.setTransform(1, 0, 0, 1, 0, 0);
        tex.needsUpdate = true;
        shown.lines = two.slice();
        shown.made += 1;
      }
      return {
        frame: function (an, s) {
          ev.step(s);
          // What plays is looked at twice a second; the text is drawn again only when it changed.
          if (lookedAt < 0 || an.t - lookedAt > 0.5 || an.t < lookedAt) {
            lookedAt = an.t;
            var two = lines(), k2 = two.join('\n');
            if (k2 !== key) { key = k2; draw(two); }
          }
          // The rows slide half a row on every second kick, eased over 0.25 s (on every kick over 80
          // ms, the huge type read 3.5 flashes a second at 124 bpm).
          var dt = Math.max(0, Math.min(0.3, an.dt));
          slide += (Math.floor(ev.kicks / 2) * 0.5 - slide) * (1 - Math.exp(-dt / 0.25));
          counters(p.u, ev);
          jump(p.u, ev, dt);
          p.u.uSlide.value = slide % 64;
          p.render(null);
        },
        resize: function () {},
        dispose: function () { p.dispose(); tex.dispose(); },
      };
    },
  });

  // ---- emergence. ---------------------------------------------------------------------------------

  // Kobayashi's anisotropic phase field (Physica D 63, 1993): p is 1 in the crystal, 0 in the melt,
  // T the temperature (0 the undercooled melt, 1 the melting point); the interface's energy
  // eps(theta) = eps0 (1 + delta cos(j (theta - theta0))) picks j directions of growth, and the
  // latent heat K released at the front slows it and splits it into branches. Two passes a step:
  // the gradient's terms (scaled by 1000 for half floats), then the update. dx 0.03, dt 0.0002, tau
  // 0.0003, eps0 0.01, alpha 0.9, gamma 10, as in the paper. The state: p, T, the grain's place in
  // the harmony (a seed's, carried into the cells it grows into) and the level it grew in.
  var EM_AUX = [
    'uniform sampler2D uState; uniform vec2 uSim; uniform float uJ, uTheta0, uDelta;',
    'void main() {',
    '  vec2 px = 1.0 / uSim;',
    '  float gx = (texture2D(uState, vUv + vec2(px.x, 0.0)).r - texture2D(uState, vUv - vec2(px.x, 0.0)).r) / 0.06;',
    '  float gy = (texture2D(uState, vUv + vec2(0.0, px.y)).r - texture2D(uState, vUv - vec2(0.0, px.y)).r) / 0.06;',
    '  float th = abs(gx) + abs(gy) > 1e-6 ? atan(gy, gx) : 0.0;',
    '  float eps = 0.01 * (1.0 + uDelta * cos(uJ * (th - uTheta0)));',
    '  float de = -0.01 * uJ * uDelta * sin(uJ * (th - uTheta0));',
    '  gl_FragColor = vec4(eps * de * gx, eps * de * gy, eps * eps, 0.0) * 1000.0;',
    '}',
  ];
  var EM_STEP = [
    'uniform sampler2D uState, uAux; uniform vec2 uSim; uniform vec4 uSeed;',
    'uniform float uK, uBath, uRelax, uMelt, uRec, uNoise;',
    'void main() {',
    '  vec2 px = 1.0 / uSim; vec2 uv = vUv;',
    '  vec4 c = texture2D(uState, uv);',
    '  vec4 e = texture2D(uState, uv + vec2(px.x, 0.0)), w = texture2D(uState, uv - vec2(px.x, 0.0));',
    '  vec4 n = texture2D(uState, uv + vec2(0.0, px.y)), s = texture2D(uState, uv - vec2(0.0, px.y));',
    '  vec2 dg = texture2D(uState, uv + px).rg + texture2D(uState, uv - px).rg',
    '    + texture2D(uState, uv + vec2(px.x, -px.y)).rg + texture2D(uState, uv - vec2(px.x, -px.y)).rg;',
    '  vec2 lap = (4.0 * (e.rg + w.rg + n.rg + s.rg) + dg - 20.0 * c.rg) / (6.0 * 0.0009);',
    '  float t1 = (texture2D(uAux, uv + vec2(0.0, px.y)).x - texture2D(uAux, uv - vec2(0.0, px.y)).x) * 1e-3 / 0.06;',
    '  float t2 = -(texture2D(uAux, uv + vec2(px.x, 0.0)).y - texture2D(uAux, uv - vec2(px.x, 0.0)).y) * 1e-3 / 0.06;',
    '  float e2 = texture2D(uAux, uv).z * 1e-3;',
    '  float p = c.r, T = c.g;',
    '  float m = 0.9 / PI * atan(10.0 * (1.0 - T));',
    '  float chi = hash(uv * uSim + uNoise) - 0.5;',
    '  float dp = 0.0002 / 0.0003 * (t1 + t2 + e2 * lap.x + p * (1.0 - p) * (p - 0.5 + m + 0.012 * chi));',
    '  float p2 = clamp(p + dp - uMelt * p, 0.0, 1.0);',
    '  float T2 = T + 0.0002 * lap.y + uK * (p2 - p) + uRelax * (uBath - T);',
    // A cell of the melt takes the place in the harmony of the crystal growing into it.
    '  float wsum = e.r + w.r + n.r + s.r;',
    '  float hb = wsum > 1e-3 ? (e.b * e.r + w.b * w.r + n.b * n.r + s.b * s.r) / wsum : c.b;',
    '  float hue = p < 0.5 ? mix(c.b, hb, clamp(wsum, 0.0, 1.0)) : c.b;',
    '  float rec = p < 0.5 && p2 >= 0.5 ? uRec : (p2 < 0.2 ? 0.0 : c.a);',
    '  if (length((uv - uSeed.xy) * uSim) < uSeed.z) { p2 = 1.0; hue = uSeed.w; rec = uRec; }',
    '  gl_FragColor = vec4(p2, T2, hue, rec);',
    '}',
  ];
  // The crystal on black: its edge a line of light in its grain's colour, its inside dark and
  // lit by relief, brighter where it grew in a loud passage; the latent heat glows in the key
  // at the growing tips; the view turns slowly at the music's pace and breathes a little on the
  // beat. No push or glint on the kick: its edges moved and lit on every kick, and it read 3
  // flashes a second at 124 bpm and a capped 44 fps (main's reader, 2026-12-01).
  var EM_SHOW = [
    VIVID,
    'uniform sampler2D uState; uniform vec2 uSim; uniform float uSpinV;',
    'void main() {',
    '  vec2 asp = vec2(uRes.x / uRes.y, 1.0);',
    '  vec2 uv = rot((vUv - 0.5) * asp, uSpinV) / asp',
    '    * (1.0 - 0.02 * uPulse * uMotion * mix(0.4, 1.0, uFlash)) + 0.5;',
    '  vec2 px = 1.0 / uSim;',
    '  vec4 s = texture2D(uState, uv);',
    '  float pe = texture2D(uState, uv + vec2(px.x, 0.0)).r, pw = texture2D(uState, uv - vec2(px.x, 0.0)).r;',
    '  float pn = texture2D(uState, uv + vec2(0.0, px.y)).r, ps = texture2D(uState, uv - vec2(0.0, px.y)).r;',
    '  vec3 nrm = normalize(vec3((pw - pe) * 2.0, (ps - pn) * 2.0, 1.0));',
    '  float light = clamp(dot(nrm, normalize(vec3(-0.5, 0.6, 0.6))), 0.0, 1.0);',
    '  float p = s.r;',
    '  float w = fwidth(p) * 1.2 + 1e-3;',
    '  float edge = 1.0 - smoothstep(w, 2.5 * w, abs(p - 0.5));',
    '  float solid = smoothstep(0.4, 0.6, p);',
    '  vec3 ink = vivid(even(tone(s.b * 2.0 - 1.0)));',
    '  vec3 col = ink * solid * (0.025 + 0.12 * s.a) * (0.4 + 0.9 * light);',
    '  col += mix(ink, vec3(1.0), 0.2) * edge * 0.85;',
    // The heat glows only just outside the interface: the melt far from it warms up as the crystal
    // grows (to about K times the solid's share) and, lit, it filled the screen.
    '  col += vivid(even(tone(0.6))) * 1.2 * smoothstep(0.7, 1.2, s.g) * smoothstep(0.02, 0.3, p) * (1.0 - solid) * 0.3 * (0.4 + 0.6 * loud());',
    '  gl_FragColor = vec4(club(max(col - 0.003, 0.0), vUv), 1.0);',
    '}',
  ];

  G.define('emergence', {
    palette: [0.54, K.TRIAD],
    build: function (ctx) {
      var ev = events();
      var aux = K.pass(ctx, EM_AUX.join('\n'), { uState: { value: null }, uSim: { value: new THREE.Vector2(1, 1) },
        uJ: { value: 6 }, uTheta0: { value: 0 }, uDelta: { value: 0.03 } });
      var step = K.pass(ctx, EM_STEP.join('\n'), { uState: { value: null }, uAux: { value: null },
        uSim: { value: new THREE.Vector2(1, 1) }, uSeed: { value: new THREE.Vector4(0, 0, 0, 0) },
        uK: { value: 1.8 }, uBath: { value: 0 }, uRelax: { value: 0.0005 }, uMelt: { value: 0 },
        uRec: { value: 0.5 }, uNoise: { value: 0 } });
      var show = K.pass(ctx, EM_SHOW.join('\n'), { uState: { value: null }, uSim: { value: new THREE.Vector2(1, 1) },
        uSpinV: { value: 0 } });
      // The state carried into a grid of another size (resampled, so the crystal stays).
      var carryOver = K.pass(ctx, 'uniform sampler2D uSrc; void main() { gl_FragColor = texture2D(uSrc, vUv); }',
        { uSrc: { value: null } });
      var a = null, b = null, x = null, detail = -1, gw = 0, gh = 0;
      var carry = 0, melt = 0, quench = 0, life = 0, seeds = 0, rest = 0;
      /** A new habit of growth: four- or six-fold, its axes, its anisotropy, its latent heat. */
      function habit() {
        aux.u.uJ.value = Math.random() < 0.6 ? 6 : 4;
        aux.u.uTheta0.value = Math.random() * Math.PI;
        aux.u.uDelta.value = 0.02 + 0.03 * Math.random();
        step.u.uK.value = 1.6 + 0.3 * Math.random();
      }
      /** The grid for this detail and the picture's aspect. It is made again only when its size
       *  changes, the state carried across: viz-gl.js steps its render scale (resize) on every
       *  slow or calm spell, and a grid made blank there wiped the crystal in one frame, a cut of
       *  the whole picture (a review, 2026-12-01). */
      function make() {
        var long = Math.round(240 + 160 * detail);
        var W = ctx.w >= ctx.h ? long : Math.round(long * ctx.w / ctx.h);
        var H = ctx.w >= ctx.h ? Math.round(long * ctx.h / ctx.w) : long;
        if (a && W === gw && H === gh) return;
        gw = W; gh = H;
        var was = a;
        [b, x].forEach(function (t) { if (t) t.dispose(); });
        a = K.target(ctx, W, H);
        b = K.target(ctx, W, H);
        x = K.target(ctx, W, H);
        [aux, step, show].forEach(function (p) { p.u.uSim.value.set(W, H); });
        if (was) {
          carryOver.u.uSrc.value = was.texture;
          carryOver.render(a);
          was.dispose();
        } else {
          seeds = 0;
          life = 0;
        }
      }
      habit();
      return {
        frame: function (an, s) {
          if (Math.abs(s.params.detail - detail) > 0.05) { detail = s.params.detail; make(); }
          ev.step(s);
          var m = s.m, rr = Math.min(1, s.params.react), dt = Math.max(0, Math.min(0.3, an.dt));
          life += dt;
          // A new section (or a crystal grown for 24 s) melts the field over 1.6 s, then a quench
          // cools the melt again and a new habit waits for the next kicks.
          if (melt <= 0 && quench <= 0 && (ev.fresh || life > 24)) melt = 1.6;
          if (melt > 0) {
            melt -= dt;
            if (melt <= 0) { quench = 0.4; seeds = 0; life = 0; habit(); }
          } else if (quench > 0) quench -= dt;
          var growing = melt <= 0 && quench <= 0;
          step.u.uBath.value = melt > 0 ? 1.6 : 0;
          // No cold bath while it grows: the latent heat (K above 1) stops the crystal before it fills
          // the field (a fraction about 1/K solid), so the black between its branches stays.
          step.u.uRelax.value = melt > 0 ? 0.004 : quench > 0 ? 0.02 : 0;
          step.u.uMelt.value = melt > 0 ? 0.003 : 0;
          step.u.uRec.value = rr * Math.max(0, Math.min(1, (m.level - 0.4) / 1.1)) + (1 - rr) * 0.5;
          // A kick nucleates a seed (five a crystal at most); at react 0 one comes every 4 s; the
          // first three come at once (a crystal to see within a second of the mode or the melt).
          rest += dt;
          var seed = growing && seeds < 5 && (seeds < 3 || (rr > 0 ? ev.kick : rest > 4));
          // The steps of the simulation follow the clock (520 a second at the tempo's pace, slower
          // as the music falls quiet), at most 40 a frame (at 4 fps a fifth of the clock's).
          carry += 520 * s.params.speed * ctx.pace * dt;
          var steps = Math.min(40, Math.floor(carry));
          carry = Math.min(carry - steps, 1);
          for (var i = 0; i < steps; i++) {
            if (i === 0 && seed) {
              step.u.uSeed.value.set(0.12 + 0.76 * Math.random() + m.pan, 0.15 + 0.7 * Math.random(), 4, Math.random());
              seeds += 1;
              rest = 0;
            } else step.u.uSeed.value.set(0, 0, 0, 0);
            step.u.uNoise.value = Math.random() * 97;
            aux.u.uState.value = a.texture;
            aux.render(x);
            step.u.uState.value = a.texture;
            step.u.uAux.value = x.texture;
            step.render(b);
            var t = a; a = b; b = t;
          }
          // The view turns at the music's pace (slower as it falls quiet), a turn in about 50 s.
          show.u.uSpinV.value = (show.u.uSpinV.value + dt * 0.12 * ctx.pace * s.params.speed * m.motion) % (Math.PI * 2);
          show.u.uState.value = a.texture;
          show.render(null);
        },
        // The grid follows the picture's aspect; a step of the render scale keeps it as it is.
        resize: function () { if (a) make(); },
        // The grid is made on the first frame: a mode left before it drew has none to dispose.
        dispose: function () {
          [a, b, x].forEach(function (t) { if (t) t.dispose(); });
          aux.dispose(); step.dispose(); show.dispose(); carryOver.dispose();
        },
      };
    },
  });

  /** What the marquee set in type last (its two lines) and how many times it drew them. */
  window.SonicVizData = { marquee: function () { return { lines: shown.lines.slice(), made: shown.made }; } };
})();
