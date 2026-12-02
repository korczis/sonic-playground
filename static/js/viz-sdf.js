// The "sdf" family of WebGL modes (data/visualizer.json, "pack": "sdf"): raymarched signed
// distance fields, as 4k intros and today's festival CGI draw them. static/js/visualizer.js loads
// this file after static/js/viz-gl.js, only when one of its modes is shown, and every mode here is
// registered through SonicVizGL.define and built with SonicVizGL.kit (the shared prelude, passes
// and the grammar's uniforms of viz-gl.js updateUniforms()).
//
// Tuned for a club projector (owner, 2026-11-29): every picture is finished by club() (black stays
// exactly black, dithered gradients), fogs to exact black (fogB), draws its lines at least two or
// three output pixels wide (the edge probe's step and the grid's lines follow the pixel's
// footprint, and detail that would fall under a few pixels is left out: the sponge's levels, the
// grid's far lines), and never flashes the whole screen: brightness rides the slow loudness
// (club()'s uExpo, loud()), impulses move, scale and colour, and any light they add is scaled by
// uFlash. Every time constant follows the clock (a.dt: the family's own clocks; uBeats), never
// frames.
//
// The frame budget (60 fps at 1920x1080 on a laptop GPU): every march is bounded (a bounding
// sphere where there is one object, a step cap, an exit past the fog's far end), the edge probe is
// the normal's own four taps, and no mode allocates per frame or reads the GPU back.
//
//   metaballs  (demo)  chrome blobs melting into each other on the kick (the demoscene's metaballs)
//   menger     (demo)  a flight down a Menger sponge's corridors, neon edges, fog to black
//   lattice    (demo)  an endless lattice of glowing struts flown through, its cell per section
//   monolith   (club)  one vast twisted, faceted form turning in a black void, rim-lit
//   gridrun    (club)  a neon grid racing to a banded sun and mountains of the spectrum's history
(function () {
  'use strict';
  var G = window.SonicVizGL;
  var K = G.kit;
  var THREE = window.THREE;

  // ---- The family's GLSL. --------------------------------------------------------------------

  var LIB = [
    // The ray through the centred point p of a camera at ro looking at ta, rolled by roll, with the
    // focal length fl in centred units (the short side spans 1).
    'vec3 look(vec2 p, vec3 ro, vec3 ta, float roll, float fl) {',
    '  vec3 f = normalize(ta - ro);',
    '  vec3 r = normalize(cross(f, vec3(sin(roll), cos(roll), 0.0)));',
    '  return normalize(p.x * r + p.y * cross(r, f) + fl * f);',
    '}',
    // A smooth union (Quilez's polynomial smin): the blend radius k melts two shapes into one.
    'float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }',
    'float box(vec3 p, vec3 b) { vec3 q = abs(p) - b; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0); }',
    'float box2(vec2 p, vec2 b) { vec2 q = abs(p) - b; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0); }',
    // Fog to black: exactly no light past far, so a projector shows the distance as darkness.
    'float fogB(float t, float far, float k) { float f = max(0.0, 1.0 - t / far); return f * f * exp(-t * k); }',
    // A world width that is px output pixels wide at the distance t.
    'float pxAt(float t, float px, float fl) { return t * pxw(px) / fl; }',
    // A neon of the harmony's hue t: the palette's colour pushed half again away from grey (a
    // pale key still paler than a clear one), at the even luminance, for lines on black.
    'vec3 neon(float t) {',
    '  vec3 c = tone(t);',
    '  return even(max(mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.6), 0.0));',
    '}',
    // A sphere's entry and exit along a ray (x > y where it is missed).
    'vec2 ball(vec3 ro, vec3 rd, float r) {',
    '  float b = dot(ro, rd), c = dot(ro, ro) - r * r, h = b * b - c;',
    '  if (h < 0.0) return vec2(1.0, 0.0);',
    '  h = sqrt(h); return vec2(max(0.0, -b - h), -b + h);',
    '}',
  ];

  // The surface's normal and its edges from the same four taps (a tetrahedron h away): the taps'
  // sum less four times the centre is zero on a plane and grows at an edge, convex or concave, so
  // the neon edges cost no extra evaluation and are as wide as h (a few output pixels).
  function probe(de) {
    return [
      'vec4 probe(vec3 p, float h, float d0) {',
      '  vec2 k = vec2(1.0, -1.0);',
      '  float a = ' + de + '(p + k.xyy * h), b = ' + de + '(p + k.yyx * h);',
      '  float c = ' + de + '(p + k.yxy * h), e = ' + de + '(p + k.xxx * h);',
      '  vec3 n = normalize(k.xyy * a + k.yyx * b + k.yxy * c + k.xxx * e + 1e-7);',
      '  return vec4(n, (a + b + c + e - 4.0 * d0) / h);',
      '}',
    ];
  }

  function frag(parts) { return [].concat(LIB, parts).join('\n'); }
  /** One-pole ease towards x over tau seconds (the clock's step, never the frame count). */
  function ease(y, x, dt, tau) {
    return x + (y - x) * Math.exp(-Math.max(0, Math.min(0.3, dt)) / tau);
  }
  /**
   * A section's crossfade (the shape a mode takes in each section of the music, m.variant): from
   * v0 to v1 as mix runs 0 to 1, by `amount` a frame (the caller's clock, never the frame count).
   * A section that arrives while a fade runs waits for it to end, and the next fade starts from
   * what is on screen: restarted from the nearer end (v0 = mix < 0.5 ? v0 : v1), a change
   * mid-fade snapped the picture by up to half the blend (monolith turned up to 1.5 rad in one
   * frame; the metaballs and their camera jumped). A section that returns before its turn is
   * dropped.
   */
  function fader() {
    var v0 = -1, v1 = -1, next = -1, mix = 1;
    return {
      step: function (variant, amount) {
        if (v1 < 0) v0 = v1 = variant;
        next = variant === v1 ? -1 : variant;
        mix = Math.min(1, mix + Math.max(0, amount));
        if (mix >= 1 && next >= 0) { v0 = v1; v1 = next; next = -1; mix = 0; }
        return { v0: v0, v1: v1, mix: mix };
      },
    };
  }
  /** The family's own clock step: the tempo's pace, as fast as the passage is loud and all but
   *  still in a silence (the shared clock keeps 0.3 of its pace there, and the metaballs moved
   *  0.043 a cell in silence against 0.057 with the music), as far as the mode reacts; at react 0
   *  a steady second a second that follows neither the tempo nor the music; slowed under reduced
   *  motion. */
  function tick(ctx, a, s) {
    var m = s.m, rr = Math.min(1, s.params.react);
    var dt = Math.max(0, Math.min(0.3, a.dt));
    var pace = 0.06 + 0.94 * Math.min(1, m.level);
    return dt * (rr * m.rate * pace + (1 - rr)) * (m.reduced ? 0.35 : 1);
  }
  /** How far the camera backs off as the screen narrows (a phone in portrait sees it whole). */
  function fit(ctx) { return 1 / Math.pow(Math.min(1, ctx.w / ctx.h), 0.85); }

  // A flight's own clocks, uZ (the distance flown), uSpin (the camera's drift) and uT (the mode's
  // time, see tick()), for the modes that fly or turn: as fast as the passage is loud against its
  // last seconds and the kick, at the tempo's rate and the speed control, and all but still in a
  // silence. The shared travel keeps a twentieth of its pace there, which a lattice of thin struts
  // flown past at arm's length still shows as motion (lattice moved 0.094 a cell in silence
  // against 0.140 with the music).
  // react 0 flies at a steady resting pace; reduced motion at a twentieth. A new section's shape
  // (fvary(), the flight's own crossfade of the variant) is flown into at the same pace: a
  // silence that starts a section waits, still, and the music's return carries the new cell in
  // (a breather, then the drop snaps to the new configuration). Crossfaded by the shared morph,
  // the lattice's cells slid while the music was silent (0.084 a cell against 0.121 with it).
  // The kick drives the pace through its eased density (push, over 0.5 s), never its envelope:
  // a lurch on every kick moved every line on screen at once, a flash a beat at any frame rate
  // (rule project.viz-flash-safe; menger read 4 concurrent flashes a second at 44 fps).
  var FLIGHT_GLSL = [
    'uniform float uZ, uSpin, uT, uV0, uV1, uVMix;',
    'float fvary(float k) { return mix(h1(uV0 * 91.7 + k), h1(uV1 * 91.7 + k), smoothstep(0.0, 1.0, uVMix)); }',
  ].join('\n');
  function flight(frag, extra) {
    return function (ctx) {
      var own = Object.assign({ uZ: { value: 0 }, uSpin: { value: 0 }, uT: { value: 0 },
        uV0: { value: 0 }, uV1: { value: 0 }, uVMix: { value: 1 } }, extra ? extra.uniforms : {});
      var pass = K.pass(ctx, frag, own);
      var z = 0, spin = 0, t = 0, push = 0, fade = fader();
      var mode = {
        frame: function (a, s) {
          var m = s.m, rr = Math.min(1, s.params.react), dt = Math.max(0, Math.min(0.3, a.dt));
          // At react 0 a resting pace that follows neither the music nor the tempo.
          push = ease(push, Math.min(1, ctx.U.uKick.value), dt, 0.5);
          var drive = 0.004 + 0.75 * Math.min(1.5, m.level) + 0.6 * push;
          var go = rr * drive * m.rate + (1 - rr) * 0.8;
          go *= m.reduced ? 0.05 : 1;
          t += tick(ctx, a, s);
          pass.u.uT.value = t;
          z += dt * (s.params.speed || 1) * go;
          spin += dt * go;
          var f = fade.step(m.variant, dt * go * 0.5);
          pass.u.uV0.value = f.v0;
          pass.u.uV1.value = f.v1;
          pass.u.uVMix.value = f.mix;
          pass.u.uZ.value = z;
          pass.u.uSpin.value = spin;
          if (extra) extra.frame(a, s, pass);
          pass.render(null);
        },
        resize: function () {},
        dispose: function () { if (extra) extra.dispose(); pass.dispose(); },
      };
      return mode;
    };
  }

  // ---- metaballs: liquid chrome. ---------------------------------------------------------------

  // Up to ten blobs (the density control) on this section's orbits, each sized by its own band and
  // swelling on the beat, melted together by a smooth union whose radius grows on the kick while
  // the orbits pull in: the blobs merge on the kick and part after it. The metal reflects a
  // studio of the key (three soft boxes of the harmony, a ring at the horizon, the leading note
  // low behind), turning slowly; the rest of the world is black, so only the metal and a glow at
  // its edge (the glow control) light the screen.
  var MAX_BALLS = 10;
  var METABALLS = frag([
    'uniform vec4 uBall[' + MAX_BALLS + ']; uniform float uCount, uK, uBound, uT; uniform vec3 uEye;',
    'float field(vec3 p) {',
    '  float d = 1e3;',
    '  for (int i = 0; i < ' + MAX_BALLS + '; i++) {',
    '    if (float(i) >= uCount) break;',
    '    d = smin(d, length(p - uBall[i].xyz) - uBall[i].w, uK);',
    '  }',
    '  return d;',
    '}',
  ].concat(probe('field'), [
    'vec3 env(vec3 R) {',
    '  R.xz = rot(R.xz, uT * 0.09);',
    // Chrome's own studio: a sky of the key brightening to a white-hot horizon, the ground below
    // it dark with a glow of the harmony, two tall soft boxes either side with white-hot cores, a
    // light overhead. Lit like this the metal reads bright on black (with dimmer boxes on a black
    // sky it read as dark metal, a mean luminance of 0.08).
    '  float h = R.y, az = atan(R.x, R.z);',
    '  vec3 c = neon(0.0) * (0.25 + 0.75 * exp(-max(h, 0.0) * 3.5)) * step(0.0, h);',
    '  c += vec3(1.0) * 0.9 * exp(-abs(h) * 45.0);',
    '  c += neon(-0.4) * 0.22 * smoothstep(-0.02, -0.6, h);',
    '  vec2 a1 = abs(vec2(az - 1.2, h - 0.15)), a2 = abs(vec2(az + 1.9, h - 0.05));',
    '  float b1 = max(a1.x - 0.22, a1.y - 0.55), b2 = max(a2.x - 0.3, a2.y - 0.4);',
    '  c += mix(neon(-0.9), vec3(1.0), 0.6 * smoothstep(-0.06, -0.14, b1)) * 1.5 * (1.0 - smoothstep(0.0, 0.04, b1));',
    '  c += mix(neon(0.9), vec3(1.0), 0.6 * smoothstep(-0.06, -0.14, b2)) * 1.5 * (1.0 - smoothstep(0.0, 0.04, b2));',
    '  c += mix(neon(0.3), vec3(1.0), 0.5) * 1.2 * smoothstep(0.88, 0.92, h);',
    '  c += accentC() * 0.6 * smoothstep(0.88, 0.91, dot(R, normalize(vec3(0.1, -0.3, -1.0))));',
    '  return c;',
    '}',
    'void main() {',
    '  vec2 p = centred(vUv) - panC() * 0.25;',
    '  vec3 ro = uEye;',
    '  vec3 rd = look(p, ro, vec3(0.0), 0.0, 1.7);',
    '  vec2 tb = ball(ro, rd, uBound);',
    '  vec3 col = vec3(0.0);',
    '  if (tb.x < tb.y) {',
    '    float t = tb.x, dmin = 9.0; bool hit = false;',
    '    for (int i = 0; i < 64; i++) {',
    '      float d = field(ro + rd * t);',
    '      dmin = min(dmin, d);',
    '      if (d < 0.0012 * t) { hit = true; break; }',
    '      t += d;',
    '      if (t > tb.y) break;',
    '    }',
    '    if (hit) {',
    '      vec3 pos = ro + rd * t;',
    '      vec3 n = probe(pos, 0.003, 0.0).xyz;',
    '      vec3 R = reflect(rd, n);',
    '      float fres = pow(1.0 - clamp(dot(n, -rd), 0.0, 1.0), 4.0);',
    // A thin film over the metal, shifting round the key's hue with the surface.
    '      vec3 film = mix(vec3(1.0), neon(sin(dot(n, vec3(2.1, 1.3, 0.7)) * 2.0 + uT * 0.3)), 0.35);',
    '      col = env(R) * film * (0.6 + 0.6 * fres);',
    // The hats glint along the highlight, a big event lights it: both light, scaled by the flash.
    '      float sp = pow(max(dot(R, normalize(vec3(-0.4, 0.8, 0.5))), 0.0), 60.0);',
    '      col += mix(vec3(1.0), accentC(), 0.4) * sp * (0.45 + (0.25 * uPunch + 0.3 * uShimmer) * uFlash);',
    // The highlight's white-hot core.
    '      col += vec3(1.6) * pow(max(dot(R, normalize(vec3(-0.4, 0.8, 0.5))), 0.0), 500.0);',
    '    } else {',
    '      float halo = smoothstep(0.07, 0.0, dmin);',
    '      col = neon(0.0) * halo * halo * halo * 0.25 * uGlow;',
    '    }',
    '  }',
    '  gl_FragColor = vec4(club(col, vUv), 1.0);',
    '}',
  ]));

  G.define('metaballs', {
    palette: [0.08, K.TRIAD],
    build: function (ctx) {
      var balls = [];
      for (var i = 0; i < MAX_BALLS; i++) balls.push(new THREE.Vector4(0, 0, 0, 0));
      var pass = K.pass(ctx, METABALLS, {
        uBall: { value: balls }, uCount: { value: 0 }, uK: { value: 0.3 }, uBound: { value: 1 },
        uEye: { value: new THREE.Vector3(0, 0, 3) }, uT: { value: 0 },
      });
      var merge = 0, clock = 0, fade = fader();
      return {
        frame: function (a, s) {
          var U = ctx.U, m = s.m, mo = m.motion;
          var step = tick(ctx, a, s);
          clock += step;
          // A new section's orbits are flown into at the clock's pace: a silence that starts one
          // holds still (crossfaded by the shared morph, the blobs swung round in the silence).
          var f = fade.step(m.variant, step * 0.5);
          var t = clock, v = f.v0 + (f.v1 - f.v0) * f.mix * f.mix * (3 - 2 * f.mix);
          pass.u.uT.value = t;
          // The bar's and the kick's growth of the blobs is impulse light: scaled by the flash
          // gain. Photosensitivity (rule project.viz-flash-safe): grown on every beat, melted in
          // 0.03 s and pulled in by 0.42, with the glints at 0.5 punch and 0.7 shimmer, the
          // blobs read 3/1.5 concurrent/field flashes a second at 124 bpm, react 1, density 1
          // (2.5/1 at 175 bpm, density 2): no margin. They now grow on the bar (uBarPulse),
          // melt over 0.12 s, pull in by 0.25 and glint at 0.25 and 0.3.
          var fl = 0.4 + 0.6 * m.flashGain;
          var n = Math.max(4, Math.min(MAX_BALLS, Math.round(3 + 3.5 * s.params.density)));
          // The kick melts them together: the union's radius grows and the orbits pull in, eased
          // over the clock (a swell in, slower out). Beat-locked movement of bright metal is a
          // swing of light, so it rides the flash governor's share (m.flashGain): where the meter
          // reads the picture flashing, the blobs stop melting on the beat (an independent
          // review, 2026-12-02; none under reduced motion, where the share is 0).
          var hit = Math.max(U.uPunch.value, 0.6 * Math.min(1, U.uKick.value)) * m.flashGain;
          merge = hit > merge ? ease(merge, hit, a.dt, 0.12) : ease(merge, hit, a.dt, 0.45);
          var lv = Math.min(1.5, m.level) * Math.min(1, s.params.react);
          var orbit = (0.8 + 0.2 * m.spread + 0.12 * lv)
            * (1 - 0.25 * merge * mo);
          var size = 0.36 - 0.016 * n, bound = 0;
          for (var i = 0; i < n; i++) {
            var ph = i * 2.399 + v * 6.283;
            var band = (a.bands[Math.floor(i * 47 / n)] || 0) * Math.min(2, s.params.react);
            var b = balls[i];
            b.set(Math.sin(t * (0.31 + 0.07 * i) + ph * 1.7) * orbit,
              Math.cos(t * (0.27 + 0.05 * i) + ph * 2.3) * orbit * 0.75,
              Math.sin(t * (0.23 + 0.04 * i) + ph) * orbit * 0.7,
              size * (0.8 + 0.45 * band) + (0.05 * U.uBarPulse.value + 0.04 * merge) * mo * fl);
            bound = Math.max(bound, Math.sqrt(b.x * b.x + b.y * b.y + b.z * b.z) + b.w);
          }
          var k = 0.18 + 0.5 * merge * Math.max(0.35, mo);
          pass.u.uCount.value = n;
          pass.u.uK.value = k;
          pass.u.uBound.value = bound + k * 0.25 + 0.12;
          // The camera circles this section's way round them, as far as fits the screen.
          var ang = t * 0.12 + v * 2.5, D = 3.4 * fit(ctx);
          pass.u.uEye.value.set(Math.sin(ang) * D, 0.45 * Math.sin(t * 0.09 + v),
            Math.cos(ang) * D);
          pass.render(null);
        },
        resize: function () {},
        dispose: function () { pass.dispose(); },
      };
    },
  });

  // ---- menger: the sponge's corridors. ----------------------------------------------------------

  // An infinite Menger sponge (Quilez's construction: at each level a cross of square bars carved
  // out of every cell, three times finer) whose level-one bars are corridors along every axis. The
  // camera flies down one at the travel's pace on this section's path (a weave and a corkscrew
  // round the axis, a gaze into the crossing corridors, a roll), takes a quarter roll on a big
  // event, and every edge of the sponge glows: lines of the harmony by the face they bound, the
  // faces themselves near black, fog to black. The sponge is band-limited twice. In space: a
  // level's holes fade in from under three pixels to eight at that distance (no shimmer far down
  // the corridor). In time: a level shows only while its holes are wider than the flight covers
  // in a tenth of a second (uFly, the eased speed), so no line passes more than its own spacing
  // in a frame at any frame rate down to 10 fps. Flown at full pace through all five
  // levels, the finest lines swept several of their spacings a frame and a third of the field
  // changed in every frame (up to 46%, a hidden cut the luminance never showed: swing 0.05). The
  // detail control (eased, uDet) sets how many levels there may be and how many steps the march
  // takes. Photosensitivity (rule project.viz-flash-safe): flown at 0.8 with the levels limited
  // by a twentieth of a second, each passing line a swing of its cells, the sponge read 2.5/0
  // concurrent/field flashes a second at 175 bpm, react 1, density 2 uncapped and 4/0.5 at 44
  // fps (4/0 at 124 bpm): it now flies at 0.55, keeps only the levels a tenth of a second wide,
  // and the kick no longer lurches the flight.
  var MENGER = frag([
    FLIGHT_GLSL,
    'uniform float uFly, uDet;',
    'float gLv, gMv;',
    'float de(vec3 p) {',
    '  float s = 1.0, d = -1e3;',
    '  for (int i = 0; i < 5; i++) {',
    // The last level's holes open as it comes into view (w 0..1): popped in whole, they changed
    // half the field in one frame of the flight.
    '    float w = clamp(gLv - float(i), 0.0, 1.0);',
    '    if (w <= 0.0) break;',
    '    vec3 q = abs(mod(p * s + 1.0, 2.0) - 1.0);',
    '    float c = min(max(q.x, q.y), min(max(q.y, q.z), max(q.z, q.x)));',
    '    d = max(d, (w / 3.0 - c) / s);',
    '    s *= 3.0;',
    '  }',
    '  return d;',
    '}',
  ].concat(probe('de'), [
    // How many levels show at the distance t, continuously (level i, holes 2/3 / 3^i wide, shows
    // in full from i + 1): at most the detail's and the flight's (gMv) count, and a level's holes
    // open as they grow from a third of eight pixels to eight.
    'float levels(float t, float fl) {',
    '  float f = max(pxAt(t, 8.0, fl), 1e-6);',
    '  return clamp(min(min(2.0 + 1.5 * uDet, gMv), 1.0 + log(0.6667 / f) / log(3.0)), 1.0, 5.0);',
    '}',
    'vec3 path(float z) {',
    '  float r = 0.13 * fvary(4.0), w = 0.7 + 1.2 * fvary(5.0);',
    '  return vec3(r * cos(z * w) + 0.1 * (fvary(1.0) - 0.5), r * sin(z * w) + 0.08 * (fvary(6.0) - 0.5), z);',
    '}',
    'void main() {',
    // The finest level whose holes are wider than the flight's tenth of a second.
    '  gMv = 1.0 + log(0.6667 / max(uFly * 0.55 * 0.1, 1e-4)) / log(3.0);',
    '  float fl = 1.0 + 0.06 * uPunch * uMotion;',
    '  vec2 p = centred(vUv);',
    '  float z = uZ * 0.55;',
    '  vec3 ro = path(z);',
    '  vec3 ta = path(z + 1.0) + vec3(0.35 * (fvary(3.0) - 0.5) * sin(uSpin * 0.2), 0.0, 0.0);',
    '  float roll = uSpin * 0.3 * (fvary(2.0) - 0.5) + 0.15 * sin(uBar * TAU) * uPace * uMotion * loud() * min(uReact, 1.0)',
    // No snap roll on a big event: turning a field of thin lines even an eighth of a turn in the
    // engine's 0.12 s ease changed half the field in one frame (a hidden cut); the punch widens
    // the view instead.
    '    + uPan * 0.4;',
    '  vec3 rd = look(p, ro, ta, roll, fl);',
    '  float far = 7.5, t = 0.01; bool hit = false;',
    '  int maxSteps = int(min(96.0, 36.0 + 24.0 * uDet));',
    '  for (int i = 0; i < 96; i++) {',
    '    if (i >= maxSteps) break;',
    '    gLv = levels(t, fl);',
    '    float d = de(ro + rd * t);',
    '    if (d < pxAt(t, 0.8, fl)) { hit = true; break; }',
    '    t += d;',
    '    if (t > far) break;',
    '  }',
    '  vec3 col = vec3(0.0);',
    '  if (hit) {',
    '    vec3 pos = ro + rd * t;',
    '    vec4 pr = probe(pos, max(pxAt(t, 1.6, fl), 6e-4), de(pos));',
    '    vec3 n = pr.xyz, an = abs(n);',
    '    float edge = smoothstep(0.08, 0.5, abs(pr.w));',
    // Each face's lines in its own hue of the (analogous) harmony, by the axis it faces: a wider
    // harmony spread the three axes round the wheel, and the picture's colour no longer read as
    // the key (its mean hue moved 0.08 for C to F#).
    '    float axis = an.x > an.y && an.x > an.z ? -0.9 : (an.y > an.z ? 0.0 : 0.9);',
    '    vec3 ink = neon(axis);',
    // The faces stay black: the sponge is drawn by its edges alone, sparse light on true black.
    // The edges glow as far as the passage is loud; the treble and the beat light them (light,
    // scaled by the flash); a big event sends a wall of light down the corridor.
    '    float lit = (0.7 + 0.5 * loud()) * (1.0 - 0.2 * uPre) + (0.35 * uPulse + 0.3 * uSnap + 0.25 * max(uHigh, 0.0)) * uFlash;',
    // A white-hot core in a coloured line: a projector shows saturated colour dimmer.
    // More levels draw more lines: each a little dimmer, so the field's light stays the same.
    '    lit /= 0.4 + 0.6 * uDet;',
    // Drawn below 1080p (a slow GPU's lower scale) every line keeps its pixels and covers more of
    // the screen: dimmer by as much, or the field washed out (a mean luminance of 0.43 at 15 fps).
    '    lit *= sqrt(clamp(min(uRes.x, uRes.y) / 1080.0, 0.25, 1.0));',
    '    col += mix(ink, vec3(1.0), 0.3 * smoothstep(0.9, 1.0, edge)) * edge * lit;',
    '    float wall = exp(-abs(pos.z - ro.z - uShock * 5.0) * 2.5) * exp(-uShock * 1.2);',
    '    col += accentC() * edge * wall * 0.9 * uFlash;',
    '    col *= fogB(t, far, 0.16);',
    '  }',
    '  gl_FragColor = vec4(club(col, vUv), 1.0);',
    '}',
  ]));

  G.define('menger', {
    palette: [0.62, K.ANALOG],
    heavy: true,
    build: function (ctx) {
      // The flight's speed (its distance a second) and the detail control, eased over the clock:
      // a turned control fades a level in or out, never pops it. The speed is followed fast up
      // (a spurt thins the finest lines before they sweep) and slowly down (the kicks' spurts
      // hold it near their peak, the lines do not pump with the beat).
      var last = -1, fly = 0, det = -1;
      return flight(MENGER, {
        uniforms: { uFly: { value: 0 }, uDet: { value: 1 } },
        frame: function (a, s, pass) {
          var dt = Math.max(0, Math.min(0.3, a.dt)), z = pass.u.uZ.value;
          var v = last >= 0 && dt > 0 ? (z - last) / dt : fly;
          fly = ease(fly, v, dt, v > fly ? 0.08 : 0.8);
          last = z;
          det = det < 0 ? s.params.detail : ease(det, s.params.detail, dt, 0.5);
          pass.u.uFly.value = fly;
          pass.u.uDet.value = det;
        },
        dispose: function () {},
      })(ctx);
    },
  });

  // ---- lattice: neon struts. ------------------------------------------------------------------

  // An endless lattice of glowing struts (Quilez's domain repetition): struts along the three axes
  // through every cell's centre, this section's own extras (the face diagonals of two of the
  // cell's planes, nodes where the struts meet) and its cell stretched along the flight, crossfaded
  // into the next section's cell. The camera flies down a channel between the struts at the
  // travel's pace, weaving, rolling, and taking a quarter roll on a big event. The struts swell on
  // the bar and with the bass, light runs along them once every two beats as far as the passage
  // is loud, and a halo gathers round them along each ray (the glow control); fog to black.
  // Photosensitivity (rule project.viz-flash-safe): light locked to every beat is a flash a beat,
  // 2.9 a second at 175 bpm. With the swell on every beat, a run every beat and the snare at 0.4
  // the lattice read 3/0 concurrent/field flashes a second at 175 bpm, react 1, density 2 and 2/0
  // at 124 bpm (main's smoke reader, 2026-12-01): no margin. The swell now rides the bar
  // (uBarPulse), the run passes a point once in two beats and the snare lights a little; at 44
  // fps it still read 4/0 (3/0 at 124 bpm), the struts sweeping their cells as it flew at 1.1:
  // it flies at 0.75.
  var LATTICE = frag([
    FLIGHT_GLSL,
    'float gC, gCz, gR, gB, gN;',
    // The three families' distances: the axes, the diagonals, the nodes.
    'vec3 parts(vec3 p) {',
    '  vec3 c = vec3(gC, gC, gCz);',
    '  vec3 q = mod(p + 0.5 * c, c) - 0.5 * c;',
    '  float ax = min(length(q.xy), min(length(q.yz), length(q.xz))) - gR;',
    '  vec3 aq = abs(q);',
    '  float dg = length(vec2(aq.x, (aq.y - aq.z) * 0.7071));',
    '  dg -= gR * 0.8 * gB - 0.06 * (1.0 - gB);',
    '  float nd = length(q) - gR * 2.4 * gN + 0.06 * (1.0 - gN);',
    '  return vec3(ax, dg, nd);',
    '}',
    'float de(vec3 p) { vec3 d = parts(p); return min(d.x, min(d.y, d.z)); }',
  ].concat(probe('de'), [
    'void main() {',
    '  gC = 1.4 / (0.55 + 0.45 * uDensity);',
    '  gCz = gC * (1.0 + 0.9 * fvary(3.0));',
    '  gB = smoothstep(0.4, 0.6, fvary(1.0));',
    '  gN = smoothstep(0.35, 0.65, fvary(2.0));',
    '  gR = gC * (0.014 + (0.008 * uBarPulse + 0.005 * max(uBass, 0.0)) * uMotion * mix(0.4, 1.0, uFlash));',
    '  float fl = 1.1;',
    '  vec2 p = centred(vUv);',
    '  float z = uZ * 0.75;',
    '  vec3 w = vec3(0.16 * sin(z * 0.6), 0.16 * cos(z * 0.47), 0.0) * gC;',
    '  vec3 ro = vec3(0.5 * gC, 0.5 * gC, z) + w;',
    '  vec3 ta = vec3(0.5 * gC + 0.16 * gC * sin((z + 1.0) * 0.6), 0.5 * gC + 0.16 * gC * cos((z + 1.0) * 0.47), z + 1.0);',
    '  float roll = uSpin * 0.08 + uTurn * PI * 0.5 * step(0.5, uMotion) + uPan * 0.4;',
    '  vec3 rd = look(p, ro, ta, roll, fl);',
    '  float far = 6.0 * gC, t = 0.02, g = 0.0, gw = gC * 0.02 * (0.4 + 0.6 * uGlow); bool hit = false;',
    '  for (int i = 0; i < 80; i++) {',
    '    float d = de(ro + rd * t);',
    '    g += exp(-max(d, 0.0) / gw) * fogB(t, far, 0.1 / gC);',
    '    if (d < pxAt(t, 0.4, fl)) { hit = true; break; }',
    '    t += d * 0.9;',
    '    if (t > far) break;',
    '  }',
    // The halo only where a ray passed close by a strut: black between them stays black.
    '  vec3 col = neon(-0.3) * max(min(g, 6.0) - 0.6, 0.0) * 0.022 * uGlow * (0.6 + 0.4 * loud());',
    '  if (hit) {',
    '    vec3 pos = ro + rd * t;',
    '    vec3 d = parts(pos);',
    '    vec3 n = probe(pos, max(pxAt(t, 1.0, fl), 5e-4), min(d.x, min(d.y, d.z))).xyz;',
    // Each family in its hue: the axes run through the harmony by direction, the diagonals the
    // accent's side, the nodes the accent.
    '    vec3 q = abs(fract(pos / vec3(gC, gC, gCz) + 0.5) - 0.5);',
    '    float along = q.x > q.y ? (q.x > q.z ? 0.0 : 2.0) : (q.y > q.z ? 1.0 : 2.0);',
    '    vec3 ink = d.x <= min(d.y, d.z) ? neon(along - 1.0) : (d.y <= d.z ? neon(0.6) : accentC() * 0.8);',
    // Light runs along the struts, past any one point once in two beats, as far as the passage
    // is loud.
    '    float s = along < 0.5 ? pos.x / gC : (along < 1.5 ? pos.y / gC : pos.z / gCz);',
    '    float run = pow(0.5 + 0.5 * sin((s * 0.5 - uBeats * 0.5) * TAU), 8.0) * loud() * min(uReact, 1.0);',
    '    float face = pow(clamp(dot(n, -rd), 0.0, 1.0), 2.0);',
    // A neon tube: a hot core where it faces the eye, its sides falling to dark.
    '    col = mix(ink, vec3(1.0), 0.35 * pow(face, 6.0)) * (0.15 + 1.1 * pow(face, 3.0))',
    '      * ((0.75 + 0.35 * loud()) * (1.0 - 0.2 * uPre) + (0.6 * run + 0.15 * uSnap) * (0.4 + 0.6 * uFlash));',
    '    col *= fogB(t, far, 0.1 / gC);',
    '  }',
    '  gl_FragColor = vec4(club(col, vUv), 1.0);',
    '}',
  ]));

  G.define('lattice', { palette: [0.37, K.COMPL], build: flight(LATTICE) });

  // ---- monolith: one vast form. -----------------------------------------------------------------

  // One solid sculptural form per section (a twisted square column, a folded crystal of facets, a
  // ring of a twisted band), crossfaded into the next, turning slowly in a black void (no grid, no
  // floor). Lit like a product shot: two rim lights in the harmony's two outer hues orbiting
  // behind it, a soft key from above with its broad highlight, the faces otherwise dark, every
  // facet's edge a line of the key's colour. The surface ripples with the bass
  // (waves running up the twist), the form breathes on the beat and turns a little on a big
  // event; the glow control sets an aura at its silhouette. The zoom control brings it closer.
  var MONOLITH = frag([
    FLIGHT_GLSL,
    'float gF0, gF1, gMo, gRip;',
    'float form(vec3 p, float f) {',
    '  if (f < 0.5) {',
    '    p.xz = rot(p.xz, p.y * 1.25);',
    '    return (box(p, vec3(0.42, 1.25, 0.42)) - 0.015) * 0.8;',
    '  } else if (f < 1.5) {',
    '    for (int i = 0; i < 3; i++) {',
    '      p = abs(p);',
    '      p.xy = rot(p.xy, 0.45);',
    '      p.yz = rot(p.yz, 0.32);',
    '      p -= vec3(0.12, 0.2, 0.06);',
    '    }',
    '    return max((p.x + p.y + p.z - 0.62) * 0.57735, box(p, vec3(0.75)));',
    '  }',
    '  vec2 q = vec2(length(p.xz) - 0.9, p.y);',
    '  q = rot(q, atan(p.z, p.x) * 1.5);',
    '  return box2(q, vec2(0.38, 0.07)) * 0.7;',
    '}',
    'float de(vec3 p) {',
    '  float d = form(p, gF1);',
    '  if (gMo < 0.999) d = mix(form(p, gF0), d, gMo);',
    '  return d + gRip * sin(p.y * 9.0 - uT * 5.0 + 3.0 * atan(p.z, p.x)) * 0.7;',
    '}',
  ].concat(probe('de'), [
    'void main() {',
    '  gF0 = floor(h1(uV0 * 91.7 + 1.0) * 2.999);',
    '  gF1 = floor(h1(uV1 * 91.7 + 1.0) * 2.999);',
    '  gMo = gF0 == gF1 ? 1.0 : smoothstep(0.0, 1.0, uVMix);',
    '  gRip = (0.004 + 0.022 * max(uBass, 0.0) + 0.012 * uPulse) * uMotion;',
    '  float fl = 1.6;',
    '  vec2 p = centred(vUv) - panC() * 0.2;',
    // The zoom brings it closer, never so close that it fills the frame (black stays around it).
    '  float D = 4.3 / (0.55 + 0.45 * uZoom) * max(1.0, pow(uRes.y / uRes.x, 0.85));',
    // The turn of the form: slow, a nudge on a big event; the camera looks at it level.
    '  float yaw = uT * 0.11 + fvary(2.0) * 3.0 + uTurn * 0.2 * uMotion;',
    '  float tilt = 0.22 * sin(uT * 0.05) + 0.25 * (fvary(3.0) - 0.5);',
    // The beat's breath grows the lit area: impulse light, scaled by the flash gain.
    '  float sc = 1.0 + 0.035 * uPulse * uMotion * mix(0.4, 1.0, uFlash);',
    // A low camera looking up at it sells its scale.
    '  vec3 ro = vec3(0.0, -0.45, D), rd = look(p, ro, vec3(0.0, 0.1, 0.0), 0.0, fl);',
    '  mat3 Ry = mat3(cos(yaw), 0.0, -sin(yaw), 0.0, 1.0, 0.0, sin(yaw), 0.0, cos(yaw));',
    '  mat3 Rx = mat3(1.0, 0.0, 0.0, 0.0, cos(tilt), sin(tilt), 0.0, -sin(tilt), cos(tilt));',
    '  mat3 M = Rx * Ry;',
    '  vec3 o = M * ro / sc, r = M * rd;',
    '  vec2 tb = ball(o, r, 1.75);',
    '  vec3 col = vec3(0.0);',
    '  if (tb.x < tb.y) {',
    '    float t = tb.x, dmin = 9.0; bool hit = false;',
    '    for (int i = 0; i < 80; i++) {',
    '      float d = de(o + r * t);',
    '      dmin = min(dmin, d);',
    '      if (d < pxAt(t, 0.4, fl)) { hit = true; break; }',
    '      t += d;',
    '      if (t > tb.y) break;',
    '    }',
    '    if (hit) {',
    '      vec3 pos = o + r * t;',
    '      vec4 pr = probe(pos, max(pxAt(t, 1.6, fl), 6e-4), de(pos));',
    '      vec3 n = pr.xyz * M;',
    '      float edge = smoothstep(0.1, 0.6, abs(pr.w));',
    '      float ndv = clamp(dot(n, -rd), 0.0, 1.0);',
    '      float rim = pow(1.0 - ndv, 2.5);',
    // Two rim lights behind the form, orbiting it; brighter as the passage is loud and, by the
    // flash's share, on the beat.
    '      float la = uT * 0.23;',
    '      vec3 L1 = normalize(vec3(-cos(la), 0.35 + 0.3 * sin(la * 0.7), -0.6));',
    '      vec3 L2 = normalize(vec3(cos(la), -0.2 + 0.3 * cos(la * 0.6), -0.55));',
    '      float lit = 0.75 + 0.45 * loud() + 0.35 * uPulse * uFlash;',
    '      col = neon(-0.9) * rim * (0.1 + 2.2 * max(dot(n, L1), 0.0)) * lit;',
    '      col += neon(0.9) * rim * (0.1 + 2.2 * max(dot(n, L2), 0.0)) * lit;',
    // A product shot's soft key from above and in front: the solid reads as a mass, its broad
    // highlight sliding over the folds as it turns.
    '      vec3 K0 = normalize(vec3(0.25, 0.9, 0.55));',
    '      float key = max(dot(n, K0), 0.0);',
    '      col += deep(0.08) * key * key;',
    '      col += neon(0.3) * 0.45 * pow(max(dot(n, normalize(K0 - rd)), 0.0), 36.0) * (0.6 + 0.4 * loud());',
    '      col += mix(neon(0.0), accentC(), 0.35 * uPunch) * edge * (0.35 + 0.25 * loud() + 0.3 * uSnap * uFlash);',
    '    } else {',
    '      float halo = smoothstep(0.14, 0.0, dmin);',
    '      col = mix(neon(-0.9), neon(0.9), 0.5 + 0.5 * p.x) * halo * halo * halo * 0.22 * uGlow;',
    '    }',
    '  }',
    '  gl_FragColor = vec4(club(col, vUv), 1.0);',
    '}',
  ]));

  // An analogous harmony: the rim lights of a split one sat on opposite sides of the wheel, and
  // the form's colour no longer read as the key (0.01 round the wheel for F# to C at 44 fps).
  G.define('monolith', { palette: [0.87, K.ANALOG], build: flight(MONOLITH) });

  // ---- gridrun: the neon grid to the horizon. ------------------------------------------------

  // An infinite floor grid racing to the horizon at the travel's pace (bending left or right per
  // section), its lines three pixels wide at every distance and dissolved where they would crowd
  // under a few pixels; a sun of the harmony set on the horizon, cut into bands that widen
  // downwards and slide down; five ridges of mountains between, each the spectrum of a moment ago
  // (the nearest now, the farthest 2.5 s back; bass at the edges, a valley for the sun), drawn as
  // neon outlines with their facets over black. The horizon dips on the beat, a big event sends a
  // band of light down the grid towards the viewer.
  var ROWS = 64, BANDS = 48, PER_ROW = 1 / 24;
  var GRIDRUN = frag([
    FLIGHT_GLSL,
    'uniform sampler2D uHist; uniform float uHead;',
    // The ridge of the mountains layer i at x: a broken line between knots of the spectrum of
    // `back` (0..1 of the history) ago.
    'float hist(float band, float back) {',
    '  return texture2D(uHist, vec2(band * ' + ((BANDS - 1) / BANDS).toFixed(6) + ' + ' + (0.5 / BANDS).toFixed(6) + ', fract(uHead - back))).r;',
    '}',
    'float ridge(float x, float back, float hw) {',
    '  float u = abs(mod(abs(x) / hw + 1.0, 2.0) - 1.0);',
    '  float k = (1.0 - u) * 11.0;',
    '  float h = mix(hist(floor(k) / 12.0, back), hist(floor(k + 1.0) / 12.0, back), fract(k));',
    '  return (0.012 + 0.2 * h) * smoothstep(0.06, 0.42, u);',
    '}',
    'void main() {',
    '  vec2 p = centred(vUv);',
    '  float hw = 0.5 * uRes.x / min(uRes.x, uRes.y);',
    '  float yh = -0.04 + 0.05 * (fvary(4.0) - 0.5) - 0.018 * uPulse * uMotion;',
    '  vec3 col = vec3(0.0);',
    '  if (p.y >= yh) {',
    // The sun: a disc of the harmony, from its warm side at the top to its cool side at the
    // horizon, cut by bands that widen downwards.
    '    vec2 sc = vec2(panC().x * 0.3, yh + 0.17);',
    '    float sr = 0.2, sd = length(p - sc) - sr;',
    '    float g = clamp((p.y - sc.y + sr) / (2.0 * sr), 0.0, 1.0);',
    '    float cutAt = clamp((sc.y + 0.08 - p.y) / (sr + 0.08), 0.0, 1.0);',
    '    float band = fract((p.y - uSpin * 0.035) * 22.0);',
    '    float bw = pxw(1.5) * 22.0;',
    // The dark slit centred in its period (a duty touching fract's wrap had one hard edge).
    '    float cut = smoothstep(cutAt * 0.3, cutAt * 0.3 + bw, abs(band - 0.5));',
    '    float disc = 1.0 - smoothstep(-pxw(1.5), 0.0, sd);',
    '    vec3 sun = mix(neon(-0.8), neon(0.6), smoothstep(0.1, 0.9, g));',
    '    col = sun * disc * cut * (0.4 + 0.25 * loud());',
    '    col += sun * pow(smoothstep(0.14, 0.0, sd), 2.0) * step(0.0, sd) * 0.15 * uGlow * (0.5 + 0.5 * loud());',
    // The mountains, far to near: black inside, a neon ridge and the facets' lines.
    '    float y = p.y - yh;',
    '    for (int i = 0; i < 5; i++) {',
    '      float fi = float(i);',
    '      float back = (4.0 - fi) * 0.16;',
    '      float x = p.x + (fi - 2.0) * 0.21;',
    '      float h = ridge(x, back, hw) * (0.55 + 0.14 * fi);',
    '      float sl = dFdx(h) / max(dFdx(p.x), 1e-5);',
    '      float w = pxw(2.5) * sqrt(1.0 + sl * sl);',
    '      float inside = 1.0 - smoothstep(h - pxw(1.0), h, y);',
    '      col *= 1.0 - inside;',
    '      float rl = 1.0 - smoothstep(w * 0.5, w * 0.5 + pxw(1.5), abs(y - h));',
    '      float kx = (1.0 - abs(mod(abs(x) / hw + 1.0, 2.0) - 1.0)) * 11.0;',
    '      float facet = (1.0 - smoothstep(0.5, 1.5, abs(fract(kx + 0.5) - 0.5) / max(fwidth(kx), 1e-3))) * inside;',
    '      vec3 ink = neon(fi / 2.0 - 1.0) * (0.3 + 0.17 * fi);',
    '      col += ink * (rl + 0.3 * facet * smoothstep(0.0, h, y));',
    '    }',
    '    col += accentC() * stroke(p.y - yh, 3.0) * (0.5 + 0.3 * loud());',
    '  } else {',
    // The floor: a camera 0.3 above it, the grid's lines from their own derivatives, bending with
    // this section's curve.
    '    float dy = yh - p.y, fl = 1.0;',
    '    float zz = 0.3 * fl / dy;',
    '    float curve = (fvary(1.0) - 0.5) * 0.02 + 0.006 * sin(uSpin * 0.15);',
    '    float x = p.x * zz / fl + curve * zz * zz;',
    // Under a cell a beat: a line passes a pixel at most about 2.5 times a second at 175 bpm (high
    // contrast stripes at 3 Hz flicker).
    '    vec2 gg = vec2(x / 0.5, (zz + uZ * 0.6) / 0.5);',
    '    vec2 fw = max(fwidth(gg), vec2(1e-4));',
    '    vec2 a = abs(fract(gg + 0.5) - 0.5) / fw;',
    '    float lx = (1.0 - smoothstep(1.0, 2.0, a.x)) * (1.0 - smoothstep(0.15, 0.4, fw.x));',
    '    float lz = (1.0 - smoothstep(1.0, 2.0, a.y)) * (1.0 - smoothstep(0.15, 0.4, fw.y));',
    '    float fog = fogB(zz, 30.0, 0.03);',
    '    vec3 ink = mix(neon(-0.6), neon(0.3), smoothstep(4.0, 20.0, zz));',
    '    float lit = (0.55 + 0.4 * loud()) * (1.0 - 0.2 * uPre) + 0.3 * uPulse * uFlash;',
    '    float core = max(1.0 - smoothstep(0.2, 0.7, a.x), 1.0 - smoothstep(0.2, 0.7, a.y));',
    '    col = mix(ink, vec3(1.0), 0.35 * core * fog) * max(lx, lz) * fog * lit;',
    // A big event: a band of light running down the grid towards the viewer.
    '    float zb = 22.0 * exp(-uShock * 1.6);',
    '    col += accentC() * lz * exp(-abs(zz - zb) * 1.2) * exp(-uShock * 0.8) * 0.8 * uFlash * fog;',
    '    col += accentC() * stroke(p.y - yh, 3.0) * (0.5 + 0.3 * loud());',
    '  }',
    '  gl_FragColor = vec4(club(col, vUv), 1.0);',
    '}',
  ]);

  G.define('gridrun', {
    palette: [0.79, K.TRIAD],
    build: function (ctx) {
      var hist = new Uint8Array(BANDS * ROWS * 4);
      var tex = new THREE.DataTexture(hist, BANDS, ROWS, THREE.RGBAFormat, THREE.UnsignedByteType);
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.needsUpdate = true;
      var head = 0, due = 0;
      return flight(GRIDRUN, {
        uniforms: { uHist: { value: tex }, uHead: { value: 0 } },
        frame: function (a, s, pass) {
          // A row of the spectrum's history every 24th of a second of the clock (never per frame:
          // the mountains' age is the same at 4 fps as at 60), scaled by react.
          due += Math.max(0, Math.min(0.3, a.dt));
          var react = Math.min(2, s.params.react);
          var pushed = false;
          while (due >= PER_ROW) {
            due -= PER_ROW;
            head = (head + 1) % ROWS;
            for (var k = 0; k < BANDS; k++) {
              var o = (head * BANDS + k) * 4;
              hist[o] = hist[o + 1] = hist[o + 2] = Math.min(255, (a.bands[k] || 0) * react * 255);
              hist[o + 3] = 255;
            }
            pushed = true;
          }
          if (pushed) tex.needsUpdate = true;
          pass.u.uHead.value = (head + 0.5) / ROWS;
        },
        dispose: function () { tex.dispose(); },
      })(ctx);
    },
  });
  // The crossfade, for the smoke test's check that a section changed mid-fade never snaps.
  /** @type {any} */ (window).SonicVizSdf = { fader: fader };
})();
