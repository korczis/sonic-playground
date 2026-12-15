// The "sim" family of the visualiser's WebGL modes (data/visualizer.json, "pack": "sim"):
// simulations and geometry on the GPU, as VJs build them in node-based real-time tools, tuned for
// a club's projector (the owner, 2026-11-29: .ai/repo/knowledge/curated/owner-answers-2026-11-29.md).
// static/js/visualizer.js loads this file after viz-gl.js, only when one of its modes is shown;
// each mode is registered with SonicVizGL.define and built with SonicVizGL.kit.
//
//   fluid        stable fluids: a Navier-Stokes solver on the GPU (advection, divergence, pressure,
//                vorticity confinement); the kicks inject dye where the sound stands, the snares
//                swirl it, the dye's colours are the key's.
//   particles    a particle sculpture of 262 144 points simulated in float textures: a curl flow
//                around a shape of this section, exploding on a punch and springing back.
//   inferno      the demoscene's fire: a cellular fire rising from a hot line and cooling as it
//                rises, its tips leaning over on every kick and swelling with a run of them, in
//                the key's palette with a white-hot core.
//   vectorballs  the Amiga's vector balls: shaded spheres in 3D formations (cube, sphere, torus,
//                wave) over a mirror floor, morphing on sections, turning slowly, bouncing
//                on the bar's first kick.
//   mapping      projection-mapped cubes: a stack of cubes in a dark void, their faces carrying
//                lines, grids, scans and fills lit by the beat and the bar, rearranged per section.
//
// The projector's rules bind every one: club() finishes the picture (black stays exactly black,
// gradients dithered); lines and points at least 2-3 output pixels; brightness from the slow
// loudness only (uExpo, loud()), impulses move, scale and colour, and any light they add is scaled
// by uFlash (the flash governor of viz-map.js, WCAG 2.3.1); a new section draws a new variant;
// reduced motion through uMotion; react 0 a resting picture. Every time constant follows the
// elapsed time, never the frame count, and every allocation is disposed in dispose().
(function () {
  'use strict';
  var G = window.SonicVizGL;
  var K = window.SonicVizGL.kit;
  var THREE = window.THREE;

  // ---- Shared JavaScript. ----------------------------------------------------------------------

  /** The frame's length in seconds, as viz-gl.js clocks it (a stalled frame held to 0.3 s). */
  function step(a) { return Math.max(0, Math.min(0.3, a.dt || 0)); }
  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
  function smoothstep(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function hash(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  /** How much music is heard, 0..1, as viz-gl.js gates the beat's shapes (the beat clock runs on
   *  through a silence); at react 0 a resting middle. */
  function heard(m, react) {
    var rr = Math.min(1, react);
    return rr * clamp((m.level - 0.1) / 0.5, 0, 1) + (1 - rr) * 0.6;
  }
  /** The tempo's pace (1 at 120 bpm), easing to a resting 1 as react goes to 0: a resting picture
   *  never follows the music's tempo. */
  function rate(m, react) { var rr = Math.min(1, react); return 1 + (m.rate - 1) * rr; }
  /** The bar's phase unwrapped and slew-limited: the analysis reassigns the downbeat now and then,
   *  and a sway locked to the raw phase jumped with it. Advances at most two bars a second of the
   *  frame's elapsed time h (a bar at 200 bpm lasts 1.2 s), never backwards. */
  function barPhase(st, an, h) {
    var d = (an.bar || 0) - st.barRaw;
    st.barRaw = an.bar || 0;
    d -= Math.round(d);
    st.bar += clamp(d, 0, 2 * h);
    return st.bar;
  }
  /** A big event starts on this frame (the rule of viz-gl.js's shockwave), at most one in 0.3 s
   *  of the analysis's time t (a kick and the beat that latch the punch again count once). */
  function rise(st, m, react, t) {
    var up = m.punch > st.punch + 0.2 && react > 0 && t - (st.rose === undefined ? -9 : st.rose) >= 0.3;
    st.punch = m.punch;
    if (up) st.rose = t;
    return up;
  }
  /** Width and height of a grid whose short side is `short`, in the screen's aspect. */
  function dims(short, w, h) {
    return w >= h ? [Math.max(1, Math.round(short * w / h)), short] : [short, Math.max(1, Math.round(short * h / w))];
  }
  /** Simulation state in full floats where the GPU renders to them (half floats drop a particle's
   *  small steps: a step under half a unit in the last place is lost), sampled at texel centres;
   *  else the kit's target. */
  function stateTarget(ctx, w, h) {
    // untested: Metal and SwiftShader (the smoke's GPUs) render to floats; without, a mode needing them is drawn by its p5 fallback
    if (!ctx.renderer.extensions.has('EXT_color_buffer_float')) return K.target(ctx, w, h);
    var rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.FloatType, minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter, depthBuffer: false });
    ctx.renderer.setRenderTarget(rt);
    ctx.renderer.clear();
    ctx.renderer.setRenderTarget(null);
    return rt;
  }
  /** A pattern's place (beats, never backwards, at most `cap` a second) following a wanted place
   *  that jumps where the beat clock does (a kick's pull, a phase set anew, a new tempo lock).
   *  Returns { at, want }: the wanted place drops or takes whole beats, so the pattern is back on
   *  the beat without a jump and without running a backlog off: up to a beat behind it catches up,
   *  within half a beat ahead it waits. Adding each frame's clipped step instead kept every clipped
   *  jump for ever: the chase stayed off the beat. */
  function follow(at, want, cap, h) {
    var e = want - at;
    if (e >= 1) want -= Math.floor(e);
    else if (e < -0.5) want += Math.ceil(-0.5 - e);
    return { at: at + clamp(want - at, 0, cap * h), want: want };
  }
  /** x eased toward want over `up` seconds rising and `down` falling (the frame's elapsed h). */
  function ease(x, want, up, down, h) {
    return want + (x - want) * Math.exp(-h / (want > x ? up : down));
  }
  function vec4s(n) { var out = []; for (var i = 0; i < n; i++) out.push(new THREE.Vector4()); return out; }
  // A copy of one target into another of any size (a grid kept across a resize).
  var COPY = [
    'uniform sampler2D uSrc;',
    'void main() { gl_FragColor = vec4(texture2D(uSrc, vUv).rgb, 1.0); }',
  ].join('\n');

  // ---- fluid: stable fluids. -------------------------------------------------------------------
  //
  // Jos Stam's stable fluids (SIGGRAPH 1999) as Mark Harris put them on the GPU (GPU Gems, ch. 38)
  // and Pavel Dobryakov's WebGL fluid simulation tuned them (MIT): velocity in grid cells a second
  // on a 128-cell grid, vorticity confinement, a pressure solve of 40 Jacobi steps, semi-Lagrangian
  // advection of the velocity and of the dye on a finer grid. Every difference is the central
  // stencil (f(x + h) - f(x - h)) / 2h, algoglyph's finite-differences plate
  // (kernels/numeric/finite-differences.ts, https://korczis.github.io/algoglyph/).

  var FL_CURL = [
    'uniform sampler2D uVel; uniform vec2 uTexel;',
    'void main() {',
    '  float L = texture2D(uVel, vUv - vec2(uTexel.x, 0.0)).y, R = texture2D(uVel, vUv + vec2(uTexel.x, 0.0)).y;',
    '  float T = texture2D(uVel, vUv + vec2(0.0, uTexel.y)).x, B = texture2D(uVel, vUv - vec2(0.0, uTexel.y)).x;',
    '  gl_FragColor = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);',
    '}',
  ].join('\n');
  // Vorticity confinement (Fedkiw et al. 2001) pushes the flow round its own eddies, then the
  // frame's splats: a jet (uSv.xy, cells a second) and a swirl (uSv.z) at each point uSp.
  var FL_FORCE = [
    'uniform sampler2D uVel, uCurl; uniform vec2 uTexel; uniform float uDt, uVort, uAspect, uOn;',
    'uniform vec4 uSp[4]; uniform vec4 uSv[4];',
    'void main() {',
    '  float L = texture2D(uCurl, vUv - vec2(uTexel.x, 0.0)).x, R = texture2D(uCurl, vUv + vec2(uTexel.x, 0.0)).x;',
    '  float T = texture2D(uCurl, vUv + vec2(0.0, uTexel.y)).x, B = texture2D(uCurl, vUv - vec2(0.0, uTexel.y)).x;',
    '  float C = texture2D(uCurl, vUv).x;',
    '  vec2 f = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));',
    '  f = f / (length(f) + 0.0001) * uVort * C * vec2(1.0, -1.0);',
    '  vec2 v = texture2D(uVel, vUv).xy + f * uDt;',
    // An empty slot is skipped, never multiplied by zero: 0 x (1 / sqrt(0)) is NaN, and a NaN in
    // the flow never leaves it (the whole field went dark until the mode was left).
    '  for (int i = 0; i < 4; i++) {',
    '    if (uSp[i].w <= 0.0 || uSp[i].z <= 0.0) continue;',
    '    vec2 p = vUv - uSp[i].xy; p.x *= uAspect;',
    '    float g = exp(-dot(p, p) / uSp[i].z) * uSp[i].w * uOn;',
    '    v += g * (uSv[i].xy + uSv[i].z * vec2(-p.y, p.x) / sqrt(uSp[i].z));',
    '  }',
    '  gl_FragColor = vec4(clamp(v, -4000.0, 4000.0), 0.0, 1.0);',
    '}',
  ].join('\n');
  // The divergence, the walls reflecting the flow.
  var FL_DIV = [
    'uniform sampler2D uVel; uniform vec2 uTexel;',
    'void main() {',
    '  float L = texture2D(uVel, vUv - vec2(uTexel.x, 0.0)).x, R = texture2D(uVel, vUv + vec2(uTexel.x, 0.0)).x;',
    '  float T = texture2D(uVel, vUv + vec2(0.0, uTexel.y)).y, B = texture2D(uVel, vUv - vec2(0.0, uTexel.y)).y;',
    '  vec2 C = texture2D(uVel, vUv).xy;',
    '  if (vUv.x - uTexel.x < 0.0) L = -C.x;',
    '  if (vUv.x + uTexel.x > 1.0) R = -C.x;',
    '  if (vUv.y + uTexel.y > 1.0) T = -C.y;',
    '  if (vUv.y - uTexel.y < 0.0) B = -C.y;',
    '  gl_FragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);',
    '}',
  ].join('\n');
  // The last pressure, kept in part as the solve's first guess.
  var FL_KEEP = [
    'uniform sampler2D uPres; uniform float uKeep;',
    'void main() { gl_FragColor = vec4(texture2D(uPres, vUv).x * uKeep, 0.0, 0.0, 1.0); }',
  ].join('\n');
  var FL_JACOBI = [
    'uniform sampler2D uPres, uDiv; uniform vec2 uTexel;',
    'void main() {',
    '  float L = texture2D(uPres, vUv - vec2(uTexel.x, 0.0)).x, R = texture2D(uPres, vUv + vec2(uTexel.x, 0.0)).x;',
    '  float T = texture2D(uPres, vUv + vec2(0.0, uTexel.y)).x, B = texture2D(uPres, vUv - vec2(0.0, uTexel.y)).x;',
    '  gl_FragColor = vec4((L + R + B + T - texture2D(uDiv, vUv).x) * 0.25, 0.0, 0.0, 1.0);',
    '}',
  ].join('\n');
  // The flow made free of divergence: the pressure's gradient taken away.
  var FL_GRAD = [
    'uniform sampler2D uPres, uVel; uniform vec2 uTexel;',
    'void main() {',
    '  float L = texture2D(uPres, vUv - vec2(uTexel.x, 0.0)).x, R = texture2D(uPres, vUv + vec2(uTexel.x, 0.0)).x;',
    '  float T = texture2D(uPres, vUv + vec2(0.0, uTexel.y)).x, B = texture2D(uPres, vUv - vec2(0.0, uTexel.y)).x;',
    // The central difference's half (Harris, GPU Gems 38): without it the projection took the
    // divergent part away twice, turning it round instead of removing it.
    '  gl_FragColor = vec4(texture2D(uVel, vUv).xy - 0.5 * vec2(R - L, T - B), 0.0, 1.0);',
    '}',
  ].join('\n');
  // Semi-Lagrangian advection: each cell takes what the flow brings from upstream, decayed by the
  // elapsed time (uKeep = exp(-dissipation * dt)).
  var FL_ADVECT = [
    'uniform sampler2D uVel, uSrc; uniform vec2 uTexel; uniform float uDt, uKeep;',
    'void main() {',
    '  vec2 c = vUv - uDt * texture2D(uVel, vUv).xy * uTexel;',
    '  gl_FragColor = vec4(texture2D(uSrc, c).xyz * uKeep, 1.0);',
    '}',
  ].join('\n');
  // The dye carried by the flow, decayed (and a floor taken off, so the void goes back to black),
  // and the frame's splats: each in the palette (uSc.x along the harmony, uSc.z towards the
  // accent), as much as uSc.y.
  var FL_DYE = [
    'uniform sampler2D uVel, uSrc; uniform vec2 uTexel; uniform float uDt, uKeep, uFloor, uAspect;',
    'uniform vec4 uSp[4]; uniform vec4 uSc[4];',
    'void main() {',
    '  vec2 c = vUv - uDt * texture2D(uVel, vUv).xy * uTexel;',
    '  vec3 d = max(texture2D(uSrc, c).rgb * uKeep - uFloor, 0.0);',
    '  for (int i = 0; i < 4; i++) {',
    '    if (uSp[i].w <= 0.0 || uSp[i].z <= 0.0) continue;',
    '    vec2 p = vUv - uSp[i].xy; p.x *= uAspect;',
    '    float g = exp(-dot(p, p) / (uSp[i].z * 1.6)) * uSp[i].w;',
    '    d += g * mix(even(tone(uSc[i].x)), accentC(), uSc[i].z) * uSc[i].y;',
    '  }',
    '  gl_FragColor = vec4(min(d, vec3(4.0)), 1.0);',
    '}',
  ].join('\n');
  // The screen: the dye lit as a relief of its own density (Dobryakov's shading), compressed so a
  // dense swirl keeps its hue instead of washing to white; the hats lift its edges.
  var FL_SHOW = [
    'uniform sampler2D uDye; uniform vec2 uDyeTexel;',
    'void main() {',
    '  vec3 c = texture2D(uDye, vUv).rgb;',
    '  float l = length(texture2D(uDye, vUv - vec2(uDyeTexel.x, 0.0)).rgb), r = length(texture2D(uDye, vUv + vec2(uDyeTexel.x, 0.0)).rgb);',
    '  float t = length(texture2D(uDye, vUv + vec2(0.0, uDyeTexel.y)).rgb), b = length(texture2D(uDye, vUv - vec2(0.0, uDyeTexel.y)).rgb);',
    '  vec3 n = normalize(vec3(r - l, t - b, 0.35));',
    '  float shade = clamp(dot(n, normalize(vec3(-0.35, 0.55, 0.75))) * 0.7 + 0.45, 0.4, 1.15);',
    '  float edge = clamp(length(vec2(r - l, t - b)) * 6.0, 0.0, 1.0);',
    // The hats lift the edges by at most 15% (60% at the hats' sixteenths read as a flicker of
    // every edge at once where the trails and warp are at their top).
    '  c = max(c - 0.006, 0.0) * shade * (1.0 + 0.15 * edge * uShimmer * uFlash);',
    // Dyes of the harmony's far hues grey where they mix: the colour is pushed back out of grey.
    '  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));',
    '  c = max(mix(vec3(lum), c, 1.7), 0.0);',
    '  float m = max(c.r, max(c.g, c.b));',
    '  c *= 1.25 / (1.0 + 0.55 * m);',
    '  gl_FragColor = vec4(club(c, vUv), 1.0);',
    '}',
  ].join('\n');

  G.define('fluid', {
    palette: [0.08, K.TRIAD],
    build: function (ctx) {
      var texel = { value: new THREE.Vector2(1, 1) };
      var dt = { value: 0 };
      var aspect = { value: 1 };
      var sp = vec4s(4), sv = vec4s(4), sc = vec4s(4);
      var tex = function () { return { value: null }; };
      var curl = K.pass(ctx, FL_CURL, { uVel: tex(), uTexel: texel });
      var force = K.pass(ctx, FL_FORCE, { uVel: tex(), uCurl: tex(), uTexel: texel, uDt: dt, uVort: { value: 30 },
        uAspect: aspect, uSp: { value: sp }, uSv: { value: sv }, uOn: { value: 1 } });
      var div = K.pass(ctx, FL_DIV, { uVel: tex(), uTexel: texel });
      var keep = K.pass(ctx, FL_KEEP, { uPres: tex(), uKeep: { value: 0.8 } });
      var jacobi = K.pass(ctx, FL_JACOBI, { uPres: tex(), uDiv: tex(), uTexel: texel });
      var grad = K.pass(ctx, FL_GRAD, { uPres: tex(), uVel: tex(), uTexel: texel });
      var advect = K.pass(ctx, FL_ADVECT, { uVel: tex(), uSrc: tex(), uTexel: texel, uDt: dt, uKeep: { value: 1 } });
      var dye = K.pass(ctx, FL_DYE, { uVel: tex(), uSrc: tex(), uTexel: texel, uDt: { value: 0 }, uKeep: { value: 1 },
        uFloor: { value: 0 }, uAspect: aspect, uSp: { value: sp }, uSc: { value: sc } });
      var show = K.pass(ctx, FL_SHOW, { uDye: tex(), uDyeTexel: { value: new THREE.Vector2(1, 1) } });
      var copy = K.pass(ctx, COPY, { uSrc: tex() });
      var passes = [curl, force, div, keep, jacobi, grad, advect, dye, show, copy];
      var V = null, P = null, D = null, divT = null, curlT = null, made = '';
      var st = { punch: 0, snap: 0, kicks: 0, swirls: 0, x: 0.5, y: 0.3, phase: 0, at: -9, t: 0 };
      function pair(w, h) { return [K.target(ctx, w, h), K.target(ctx, w, h)]; }
      function free(list) { list.forEach(function (t) { if (t) t.dispose(); }); }
      // The grids follow the screen's aspect: 128 cells on its short side for the flow, up to 720
      // for the dye. A new size takes the old flow and dye along (a resize never blanks it).
      function make() {
        var s = dims(ctx.small ? 96 : 128, ctx.w, ctx.h);
        var d = dims(Math.min(720, Math.min(ctx.w, ctx.h)), ctx.w, ctx.h);
        var key = s.join('x') + '/' + d.join('x');
        if (key === made) return;
        made = key;
        var nv = pair(s[0], s[1]), nd = pair(d[0], d[1]);
        if (V) {
          copy.u.uSrc.value = V[0].texture; copy.render(nv[0]);
          copy.u.uSrc.value = D[0].texture; copy.render(nd[0]);
          free([V[0], V[1], P[0], P[1], D[0], D[1], divT, curlT]);
        }
        V = nv; D = nd;
        P = pair(s[0], s[1]);
        divT = K.target(ctx, s[0], s[1]);
        curlT = K.target(ctx, s[0], s[1]);
        texel.value.set(1 / s[0], 1 / s[1]);
        show.u.uDyeTexel.value.set(1 / d[0], 1 / d[1]);
        aspect.value = ctx.w / ctx.h;
      }
      make();
      /** A splat in slot i: where (uv), how wide, the jet and swirl, its colour and dye. */
      function splat(i, x, y, r, vx, vy, swirl, t, ink, accent) {
        sp[i].set(clamp(x, 0.02, 0.98), clamp(y, 0.02, 0.98), r, 1);
        sv[i].set(vx, vy, swirl, 0);
        sc[i].set(t, ink, accent, 0);
      }
      function solve(h, first) {
        dt.value = h;
        curl.u.uVel.value = V[0].texture; curl.render(curlT);
        force.u.uVel.value = V[0].texture; force.u.uCurl.value = curlT.texture;
        // The splats push once, on the frame's first step.
        force.u.uOn.value = first ? 1 : 0;
        force.render(V[1]); V.reverse();
        div.u.uVel.value = V[0].texture; div.render(divT);
        keep.u.uPres.value = P[0].texture; keep.render(P[1]); P.reverse();
        jacobi.u.uDiv.value = divT.texture;
        // 40 Jacobi steps (fewer leave visible error, GPU Gems ch. 38); a frame's later steps start
        // from the first one's pressure and take 20.
        for (var i = 0; i < (first ? 40 : 20); i++) { jacobi.u.uPres.value = P[0].texture; jacobi.render(P[1]); P.reverse(); }
        grad.u.uPres.value = P[0].texture; grad.u.uVel.value = V[0].texture; grad.render(V[1]); V.reverse();
        advect.u.uVel.value = V[0].texture; advect.u.uSrc.value = V[0].texture;
        advect.u.uKeep.value = Math.exp(-0.25 * h);
        advect.render(V[1]); V.reverse();
      }
      return {
        frame: function (an, s) {
          var m = s.m, p = s.params, rr = Math.min(1, p.react);
          var h = step(an);
          st.t += h * p.speed * rate(m, p.react) * ctx.pace;
          var t = st.t;
          var amp = Math.min(2, p.react) * m.motion;
          // Dye is light: the kicks' share of it under the flash gain, mix(0.4, 1, gain).
          var ink = 0.65 * (0.4 + 0.6 * m.flashGain) * Math.min(1.5, p.react);
          var i;
          for (i = 0; i < 4; i++) sp[i].w = 0;
          // A slow emitter wandering round the screen: a faint stir at rest, a stream as wide and
          // as strong as the music is heard (it carries the picture where the kicks are missed:
          // the analysis hears few onsets below 30 fps). The dye keeps to the key's own hue, the
          // kicks reach two thirds of the way to its harmony's hues: dyes of the harmony's far
          // ends (magenta and green round a blue key) averaged to the old key's red at 4 fps.
          var hx = 0.5 + 0.32 * Math.cos(t * 0.21), hy = 0.5 + 0.26 * Math.sin(t * 0.29);
          var amb = h * 60, hd = heard(m, p.react);
          splat(0, hx, hy, 0.0014 + 0.0022 * hd, -Math.sin(t * 0.21) * (6 + 14 * hd) * amb,
            Math.cos(t * 0.29) * (5 + 12 * hd) * amb, 0, 0.3 * Math.sin(t * 0.13), 0.012 * amb * (0.25 + 2 * hd), 0);
          // A kick: dye from where the sound stands (the balance), thrown as this section and this
          // two-bar phrase throw it: two jets rising from the floor, a burst from the middle, or
          // two jets from the sides. The phrase is the beat clock's (eight beats), never a count of
          // the kicks heard: below 30 fps the analysis misses kicks, and a count of them drifted.
          // A kick, or a beat on which no kick was heard: below 30 fps the analysis misses most
          // onsets, and the beat clock still keeps the music's time.
          // A new beat: the phase moved past 1 this frame. A drop of more than half a beat missed every
          // beat once a frame lasts over half a beat (4 fps at 124 bpm: each frame moves the phase
          // 0.52 on, so it drops by 0.48), and fluid threw no dye at all. The phase's move is taken
          // as the one nearest to what the frame's time says it should be.
          var beat = 60 / clamp(an.bpm || 120, 60, 200), now = an.phase || 0;
          var moved = ((now - st.phase) % 1 + 1) % 1, due = h / beat;
          moved += Math.round(due - moved);
          var wrap = st.phase + moved >= 1;
          st.phase = now;
          // One throw in two beats at most, by either path (guarded on the beat's wrap alone, a
          // kick heard 0-0.4 of a beat after the wrap threw dye a second time in that beat). A
          // throw on every beat read 2.5 concurrent flashes a second at 175 bpm with the trails
          // and the warp at their top (linear light, 2026-12-02): each throw lights a region the
          // flow then carries away.
          var heardKick = rise(st, m, p.react, an.t);
          var onBeat = wrap && p.react > 0 && hd > 0.35;
          if ((heardKick || onBeat) && an.t - st.at > 1.6 * beat) {
            st.at = an.t;
            st.kicks += 1;
            var cx = 0.5 + clamp(m.pan * 1.6, -0.35, 0.35);
            var k = st.kicks, tone = 0.65 * Math.sin(k * 2.4);
            var style = (Math.floor(m.variant * 3) + Math.floor(ctx.U.uBeats.value / 8)) % 3;
            var lean = (k % 2 ? 1 : -1) * 0.35;
            var v = 650 * amp * (0.7 + 0.3 * m.punch);
            if (style === 0) {
              splat(1, cx - 0.13, 0.08, 0.0035, v * (lean - 0.15), v, 0, tone, ink, 0);
              splat(2, cx + 0.13, 0.08, 0.0035, v * (lean + 0.15), v, 0, tone, ink, 0);
            } else if (style === 1) {
              var ang = k * 2.39996;
              splat(1, cx, 0.5, 0.003, Math.cos(ang) * v, Math.sin(ang) * v, 0, tone, ink, 0);
              splat(2, cx, 0.5, 0.003, -Math.cos(ang) * v, -Math.sin(ang) * v, 0, tone, ink, 0);
            } else {
              var y = 0.3 + 0.4 * hash(k);
              splat(1, 0.04, y, 0.0035, v * 1.2, v * lean, 0, tone, ink, 0);
              splat(2, 0.96, 1 - y, 0.0035, -v * 1.2, -v * lean, 0, tone, ink, 0);
            }
            st.x = cx; st.y = style === 0 ? 0.45 : 0.5;
          }
          // A snare swirls the dye over the last kick, turning one way then the other, with a
          // touch of the accent.
          if (m.snap > st.snap + 0.15 && p.react > 0) {
            st.swirls += 1;
            var side = st.swirls % 2 ? 1 : -1;
            splat(3, st.x + 0.12 * side, st.y + 0.1 * (hash(st.swirls) - 0.5), 0.006,
              0, 0, side * 900 * amp, 0, 0.12 * ink, 0.7);
          }
          st.snap = m.snap;
          // Capped: at warp 2 in a loud passage (77) the eddies broke the flow into noise.
          force.u.uVort.value = Math.min(48, 32 * p.warp * (0.6 + 0.4 * rr * clamp(m.level, 0, 1.5)));
          // The flow in steps of at most a thirtieth of a second (confinement is explicit); a frame
          // of more than four of them (under 7.5 fps) runs the flow slower than real time.
          var n = clamp(Math.ceil(h / (1 / 30)), 1, 4);
          var sub = Math.min(h, 4 / 30) / n;
          for (i = 0; i < n; i++) solve(sub, i === 0);
          // The dye moves once a frame, over all of its time, and fades by the trails control.
          dye.u.uVel.value = V[0].texture; dye.u.uSrc.value = D[0].texture;
          dye.u.uDt.value = h;
          dye.u.uKeep.value = Math.exp(-(3.2 - 2.6 * p.trails) * h);
          dye.u.uFloor.value = 0.012 * h;
          dye.render(D[1]); D.reverse();
          show.u.uDye.value = D[0].texture;
          show.render(null);
        },
        resize: make,
        dispose: function () {
          free([V[0], V[1], P[0], P[1], D[0], D[1], divT, curlT]);
          passes.forEach(function (x) { x.dispose(); });
        },
      };
    },
  });

  // ---- particles: a particle sculpture. ----------------------------------------------------------
  //
  // 512 x 512 points (262 144 at density 1) live in float textures: each point's displacement
  // from its home on this section's shape, and its velocity. Each frame the velocity takes the
  // curl flow, a spring home and a drag; a punch throws every point outward at its own speed. The
  // home is computed again where the points are drawn, from a texture of seeds both read, so the
  // sculpture morphs to the next shape point by point. The flow is the curl of a potential of four
  // plane waves (Bridson et al. 2007, curl noise; the curl of e sin(k.x) is cos(k.x) k x e): free
  // of divergence, so the points never clump, and cheap for a quarter of a million of them.

  var PT_SHAPES = [
    'uniform sampler2D uSeed; uniform float uS, uGold;',
    '#ifndef TAU',
    '#define TAU 6.2831853',
    '#endif',
    // One point of shape k: its cell on the lattice (i = row * S + column of N = S^2) and seeds.
    'vec3 shapeOf(float k, vec2 cell, vec4 sd) {',
    '  float N = uS * uS; float i = cell.y * uS + cell.x; float u = i / N;',
    '  k = mod(k, 6.0);',
    // A sphere: the Fibonacci lattice, algoglyph's plate (kernels/graph/fibonacci-sphere.ts,
    // https://korczis.github.io/algoglyph/):
    // height 1 - (2i + 1)/N, turning by the golden angle; i * g taken by row and column (uGold is
    // fract(S g)), so a quarter of a million turns keep their precision.
    '  if (k < 0.5) {',
    '    float y = 1.0 - (2.0 * i + 1.0) / N; float r = sqrt(max(0.0, 1.0 - y * y));',
    '    float a = TAU * fract(cell.y * uGold + cell.x * 0.381966011);',
    '    return vec3(cos(a) * r, y, sin(a) * r) * (0.92 + 0.08 * sd.x);',
    '  }',
    // A (2, 3) torus knot, a tube round it.
    '  if (k < 1.5) {',
    '    float t = u * TAU; float rr = 0.62 + 0.24 * cos(3.0 * t);',
    '    vec3 c = vec3(rr * cos(2.0 * t), 0.42 * sin(3.0 * t), rr * sin(2.0 * t)) * 1.15;',
    '    return c + (sd.xyz - 0.5) * 0.2;',
    '  }',
    // A Lissajous knot (3, 2, 5), algoglyph's plate (kernels/signal/lissajous.ts,
    // https://korczis.github.io/algoglyph/) in three axes.
    '  if (k < 2.5) {',
    '    float t = u * TAU;',
    '    vec3 c = vec3(sin(3.0 * t + 0.7), sin(2.0 * t), sin(5.0 * t + 0.3) * 0.75) * 0.95;',
    '    return c + (sd.xyz - 0.5) * 0.12;',
    '  }',
    // A spiral galaxy of three arms round a bulge.
    '  if (k < 3.5) {',
    '    float arm = floor(sd.w * 3.0); float rad = pow(sd.x, 0.7) * 1.35;',
    '    float a = arm * TAU / 3.0 + rad * 3.2 + (sd.y - 0.5) * 0.55 / (0.3 + rad);',
    '    float bulge = exp(-rad * rad * 6.0);',
    '    return vec3(cos(a) * rad, (sd.z - 0.5) * (0.08 + 0.5 * bulge), sin(a) * rad);',
    '  }',
    // A cube's shell.
    '  if (k < 4.5) {',
    '    float f = floor(sd.w * 6.0); vec2 q = sd.xy * 2.0 - 1.0; float s = f < 3.0 ? 1.0 : -1.0;',
    '    float ax = mod(f, 3.0);',
    '    vec3 c = ax < 0.5 ? vec3(s, q) : ax < 1.5 ? vec3(q.x, s, q.y) : vec3(q, s);',
    '    return c * 0.72;',
    '  }',
    // Three rings at right angles, a gyroscope.
    '  float ring = floor(sd.w * 3.0); float a = u * TAU * 3.0;',
    '  vec3 c = vec3(cos(a), sin(a), 0.0) * 1.05 + (sd.xyz - 0.5) * 0.09;',
    '  return ring < 0.5 ? c : ring < 1.5 ? c.zxy : c.yzx;',
    '}',
    // Home: the last section's shape morphing into this one's, each point at its own moment.
    'vec3 home(vec2 cell, vec4 sd) {',
    '  float t = smoothstep(0.0, 1.0, clamp(uMorph * 1.6 - sd.w * 0.6, 0.0, 1.0));',
    '  return mix(shapeOf(floor(uPrevVariant * 6.0), cell, sd), shapeOf(floor(uVariant * 6.0), cell, sd), t);',
    '}',
  ].join('\n');
  var PT_VEL = [
    'uniform sampler2D uP, uV; uniform float uDt, uBoom, uFlow, uSpring, uDrag; uniform vec3 uKw[4]; uniform vec3 uEw[4]; uniform vec4 uPh;',
    PT_SHAPES,
    'vec3 flow(vec3 x) {',
    '  vec3 v = vec3(0.0);',
    '  for (int k = 0; k < 4; k++) v += cos(dot(uKw[k], x) + uPh[k]) * cross(uKw[k], uEw[k]);',
    '  return v;',
    '}',
    'void main() {',
    '  vec2 cell = floor(vUv * uS); vec4 sd = texture2D(uSeed, vUv);',
    '  vec3 d = texture2D(uP, vUv).xyz, v = texture2D(uV, vUv).xyz;',
    '  vec3 x = home(cell, sd) + d;',
    '  v += (flow(x) * uFlow - d * uSpring) * uDt;',
    '  v *= exp(-uDrag * uDt);',
    '  v += normalize(x + (sd.xyz - 0.5) * 0.4 + vec3(0.0, 0.001, 0.0)) * uBoom * (0.35 + 1.3 * sd.y);',
    '  gl_FragColor = vec4(v, 1.0);',
    '}',
  ].join('\n');
  var PT_POS = [
    'uniform sampler2D uP, uV; uniform float uDt;',
    'void main() {',
    '  vec3 d = texture2D(uP, vUv).xyz + texture2D(uV, vUv).xyz * uDt;',
    '  gl_FragColor = vec4(clamp(d, -6.0, 6.0), 1.0);',
    '}',
  ].join('\n');
  var PT_SEED = [
    'uniform float uSalt;',
    'void main() {',
    '  vec2 c = gl_FragCoord.xy;',
    '  gl_FragColor = vec4(hash(c + uSalt), hash(c * 1.37 + 17.0 + uSalt), hash(c * 0.71 + 53.0 + uSalt), hash(c * 1.91 + 91.0 + uSalt));',
    '}',
  ].join('\n');
  var PT_VS = [
    'uniform sampler2D uP, uV; uniform float uSnap, uMotion, uFlash, uVariant, uPrevVariant, uMorph; uniform vec2 uRes;',
    PT_SHAPES,
    'varying float vT; varying float vHeat; varying float vNear; varying vec2 vUv;',
    'void main() {',
    '  vec2 cell = position.xy; vec2 uv = (cell + 0.5) / uS;',
    '  vec4 sd = texture2D(uSeed, uv);',
    '  vec3 hm = home(cell, sd);',
    '  vec3 x = hm + texture2D(uP, uv).xyz;',
    // Only a snare swells the shape (2%, under the flash gain): a swell on every beat moved a dense
    // shape's edge over its neighbouring cells at the beat's rate.
    '  x *= 1.0 + 0.02 * uSnap * uMotion * mix(0.4, 1.0, uFlash);',
    '  vec4 mv = modelViewMatrix * vec4(x, 1.0);',
    '  gl_Position = projectionMatrix * mv;',
    '  float depth = max(0.2, -mv.z);',
    // At least 2 output pixels (a buffer pixel is at least an output pixel), larger near.
    '  gl_PointSize = max(2.0, 2.3 * uRes.y / 1080.0 * 3.6 / depth);',
    '  vT = sin(dot(hm, vec3(1.3, 2.6, 0.8)) + sd.x * 0.5);',
    '  vHeat = clamp(length(texture2D(uV, uv).xyz) * 0.45, 0.0, 1.0);',
    '  vNear = clamp(4.6 / depth - 0.55, 0.35, 1.3);',
    '  vUv = vec2(0.0);',
    '}',
  ].join('\n');
  var PT_FS = [
    'uniform float uBright;',
    'varying float vT; varying float vHeat; varying float vNear;',
    'void main() {',
    '  vec2 q = gl_PointCoord - 0.5;',
    '  if (dot(q, q) > 0.25) discard;',
    // Thrown points glow towards the accent (their light is the punch's: under the flash gain).
    '  vec3 c = mix(even(tone(vT)), accentC() * (0.6 + 0.4 * uFlash), vHeat);',
    '  gl_FragColor = vec4(c * uBright * vNear * (1.0 + vHeat * 0.6 * uFlash), 1.0);',
    '}',
  ].join('\n');
  // The points, gathered in a float buffer, bloomed from its own mipmaps and finished.
  var PT_SHOW = K.BLOOM.concat([
    'void main() {',
    '  vec3 c = texture2D(uTex, vUv).rgb;',
    '  c += bloom(vUv) * 0.5 * uGlow;',
    '  float m = max(c.r, max(c.g, c.b));',
    '  c *= 1.0 / (1.0 + 0.35 * m);',
    '  gl_FragColor = vec4(club(c, vUv), 1.0);',
    '}',
  ]).join('\n');

  G.define('particles', {
    palette: [0.55, K.SPLIT],
    build: function (ctx) {
      var shared = {
        uSeed: { value: null }, uS: { value: 512 }, uGold: { value: 0 },
        uP: { value: null }, uV: { value: null }, uDt: { value: 0 },
      };
      var kw = [], ew = [];
      for (var w = 0; w < 4; w++) { kw.push(new THREE.Vector3()); ew.push(new THREE.Vector3()); }
      var ph = new THREE.Vector4();
      var vel = K.pass(ctx, PT_VEL, Object.assign({}, shared, { uBoom: { value: 0 }, uFlow: { value: 1 },
        uSpring: { value: 30 }, uDrag: { value: 6.5 }, uKw: { value: kw }, uEw: { value: ew }, uPh: { value: ph } }));
      var pos = K.pass(ctx, PT_POS, shared);
      var seed = K.pass(ctx, PT_SEED, { uSalt: { value: 0 } });
      var show = K.pass(ctx, PT_SHOW, { uTex: { value: null } });
      var mat = K.material(ctx, PT_FS, Object.assign({}, shared, { uBright: { value: 0.05 } }), {
        vertexShader: PT_VS, transparent: true, blending: THREE.AdditiveBlending });
      var scene = new THREE.Scene();
      var cam = new THREE.PerspectiveCamera(48, ctx.w / ctx.h, 0.05, 40);
      var geo = null, points = null, S = 0, SD = null, Pt = null, Vt = null, glow = null;
      var st = { punch: 0, spin: 0, tilt: 0, section: -1, live: 0, t: 0, scale: 1, built: 1, slow: 1 / 60, dropped: 0,
        burst: -9 };
      function free(list) { list.forEach(function (t) { if (t) t.dispose(); }); }
      // The flow of this section: four plane waves, their directions and wavelengths its own.
      function waves(v) {
        for (var k = 0; k < 4; k++) {
          var a = hash(v * 31 + k) * Math.PI * 2, b = Math.acos(2 * hash(v * 57 + k) - 1), f = 1.2 + 1.6 * hash(v * 13 + k);
          kw[k].set(Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)).multiplyScalar(f);
          ew[k].set(hash(v * 7 + k) - 0.5, hash(v * 11 + k) - 0.5, hash(v * 19 + k) - 0.5).normalize();
        }
      }
      // The lattice: S x S points (512 at density 1, 256 on a phone, a half or a quarter of that
      // where frames run long), its seeds, and two pairs of state textures.
      function build(d) {
        S = Math.round(clamp((ctx.small ? 256 : 512) * Math.sqrt(d * st.scale), 128, 1024));
        free([geo, SD, Pt && Pt[0], Pt && Pt[1], Vt && Vt[0], Vt && Vt[1]]);
        if (points) scene.remove(points);
        var cells = new Float32Array(S * S * 3);
        for (var y = 0; y < S; y++) for (var x = 0; x < S; x++) { cells[(y * S + x) * 3] = x; cells[(y * S + x) * 3 + 1] = y; }
        geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(cells, 3));
        points = new THREE.Points(geo, mat);
        points.frustumCulled = false;
        scene.add(points);
        SD = K.target(ctx, S, S);
        seed.u.uSalt.value = Math.random() * 100;
        seed.render(SD);
        Pt = [stateTarget(ctx, S, S), stateTarget(ctx, S, S)];
        Vt = [stateTarget(ctx, S, S), stateTarget(ctx, S, S)];
        shared.uSeed.value = SD.texture;
        shared.uS.value = S;
        shared.uGold.value = (S * 0.3819660112501051) % 1;
        // As bright in all: fewer points, each brighter.
        mat.uniforms.uBright.value = 0.045 * Math.sqrt(262144 / (S * S));
        st.live = d;
        st.built = st.scale;
      }
      function sized(W, H) {
        if (glow) glow.dispose();
        glow = K.target(ctx, W, H, false, true);
        cam.aspect = W / H;
        cam.updateProjectionMatrix();
      }
      sized(ctx.w, ctx.h);
      return {
        frame: function (an, s) {
          var m = s.m, p = s.params, rr = Math.min(1, p.react), h = step(an);
          // Frames under 30 a second for two seconds (a software GPU, a slow phone): half the points.
          st.slow += (h - st.slow) * (1 - Math.exp(-h));
          if (st.slow > 1 / 30 && st.scale > 0.25 && an.t - st.dropped > 2) { st.scale *= 0.5; st.dropped = an.t; }
          if (Math.abs(p.density - st.live) > 0.05 || st.built !== st.scale || !geo) build(p.density);
          if (an.section !== st.section) { st.section = an.section; waves(m.variant); }
          var hd = heard(m, p.react);
          // The flow runs at most a unit a second and the swell is gone: with the speed at its top (3,
          // 175 bpm) the flow ran 4.4 times as fast, and the shape swelled on every beat (2/2.5
          // flashes a second at 30 fps, on the line, 2026-12-03). Withheld until measured again.
          st.t += Math.min(h, h * p.speed * rate(m, p.react) * ctx.pace);
          var t = st.t;
          ph.set(t * 0.7, t * 0.53 + 1.3, t * 0.61 + 2.9, t * 0.47 + 4.1);
          // A punch throws the sculpture apart; the flow stirs harder as the passage is loud.
          // Only the downbeat's kick blows it apart, at most once in 1.2 s: the burst and the
          // spring back move a dense shape's light over a quarter of the field at once, and a
          // ripple on every other kick read 3.5 concurrent flashes a second at 124 bpm and 44 fps
          // in linear light (2026-12-02). The burst is under the flash gain too.
          var kick = rise(st, m, p.react, an.t);
          var burst = kick && (an.downbeat || 0) > 0.5 && an.t - st.burst >= 1.2;
          if (burst) st.burst = an.t;
          vel.u.uBoom.value = burst
            ? 2 * Math.min(2, p.react) * m.motion * (0.7 + 0.3 * m.punch) * (0.4 + 0.6 * m.flashGain) : 0;
          vel.u.uFlow.value = (0.3 + 0.9 * hd) * (0.5 + 0.5 * p.warp) * m.motion;
          shared.uDt.value = h;
          vel.u.uP.value = Pt[0].texture; vel.u.uV.value = Vt[0].texture;
          vel.render(Vt[1]); Vt.reverse();
          shared.uP.value = Pt[0].texture; shared.uV.value = Vt[0].texture;
          pos.render(Pt[1]); Pt.reverse();
          shared.uP.value = Pt[0].texture;
          // A turn at the tempo's pace, faster as more music is heard, a slow tilt; a snare pushes.
          var paced = h * ctx.pace * rate(m, p.react) * p.speed;
          // At most 0.3 rad/s, whatever the speed and the tempo: the turn grew with both, and a
          // sculpture of bright points turning fast sweeps light over the field.
          st.spin += Math.min(0.3 * h, paced * (0.12 + 0.35 * hd + 1.2 * m.snap * rr));
          st.tilt += Math.min(h, paced) * 0.09;
          points.rotation.set(0.35 * Math.sin(st.tilt), st.spin, 0.12 * Math.sin(st.tilt * 0.7));
          var back = 1 / Math.pow(Math.min(1, ctx.w / ctx.h), 0.85);
          cam.position.set(m.pan * 1.2 * Math.min(1, p.react), 0.15, 3.7 * back);
          cam.lookAt(0, 0, 0);
          ctx.renderer.setRenderTarget(glow);
          ctx.renderer.render(scene, cam);
          show.u.uTex.value = glow.texture;
          show.render(null);
        },
        resize: sized,
        dispose: function () {
          free([geo, SD, glow, Pt && Pt[0], Pt && Pt[1], Vt && Vt[0], Vt && Vt[1]]);
          [vel, pos, seed, show, mat].forEach(function (x) { x.dispose(); });
        },
      };
    },
  });

  // ---- inferno: the demoscene's fire. -----------------------------------------------------------
  //
  // The fire of the DOS demos: a grid whose bottom rows are hot coals, each cell above taking the
  // mean of the three below it and the one two below, less a little at random, sixty steps a
  // second whatever the frame rate. The flames swell with the kicks (hotter coals, slower
  // cooling), sway with a snare's gust, burn this section's emblem (a ring, the waveform, a
  // chevron, or none), and are shown smooth (a B-spline of the grid) in the key's flame colours.
  //
  // Calm by its own design (rule viz-flash-safe), every envelope eased in seconds. A surge latched
  // at once on every kick, a coal line lit by the raw spectrum and the bass's fast drive brightened
  // the fire all at once about twice a second, in a saturated red (the meter reads red on a swing
  // of 0.0625 and the governor's wary return on 0.025). Its own meter read 3 transitions a second
  // at gain 1 and 3-7 at the wary margin (124 bpm, react 1; the same on a Mac's GPU and on a
  // software one): under the limit, never quiet. Once the governor was wary (after a strobe, or a
  // blind spell of CI's software GPU), it dims again at 2, stays wary at 6 on that margin and
  // returns only after a second with none there, and the gain stayed at 0.27-0.44: 88% of 8 s
  // under 0.5 on CI (Pages run 49509209615), 100% after a strobe on a Mac. Now the swell follows
  // the kicks over seconds, the bass over 0.4 s up and 0.8 s down, the coals an eased spectrum
  // with a narrower chance, the emblem burns at 0.6-0.8 of its heat (never on or off), and no
  // flame colour is a saturated red; the kick is answered by motion alone, the flames' tips
  // leaning over (frame() below): it reads 1 and 1-2 (test/e2e/smoke.cjs, 'viz flashes').

  var IN_STEP = [
    'uniform sampler2D uState; uniform vec2 uSim; uniform float uStep, uHot, uDecay, uCool, uWind, uSway;',
    'uniform vec4 uEmb; uniform float uBand[8];',
    // The coals' spectrum: eight bands eased in time (frame() below), a tent between them.
    'float band(float x) {',
    '  float b = 0.0, f = clamp(x, 0.0, 1.0) * 7.0;',
    '  for (int i = 0; i < 8; i++) b += uBand[i] * max(0.0, 1.0 - abs(f - float(i)));',
    '  return b;',
    '}',
    // The emblem kind k in cells p (centred, the short side 1): its stroke, at least two cells.
    'float emblem(float k, vec2 p, float cw) {',
    '  k = mod(k, 4.0);',
    '  if (k < 0.5) return 0.0;',
    '  if (k < 1.5) return step(abs(length(p - vec2(0.0, 0.06)) - 0.2), cw);',
    '  if (k < 2.5) return step(abs(p.y - 0.02 - wave(p.x * 0.6 + 0.5) * 0.1), cw) * step(abs(p.x), 0.7);',
    '  return step(abs(p.y - 0.16 + abs(p.x) * 0.7), cw) * step(abs(p.x), 0.32);',
    '}',
    'void main() {',
    '  vec2 px = 1.0 / uSim; vec2 cell = floor(vUv * uSim);',
    // The flames sway on a clock of their own (uSway, in time): stepped with the fire, at speed 3
    // the whole fire swayed side to side three times as fast.
    '  float sway = (noise(vec2(cell.y * 0.06, uSway)) - 0.5) * uWind;',
    '  vec2 uv = vUv + vec2(sway * px.x, 0.0);',
    '  float h = (texture2D(uState, uv + vec2(-px.x, -px.y)).r + texture2D(uState, uv - vec2(0.0, px.y)).r',
    '    + texture2D(uState, uv + vec2(px.x, -px.y)).r + texture2D(uState, uv - vec2(0.0, 2.0 * px.y)).r) * 0.25;',
    // Each step keeps a share of the heat (multiplied, as lodev's fire divides the sum by a little
    // more than 4; the share sets the flames' height) and loses a little more at random, so a
    // tongue burns out instead of fading for ever.
    '  h = h * uDecay - uCool * hash(cell + vec2(uStep, 3.0));',
    // The hot line: coals two cells wide, each lit at random every step between 0.3 and 0.7 of
    // the heat (on or off, the coals' chance moved a window's mean red by a red swing in its
    // own right), hotter where the spectrum is (low bands left, high right, placed by the
    // balance; eased, never a hit's instant) and with the kicks' swell.
    '  if (cell.y < 2.0) {',
    '    float xs = clamp(vUv.x - uPan * 0.5, 0.0, 1.0);',
    '    float coal = 0.3 + 0.4 * step(0.5, hash(vec2(floor(cell.x / 2.0), uStep)));',
    '    h = coal * uHot * (0.85 + 0.3 * band(xs));',
    '  }',
    '  vec2 p = (vUv - 0.5) * vec2(uSim.x / uSim.y, 1.0);',
    '  float cw = 1.1 / uSim.y;',
    '  float e = mix(emblem(uEmb.y, p, cw), emblem(uEmb.x, p, cw), uEmb.z);',
    // The emblem burns at 0.6-0.8 of its heat, at random every step (on or off at random, it lit
    // and darkened the screen's centre as a coal did).
    '  h = max(h, e * uEmb.w * (0.6 + 0.2 * hash(cell * 1.7 + vec2(uStep, 9.0))));',
    '  gl_FragColor = vec4(clamp(h, 0.0, 1.6), 0.0, 0.0, 1.0);',
    '}',
  ].join('\n');
  var IN_SHOW = [
    'uniform sampler2D uState; uniform vec2 uSim; uniform float uLick;',
    // Four bilinear taps make a cubic B-spline (Sigg and Hadwiger, GPU Gems 2, ch. 20): the grid
    // shows as smooth flame, never as blocks that crawl on a projector.
    'float heat(vec2 uv) {',
    '  vec2 g = uv * uSim - 0.5; vec2 f = fract(g); vec2 i = floor(g);',
    '  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;',
    '  vec2 w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3;',
    '  vec2 s0 = w0 + w1, s1 = w2 + w3;',
    '  vec2 c0 = (i - 0.5 + w1 / s0) / uSim, c1 = (i + 1.5 + w3 / s1) / uSim;',
    '  return s0.y * (s0.x * texture2D(uState, vec2(c0.x, c0.y)).r + s1.x * texture2D(uState, vec2(c1.x, c0.y)).r)',
    '    + s1.y * (s0.x * texture2D(uState, vec2(c0.x, c1.y)).r + s1.x * texture2D(uState, vec2(c1.x, c1.y)).r);',
    '}',
    // The key's flames: black, the key's hue deep, its tone, a hotter neighbour, and a core held
    // short of white in a thin band over the coals (and short of full light: it never flashes,
    // whatever the heat). Saturation at most 0.55, so that no flame is a saturated red (R at
    // least 0.8 of R + G + B in light) in a red key: a red's swing counts from 0.025.
    'vec3 flame(float h) {',
    '  float H = baseH(), s = min(satK(), 0.55);',
    '  vec3 c = hsv(H - 0.02, s, 1.0) * 0.5 * smoothstep(0.1, 0.34, h);',
    '  c = mix(c, hsv(H + 0.035, s, 1.0) * 0.95, smoothstep(0.28, 0.58, h));',
    '  c = mix(c, hsv(H + 0.09, s * 0.7, 1.0) * 1.1, smoothstep(0.52, 0.85, h));',
    '  return mix(c, vec3(1.0, 0.96, 0.88) * 0.92, 0.6 * smoothstep(0.95, 1.45, h));',
    '}',
    'void main() {',
    // A kick's lean (uLick, a share of the width) bends the tongues where they are drawn, never
    // where they burn: each row is moved sideways, the base still and the tips most, so the light
    // is moved, never added: each row keeps its light, and so does a field window, while a cell's
    // light changes as a tongue passes over it. (Moved in the fire's own step, by a share of a
    // cell, the heat was averaged with its dark neighbours and burned out sooner: shorter flames,
    // a field window's light swinging on every kick, 2 transitions a second at 0.5 cells a step.)
    // The lean fades to nothing over the outer 5% of each side (wrapped, the other edge's flames
    // were pulled in as a strip with a hard cut, the sides flipping on every kick), where the
    // row's light shifts a little within the strip. The emblem leans with the flames: kept
    // upright (0.02-0.06 of the short side round its stroke), it stood still among them, and
    // under it, where the flames lean alone, their own sway (row by row) read 0.05 of the width
    // a second at every phase of the beat against the lean's 0.02 (2026-12-15).
    '  float lean = uLick * smoothstep(0.1, 0.5, vUv.y)',
    '    * smoothstep(0.0, 0.05, vUv.x) * (1.0 - smoothstep(0.95, 1.0, vUv.x));',
    '  float h = heat(vec2(clamp(vUv.x - lean, 0.0, 1.0), mix(3.0 / uSim.y, 1.0, vUv.y)));',
    '  gl_FragColor = vec4(club(flame(h), vUv), 1.0);',
    '}',
  ].join('\n');

  G.define('inferno', {
    palette: [0.0, K.ANALOG],
    build: function (ctx) {
      var sim = new THREE.Vector2(1, 1);
      var emb = new THREE.Vector4(0, 0, 1, 0.6);
      var bands = new Float32Array(8);
      var stepP = K.pass(ctx, IN_STEP, { uState: { value: null }, uSim: { value: sim }, uStep: { value: 0 },
        uHot: { value: 1 }, uDecay: { value: 0.97 }, uCool: { value: 0.01 }, uWind: { value: 0.6 }, uSway: { value: 0 }, uEmb: { value: emb },
        uBand: { value: bands } });
      var show = K.pass(ctx, IN_SHOW, { uState: { value: null }, uSim: { value: sim }, uLick: { value: 0 } });
      var copy = K.pass(ctx, COPY, { uSrc: { value: null } });
      var A = null, made = '', detail = -1, acc = 0, count = 0;
      var st = { punch: 0, goal: 0, surge: 0, gust: 0, bass: 0, side: 1, kick: 0, lick: 0, section: -1,
        surged: -9 };
      function make() {
        var g = dims(Math.round(clamp(100 + 80 * detail, 60, 300)), ctx.w, ctx.h);
        var key = g.join('x');
        if (key === made) return;
        made = key;
        var next = [K.target(ctx, g[0], g[1]), K.target(ctx, g[0], g[1])];
        if (A) { copy.u.uSrc.value = A[0].texture; copy.render(next[0]); A[0].dispose(); A[1].dispose(); }
        A = next;
        sim.set(g[0], g[1]);
      }
      return {
        frame: function (an, s) {
          var m = s.m, p = s.params, rr = Math.min(1, p.react), h = step(an);
          if (Math.abs(p.detail - detail) > 0.05) { detail = p.detail; make(); }
          // The swell: the kicks' heat, its light under the flash gain. A kick (one in 1.6 beats at
          // most) raises its goal, which fades over 1.5 s; the swell eases to the goal over 0.6 s
          // and back over 1.2 s, so a run of kicks raises the fire and holds it raised, and no
          // kick lights the field at once. (Latched at once and decaying over 0.35 s, a surge on
          // every kick at 175 bpm, speed 3 and detail 2 read 3/1 concurrent/field at 30 fps,
          // 2026-12-03, and at 124 bpm kept the governor's wary return from ever starting.)
          var beatLen = 60 / clamp(an.bpm || 120, 60, 200);
          var kick = rise(st, m, p.react, an.t);
          if (kick && an.t - st.surged >= 1.6 * beatLen) {
            st.surged = an.t;
            st.goal = Math.max(st.goal, Math.min(1.5, p.react) * (0.4 + 0.6 * m.flashGain) * m.motion);
          }
          st.goal *= Math.exp(-h / 1.5);
          st.surge = ease(st.surge, st.goal, 0.6, 1.2, h);
          // The kick's own answer is motion, never light (owner-answers-2026-11-29, answer 2: the
          // punch reads through motion, scale and colour): every kick flips the lean's goal to the
          // other side, 0.007 of the width at the tips, and the goal decays over 1.2 s (to 0.67 of
          // it by the next kick at 124 bpm); the lean eases to it over 0.12 s. It is bent where it
          // is drawn (IN_SHOW), so it moves light and adds none, yet it carries light across a
          // field window's sides: the window is 341x256 CSS px whatever the screen, so on a
          // projector's 1920x1080 (the ring, 175 bpm, speed 3, detail 2, read every 100 ms for
          // 30 s) the meter read 2 transitions in a second in 4% of its reads at 0.007 of the
          // width, 6% at 0.01 and 1.5% without the lean (2 on the quiet margin: 13%, 22%, 8%);
          // after a strobe the gain came back in 12.6 s with the lean and without it. Eased over
          // 0.2 s, the kick's flow read only 1.96 times the rest of the beat's at 15 fps. Faster
          // and larger, it read as light: eased over 0.1 s at 0.025, a quarter of a field window's
          // cells swung together (1.5 concurrent flashes a second; 2026-12-15 and 16).
          if (kick) { st.side = -st.side; st.kick = st.side * 0.007 * rr * m.motion; }
          st.kick *= Math.exp(-h / 1.2);
          st.lick = st.kick + (st.lick - st.kick) * Math.exp(-h / 0.12);
          show.u.uLick.value = st.lick;
          // A snare's gust sways the flames, in over 0.15 s and out over 0.5 s.
          st.gust = ease(st.gust, m.snap * rr * m.motion, 0.15, 0.5, h);
          // The bass lifts the flames, in over 0.4 s and out over 0.8 s.
          st.bass = ease(st.bass, rr * clamp(m.drive.bass, 0, 1), 0.4, 0.8, h);
          // The coals' spectrum: eight bands of the analysis's 48, in over 0.3 s, out over 0.6 s.
          for (var b = 0; b < 8; b++) {
            var v = 0;
            for (var j = 0; j < 6; j++) v += (an.bands && an.bands[b * 6 + j]) || 0;
            bands[b] = ease(bands[b], rr * v / 6, 0.3, 0.6, h);
          }
          // A section burns a new emblem, crossfaded.
          if (an.section !== st.section) {
            st.section = an.section;
            emb.y = Math.floor(m.prevVariant * 4); emb.x = Math.floor(m.variant * 4);
          }
          // window.__vizEmblem (a test's): that emblem kind whatever the section (the ring, 1,
          // whose upright strokes the lean moves the most, is first drawn at section 22).
          var forced = /** @type {any} */ (window).__vizEmblem;
          if (typeof forced === 'number') emb.x = emb.y = forced;
          emb.z = m.morph;
          var loud = clamp((m.exposure - 0.4) / 0.6, 0, 1);
          var hot = rr * (0.5 + 0.5 * loud) + (1 - rr) * 0.8;
          stepP.u.uHot.value = 1.1 * hot + 0.2 * st.surge;
          // The flames reach about 0.4 of the screen, 0.5 on a swell: the heat falls to a twentieth
          // over that many rows.
          var reach = 0.38 + 0.1 * st.surge + 0.06 * st.bass;
          stepP.u.uDecay.value = Math.pow(0.05, 1 / (reach * sim.y));
          stepP.u.uCool.value = 1.6 / sim.y;
          stepP.u.uWind.value = 0.7 + 7 * st.gust;
          emb.w = 0.75 + 0.2 * st.surge;
          // Sixty steps a second at speed 1 (slower in a quiet passage), whatever the frame rate, at
          // most ninety (speed 1.5): at speed 3 and detail 2, with the sway stepped with the fire,
          // tongues of flame crossed the field fast enough to read 4.5/1.5 concurrent/field at 44
          // fps at 175 bpm in linear light (2026-12-03). The sway runs 1.8 units a second.
          var pace = 0.55 + 0.45 * ctx.pace;
          acc += h * 60 * Math.min(1.5, p.speed) * pace;
          stepP.u.uSway.value += h * 1.8 * pace;
          var n = Math.min(18, Math.floor(acc));
          acc -= n;
          for (var i = 0; i < n; i++) {
            count = (count + 1) % 1021;
            stepP.u.uStep.value = count;
            stepP.u.uState.value = A[0].texture;
            stepP.render(A[1]);
            A.reverse();
          }
          show.u.uState.value = A[0].texture;
          show.render(null);
        },
        resize: function () { if (detail >= 0) make(); },
        // The grid is made on the first frame: a mode left before it drew has none to dispose.
        dispose: function () {
          if (A) { A[0].dispose(); A[1].dispose(); }
          stepP.dispose(); show.dispose(); copy.dispose();
        },
      };
    },
  });

  // ---- vectorballs: the Amiga's vector balls. ---------------------------------------------------
  //
  // Shaded balls (sprites lit as spheres, sorted by the depth buffer as the Amiga sorted its bobs)
  // in a formation of this section: a cube lattice, a sphere (algoglyph's Fibonacci lattice), a
  // torus, a sheet with a travelling wave; morphing ball by ball, turning slowly, bouncing on
  // the bar's first kick, rippling on a snare, mirrored in a black floor.

  var VB_VS = [
    'uniform float uN, uK, uR, uVariant, uPrevVariant, uMorph, uClock, uPulse, uSnap, uShimmer, uMotion, uBounce, uMirror, uFloor, uBeats, uFlash;',
    'uniform vec2 uRes;',
    'varying float vT; varying float vLit; varying float vFade; varying float vSize; varying vec2 vUv;',
    '#define TAU 6.2831853',
    'float hb(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }',
    'vec3 form(float k, float i) {',
    '  k = mod(k, 4.0);',
    '  if (k < 0.5) {',
    '    vec3 g = vec3(mod(i, uK), mod(floor(i / uK), uK), floor(i / (uK * uK)));',
    '    return (g / max(1.0, uK - 1.0) - 0.5) * 1.45;',
    '  }',
    // The Fibonacci lattice, algoglyph's plate (kernels/graph/fibonacci-sphere.ts,
    // https://korczis.github.io/algoglyph/).
    '  if (k < 1.5) {',
    '    float y = 1.0 - (2.0 * i + 1.0) / uN; float r = sqrt(max(0.0, 1.0 - y * y));',
    '    float a = i * 2.39996323;',
    '    return vec3(cos(a) * r, y, sin(a) * r) * 0.98;',
    '  }',
    '  if (k < 2.5) {',
    '    float A = floor(sqrt(uN * 2.2)); float B = ceil(uN / A);',
    '    float a = mod(i, A) / A * TAU, b = floor(i / A) / B * TAU;',
    '    return vec3((0.78 + 0.3 * cos(b)) * cos(a), 0.3 * sin(b), (0.78 + 0.3 * cos(b)) * sin(a));',
    '  }',
    '  float W = ceil(sqrt(uN)); vec2 g = vec2(mod(i, W), floor(i / W)) / max(1.0, W - 1.0) - 0.5;',
    '  return vec3(g.x * 2.0, 0.2 * sin(length(g) * 10.0 - uClock * 2.4) + 0.1 * sin(g.x * 6.0 + uClock), g.y * 2.0);',
    '}',
    'void main() {',
    '  float i = position.x;',
    '  float t = smoothstep(0.0, 1.0, clamp(uMorph * 1.8 - fract(i * 0.618034) * 0.8, 0.0, 1.0));',
    '  vec3 p = mix(form(floor(uPrevVariant * 4.0), i), form(floor(uVariant * 4.0), i), t);',
    '  vT = clamp(0.75 * sin(i / uN * TAU * 2.0 + uClock * 0.35) + 0.45 * p.y, -1.0, 1.0);',
    '  float r = length(p);',
    // The snare's ripple moves a ball by less than its radius, and the kicks no longer swell the
    // formation: a lattice of lit balls swelling out and back on every kick swept light over the
    // field twice a kick, 3 flashes a second at 175 bpm (field-flash reading, 2026-12-01).
    '  p *= 1.0 + 0.06 * uSnap * sin(r * 7.0 - uClock * 3.0) * uMotion;',
    '  vec4 w = modelMatrix * vec4(p, 1.0);',
    '  w.y += uBounce;',
    '  float below = 0.0;',
    '  if (uMirror > 0.5) { below = w.y - uFloor; w.y = uFloor - below; }',
    '  vec4 mv = viewMatrix * w;',
    '  gl_Position = projectionMatrix * mv;',
    '  vSize = max(4.0, 2.0 * uR * projectionMatrix[1][1] * uRes.y * 0.5 / max(0.2, -mv.z));',
    '  gl_PointSize = vSize;',
    // A ball's glint swells and fades over four beats at its own phase (a slow shimmer, never a
    // switch): stepped on the sixteenths and lifted by the hats, the glints of every ball flashed
    // together at 4-4.5 a second (field-flash reading, 124 and 175 bpm, react 1; 2026-12-01).
    '  vLit = smoothstep(0.55, 1.0, 0.5 + 0.5 * sin(uBeats * TAU / 4.0 + hb(i * 1.31) * TAU));',
    '  vFade = uMirror > 0.5 ? 0.24 * exp(-below * 1.6) : 1.0;',
    '  vUv = vec2(0.0);',
    '}',
  ].join('\n');
  var VB_FS = [
    'varying float vT; varying float vLit; varying float vFade; varying float vSize;',
    'void main() {',
    '  vec2 q = gl_PointCoord * 2.0 - 1.0; q.y = -q.y;',
    '  float r2 = dot(q, q);',
    '  if (r2 > 1.0) discard;',
    '  vec3 n = vec3(q, sqrt(1.0 - r2));',
    '  vec3 L = normalize(vec3(-0.45, 0.6, 0.65));',
    '  float dif = max(dot(n, L), 0.0);',
    '  float sp = pow(max(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0), 26.0);',
    '  vec3 c = even(tone(vT)) * (0.06 + 0.9 * dif) + vec3(0.9) * sp * (0.55 + 0.4 * vLit * uFlash);',
    '  c += accentC() * pow(1.0 - n.z, 3.0) * 0.22;',
    // The outer pixel and a half fade to black: an edge that never stair-steps on the projector.
    '  c *= vFade * (1.0 - smoothstep(1.0 - 3.0 / vSize, 1.0, sqrt(r2)));',
    '  gl_FragColor = vec4(club(c, gl_FragCoord.xy / uRes), 1.0);',
    '}',
  ].join('\n');

  G.define('vectorballs', {
    palette: [0.3, K.COMPL],
    build: function (ctx) {
      var own = { uN: { value: 216 }, uK: { value: 6 }, uR: { value: 0.09 }, uBounce: { value: 0 }, uFloor: { value: -1.35 },
        uClock: { value: 0 } };
      var extra = { vertexShader: VB_VS, depthTest: true, depthWrite: true };
      var up = K.material(ctx, VB_FS, Object.assign({}, own, { uMirror: { value: 0 } }), extra);
      var down = K.material(ctx, VB_FS, Object.assign({}, own, { uMirror: { value: 1 } }), extra);
      var scene = new THREE.Scene();
      var cam = new THREE.PerspectiveCamera(42, ctx.w / ctx.h, 0.05, 40);
      var geo = null, balls = null, mirror = null, live = -1;
      var st = { punch: 0, y: 0, vy: 0, spin: 0, tilt: 0, heard: 0, clock: 0, bar: 0, barRaw: 0 };
      // k^3 balls (216 at density 1, 64 to 512), as large as they fit the cube lattice.
      function build(d) {
        var k = Math.round(clamp(6 * Math.cbrt(d), 4, 8)), n = k * k * k;
        if (geo) { scene.remove(balls); scene.remove(mirror); geo.dispose(); }
        var ids = new Float32Array(n * 3);
        for (var i = 0; i < n; i++) ids[i * 3] = i;
        geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(ids, 3));
        mirror = new THREE.Points(geo, down);
        balls = new THREE.Points(geo, up);
        mirror.frustumCulled = balls.frustumCulled = false;
        mirror.renderOrder = 0; balls.renderOrder = 1;
        scene.add(mirror); scene.add(balls);
        own.uN.value = n; own.uK.value = k; own.uR.value = 0.56 / k;
        live = d;
      }
      return {
        frame: function (an, s) {
          var m = s.m, p = s.params, h = step(an);
          if (Math.abs(p.density - live) > 0.05) build(p.density);
          // The kick on the first beat of four (the beat clock's) throws the formation up, gravity
          // brings it down onto the mirror, where it lands dead. A lit ball rising and falling past
          // a point flashes there twice: a throw on every kick read 4-4.5 flashes a second, on
          // every other kick 3 at 175 bpm (field-flash reading, react 1, 2026-12-01); one throw
          // in four beats is under 1.5 a second at 175 bpm. The throw lands within a beat (at 175
          // bpm and react 2 the kicks once caught it in the air, each throwing it higher).
          var beat = 60 / clamp(an.bpm || 120, 60, 200);
          var first = Math.floor(ctx.U.uBeats.value + 0.25) % 4 === 0;
          if (rise(st, m, p.react, an.t) && first) {
            var up = 1.3 * Math.min(1.5, p.react) * m.motion * (0.7 + 0.3 * m.punch);
            st.vy = Math.max(st.vy, Math.min(up, 15 * beat * 0.45));
          }
          st.vy -= 15 * h;
          st.y = Math.min(0.45, st.y + st.vy * h);
          if (st.y < 0) { st.y = 0; st.vy = 0; }
          own.uBounce.value = st.y;
          // Turned slowly, faster with the tempo and the speed up to a cap, as far as music is
          // heard, and a sway over four bars. A lit ball passing a point is a flash there: a
          // quarter turn a bar and a sway each bar (up to 1.7 rad/s at 124 bpm, balls 0.3-0.4 rad
          // apart) read 4-4.5 flashes a second (field-flash reading, react 1, 2026-12-01); at most
          // 0.22 + 0.17 rad/s, a ball passes a point at most 1.3 times a second.
          st.heard += (heard(m, p.react) - st.heard) * (1 - Math.exp(-h / 0.5));
          // A silence all but stills it.
          var pace = h * p.speed * rate(m, p.react);
          st.spin += Math.min(h * 0.22, pace * 0.2) * (0.03 + 0.97 * st.heard);
          st.tilt += pace * 0.23 * st.heard;
          // The wave and the colours drift as far as music is heard (still in a silence), at most a
          // unit a second whatever the speed and tempo: at speed 3 and 175 bpm the sheet's wave
          // travelled 1.7 times a second and read 2.5 concurrent flashes at 30 fps (2026-12-03).
          st.clock += Math.min(h, pace * (0.1 + 0.9 * st.heard));
          own.uClock.value = st.clock;
          var sway = 0.15 * st.heard * Math.min(1, p.react) * Math.sin(barPhase(st, an, h) * Math.PI / 2) * m.motion;
          balls.rotation.set(0.4 + 0.18 * Math.sin(st.tilt), st.spin + sway, 0.1 * Math.sin(st.spin * 0.5));
          mirror.rotation.copy(balls.rotation);
          var back = 1 / Math.pow(Math.min(1, ctx.w / ctx.h), 0.85);
          cam.position.set(m.pan * 1.5 * Math.min(1, p.react), 0.75, 4.1 * back);
          cam.lookAt(0, -0.25, 0);
          ctx.renderer.setRenderTarget(null);
          ctx.renderer.render(scene, cam);
        },
        resize: function (W, H) { cam.aspect = W / H; cam.updateProjectionMatrix(); },
        // The balls are made on the first frame: a mode left before it drew has none to dispose.
        dispose: function () { if (geo) geo.dispose(); up.dispose(); down.dispose(); },
      };
    },
  });

  // ---- mapping: projection-mapped cubes. --------------------------------------------------------
  //
  // A stack of nine cubes in a black void, as a projector maps an audiovisual stage set: every face
  // carries its own pattern (bars sweeping across it, a grid chased on the beat, a band scanning it
  // over the bar, a fill wiping in on its beat of six), every edge an outline of at least three
  // output pixels that brightens on the beat and the downbeat. Each section stacks the cubes anew
  // (a pyramid, a staircase, a twisted tower, a wall, a cluster), one cube after another. The
  // patterns' clocks run only while music is heard, so a silence rests.

  var CUBES = 9;
  // The stacks: [x, y (the cube's bottom), z, size, turn] for each cube.
  var STACKS = [
    [[-0.8, 0, 0, 0.75, 0], [0, 0, 0, 0.75, 0], [0.8, 0, 0, 0.75, 0], [-0.4, 0.75, 0, 0.75, 0], [0.4, 0.75, 0, 0.75, 0],
      [0, 1.5, 0, 0.75, 0], [-1.05, 0, 0.75, 0.35, 0.4], [0, 0, 0.8, 0.35, 0.8], [1.05, 0, 0.75, 0.35, 0.4]],
    [[-1.2, 0, 0, 0.6, 0], [-0.6, 0, 0, 0.6, 0], [-0.6, 0.6, 0, 0.6, 0], [0, 0, 0, 0.6, 0], [0, 0.6, 0, 0.6, 0],
      [0, 1.2, 0, 0.6, 0], [0.6, 0, 0, 0.6, 0], [0.6, 0.6, 0, 0.6, 0], [1.2, 0, 0, 0.6, 0]],
    [[0, 0, 0, 0.85, 0], [0, 0.85, 0, 0.7, 0.35], [0, 1.55, 0, 0.55, 0.7], [0, 2.1, 0, 0.4, 1.05], [-1.1, 0, 0.3, 0.5, 0.6],
      [1.1, 0, 0.3, 0.5, -0.6], [-1.1, 0.5, 0.3, 0.35, 0.2], [1.1, 0.5, 0.3, 0.35, -0.2], [0, 0, 0.95, 0.3, 0.785]],
    [[-0.7, 0, -0.1, 0.62, 0], [0, 0, 0.15, 0.62, 0], [0.7, 0, -0.05, 0.62, 0], [-0.7, 0.66, 0.1, 0.62, 0], [0, 0.66, -0.15, 0.62, 0],
      [0.7, 0.66, 0.2, 0.62, 0], [-0.7, 1.32, 0, 0.62, 0], [0, 1.32, 0.12, 0.62, 0], [0.7, 1.32, -0.1, 0.62, 0]],
    [[-0.3, 0, 0, 1.0, 0.785], [0.75, 0, 0.35, 0.6, 0.2], [0.75, 0.6, 0.35, 0.45, 0.5], [-0.3, 1.0, 0, 0.55, 0.3], [-1.15, 0, 0.4, 0.45, -0.3],
      [-1.15, 0.45, 0.4, 0.3, 0.2], [1.4, 0, -0.3, 0.4, 0.6], [0.2, 0, 1.05, 0.3, 0.1], [-0.3, 1.55, 0, 0.3, 0.785]],
  ];
  var MP_VS = [
    'attribute vec4 face;',
    'uniform vec4 uBox[9]; uniform vec4 uYaw[9];',
    'varying vec2 vF; varying vec3 vN; varying float vFace; varying float vCube; varying float vPat; varying float vSeed; varying float vFade; varying vec2 vUv;',
    'void main() {',
    '  int c = int(face.w + 0.5);',
    '  vec4 b = uBox[c]; vec4 q = uYaw[c];',
    '  float cs = cos(q.x), sn = sin(q.x);',
    '  vec3 p = position * b.w;',
    '  p = vec3(cs * p.x + sn * p.z, p.y + 0.5 * b.w, -sn * p.x + cs * p.z) + b.xyz;',
    '  float f = face.z; float ax = mod(f, 3.0); float sg = f < 3.0 ? 1.0 : -1.0;',
    '  vec3 n = ax < 0.5 ? vec3(sg, 0.0, 0.0) : ax < 1.5 ? vec3(0.0, sg, 0.0) : vec3(0.0, 0.0, sg);',
    '  vN = vec3(cs * n.x + sn * n.z, n.y, -sn * n.x + cs * n.z);',
    '  vF = face.xy; vFace = f; vCube = face.w;',
    // The face's pattern and its seed, this section's (uYaw.y) for this face.
    '  vPat = fract(sin((face.w * 6.0 + f) * 12.9898 + q.y * 78.233) * 43758.5453);',
    '  vSeed = fract(sin((face.w * 6.0 + f) * 39.3468 + q.y * 11.135) * 24634.6345);',
    '  vFade = q.z;',
    '  vUv = vec2(0.0);',
    '  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);',
    '}',
  ].join('\n');
  var MP_FS = [
    'uniform float uB, uSweep, uRelight, uScan, uLit;',
    'varying vec2 vF; varying vec3 vN; varying float vFace; varying float vCube; varying float vPat; varying float vSeed; varying float vFade;',
    // A band of width w (face units) around 0, its edges antialiased over a pixel and a half.
    'float band(float d, float w, float fw) { return 1.0 - smoothstep(w, w + fw * 1.5, abs(d)); }',
    'void main() {',
    '  vec2 f = vF;',
    '  float fw = max(max(fwidth(f.x), fwidth(f.y)), 1e-4);',
    '  float edge = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));',
    // The outline: three pixels at 1080p and as wide a share of the screen above it (pxw()'s
    // rule), whatever the cube's distance.
    '  float px = max(1.0, min(uRes.x, uRes.y) / 1080.0);',
    '  float outline = 1.0 - smoothstep(fw * 3.0 * px, fw * 4.5 * px, edge);',
    '  float k = floor(vPat * 4.0); float lit = 0.0;',
    '  float along = vSeed < 0.5 ? f.x : f.y;',
    '  if (k < 0.5) {',
    // Bars sweeping across the face, as many as the detail, each at least three pixels; a bar
    // passes a point at most 1.5 times a second (uSweep, capped in time).
    '    float n = floor(2.0 + 4.0 * uDetail);',
    '    float x = fract(along * n - uSweep * (vSeed < 0.25 || vSeed > 0.75 ? 1.0 : -1.0));',
    '    lit = band(x - 0.5, max(0.2, fw * n * 1.5), fw * n);',
    '  } else if (k < 1.5) {',
    // A grid of cells, a few of them lit, a new few every two beats and at most 1.25 times a
    // second at any tempo and speed (uRelight, capped in time), the gaps three pixels.
    '    float n = floor(2.0 + 2.5 * uDetail);',
    '    vec2 g = floor(f * n); vec2 r = fract(f * n);',
    '    float gap = fw * n * 3.0;',
    '    float cell = smoothstep(gap, gap + fw * n, min(min(r.x, 1.0 - r.x), min(r.y, 1.0 - r.y)));',
    '    float on = step(0.62, hash(g + vec2(vCube * 7.0 + vFace * 3.0, floor(uRelight) * 1.7)));',
    '    lit = cell * on * (0.75 + 0.25 * cos(fract(uRelight) * TAU));',
    '  } else if (k < 2.5) {',
    // A band scanning the face over the bar, at most once a second (uScan, capped in time),
    // wrapping round it (never a jump from edge to edge).
    '    float dd = fract(along - fract(uScan + vSeed) + 0.5) - 0.5;',
    '    lit = band(dd, max(0.06, fw * 3.0), fw * 2.0) + 0.35 * exp(-abs(dd) * 9.0);',
    '  } else {',
    // A fill wiping in over a third of its beat of twelve and fading out by the next, at 0.6 of
    // the pattern light: a wipe, never a cut; its light under the flash gain. Its beats (uB) run
    // at most 4 a second. Faces filling on their beat of six, at full light, read 2.5
    // concurrent flashes a second at 124 bpm and 44 fps in linear light (2026-12-02).
    '    float mine = mod(floor(uB) - floor(vSeed * 12.0), 12.0);',
    '    float ph = fract(uB);',
    '    lit = mine < 0.5 ? 0.6 * (1.0 - smoothstep(ph * 3.3 - 0.1, ph * 3.3, along)) * (1.0 - ph) * mix(0.4, 1.0, uFlash) : 0.0;',
    '  }',
    '  float t = fract(vCube * 0.37 + vFace * 0.11) * 2.0 - 1.0;',
    '  vec3 ink = even(tone(t));',
    '  float shade = 0.55 + 0.45 * max(dot(normalize(vN), normalize(vec3(-0.3, 0.7, 0.6))), 0.0);',
    // The solid is black (a projector's black is no light); its pattern, lit as a box, and its
    // outline draw it. The pattern fades through nothing while the cube takes the new section's.
    '  vec3 c = ink * lit * uLit * shade * vFade;',
    // The hats trace the edges (the light of a glint, under the flash gain).
    '  c += mix(ink, accentC(), 0.35) * outline * (0.3 + 0.35 * uLit + (0.5 * uPulse + 0.4 * uBarPulse + 0.5 * uShimmer) * uFlash);',
    '  gl_FragColor = vec4(club(c, gl_FragCoord.xy / uRes), 1.0);',
    '}',
  ].join('\n');

  G.define('mapping', {
    palette: [0.62, K.SPLIT],
    build: function (ctx) {
      var box = vec4s(CUBES), turn = vec4s(CUBES);
      var mat = K.material(ctx, MP_FS, { uBox: { value: box }, uYaw: { value: turn }, uB: { value: 0 },
        uSweep: { value: 0 }, uRelight: { value: 0 }, uScan: { value: 0 }, uLit: { value: 0 } }, { vertexShader: MP_VS, depthTest: true, depthWrite: true });
      // Nine unit cubes in one geometry, each vertex knowing its face's coordinates, face and cube.
      var pos = [], fc = [], idx = [];
      var axes = [[0, 1, 2], [1, 2, 0], [2, 0, 1]];
      for (var c = 0; c < CUBES; c++) {
        for (var f = 0; f < 6; f++) {
          var ax = axes[f % 3], sg = f < 3 ? 1 : -1, base = pos.length / 3;
          for (var v = 0; v < 4; v++) {
            var u = v === 1 || v === 2 ? 1 : 0, w = v >= 2 ? 1 : 0, p = [0, 0, 0];
            p[ax[0]] = 0.5 * sg; p[ax[1]] = u - 0.5; p[ax[2]] = w - 0.5;
            pos.push(p[0], p[1], p[2]);
            fc.push(u, w, f, c);
          }
          if (sg > 0) idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
          else idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
        }
      }
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
      geo.setAttribute('face', new THREE.BufferAttribute(new Float32Array(fc), 4));
      geo.setIndex(idx);
      var mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      var scene = new THREE.Scene();
      scene.add(mesh);
      var cam = new THREE.PerspectiveCamera(38, ctx.w / ctx.h, 0.05, 40);
      var st = { beats: 0, clock: -1, step: 0, heard: 0, section: -1, from: 0, to: 0, drift: 0, fill: 0, sweep: 0,
        relight: 0, scan: 0 };
      return {
        frame: function (an, s) {
          var m = s.m, p = s.params, h = step(an);
          if (an.section !== st.section) {
            st.section = an.section;
            st.from = Math.floor(m.prevVariant * STACKS.length); st.to = Math.floor(m.variant * STACKS.length);
          }
          // Each cube moves to the new stack in its turn, the bottom ones first; a kick swells the
          // stack a little (its light is the punch's: under the flash gain).
          var swell = 1 + 0.06 * m.punch * Math.min(1, p.react) * m.motion * (0.4 + 0.6 * m.flashGain);
          for (var i = 0; i < CUBES; i++) {
            var a = STACKS[st.from][i], b = STACKS[st.to][i];
            var k = clamp(m.morph * 1.7 - i * 0.08, 0, 1);
            k = k * k * (3 - 2 * k);
            box[i].set((a[0] + (b[0] - a[0]) * k) * swell, (a[1] + (b[1] - a[1]) * k) * swell, (a[2] + (b[2] - a[2]) * k) * swell,
              (a[3] + (b[3] - a[3]) * k) * swell);
            // Its faces take this section's patterns as it moves, never all at once, faded through
            // nothing around the switch.
            turn[i].set(a[4] + (b[4] - a[4]) * k, (k < 0.5 ? m.prevVariant : m.variant) * 17.0,
              smoothstep(0, 0.12, Math.abs(k - 0.5)), 0);
          }
          // The patterns' clock is the beat clock's (the fills are brought back to it after a jump, so
          // a chase steps on the beat), times the speed; at react 0 a resting 120 bpm.
          // How much music is heard sets the patterns' light, not their clock. The scan runs a face
          // per bar.
          var hears = heard(m, p.react);
          if (isFinite(hears)) st.heard += (hears - st.heard) * (1 - Math.exp(-h / 0.4));
          var rr = Math.min(1, p.react), r = rate(m, p.react);
          // The first frame takes the clock's own place in the beat, so whole steps fall on beats. A
          // clock that is no number (viz-gl.js adds the analysis's phase as it comes) is not read:
          // one NaN taken in would hold every pattern still for good.
          var now = isFinite(ctx.U.uBeats.value) ? ctx.U.uBeats.value : Math.max(0, st.clock);
          if (st.clock < 0) { st.clock = now; st.beats = st.fill = now % 1; }
          var db = now - st.clock;
          st.clock = now;
          // Where the fills should be: the clock's own moves, back ones too, whole beats aside.
          if (Math.abs(db) >= 1.5) db -= Math.round(db);
          var moved = (rr * db + (1 - rr) * h * 2) * p.speed, inc = Math.max(0, moved);
          // Each pattern's own clock follows the beats up to a cap in time, whatever the tempo
          // and the speed (0.25-3): at speed 3 and 175 bpm the beats run 8.75 a second, and the
          // grid relit 4.4 times a second and the bars swept a point as often. Fills step at
          // most 4 beats a second, bars pass a point at most 1.5 times, the grid relights at most
          // 1.25 times and the scan crosses a face at most once a second.
          var f = follow(st.fill, st.beats + moved, 4, h);
          st.fill = f.at; st.beats = f.want;
          st.sweep += Math.min(inc * 0.5, 1.5 * h);
          st.relight += Math.min(inc * 0.5, 1.25 * h);
          st.scan += Math.min(inc / 4, h);
          st.drift += h * r * p.speed * (0.05 + 0.95 * st.heard);
          mat.uniforms.uB.value = st.fill;
          mat.uniforms.uSweep.value = st.sweep;
          mat.uniforms.uRelight.value = st.relight;
          mat.uniforms.uScan.value = st.scan;
          mat.uniforms.uLit.value = st.heard * st.heard;
          // The step the fills are on, for the tests (a kick and a step coincide).
          if (Math.floor(st.fill) !== st.step) { st.step = Math.floor(st.fill); ctx.renderer.domElement.setAttribute('data-viz-step', String(st.step)); }
          // A projector stands still in front of the set: the camera drifts only a little, and
          // hardly at all in a silence.
          var back = 1 / Math.pow(Math.min(1, ctx.w / ctx.h), 0.85);
          var yaw = 0.42 + 0.12 * Math.sin(st.drift * 0.07) + m.pan * Math.min(1, p.react);
          cam.position.set(Math.sin(yaw) * 5.2 * back, 2.3, Math.cos(yaw) * 5.2 * back);
          cam.lookAt(0, 0.95, 0);
          ctx.renderer.setRenderTarget(null);
          ctx.renderer.render(scene, cam);
        },
        resize: function (W, H) { cam.aspect = W / H; cam.updateProjectionMatrix(); },
        dispose: function () { geo.dispose(); mat.dispose(); },
      };
    },
  });
})();
