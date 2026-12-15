// The visualiser: 25 pictures of what is playing, each an original homage to one Winamp-era
// visualisation, as one component that mounts in any element marked [data-visualizer] (the
// landing hero), behind every page while music plays, and full screen on request.
//
// The modes are one list, data/visualizer.json (embedded by templates/partials/visualizer.html as
// #viz-conf): each has an engine, p5 (static/js/viz-2d.js) or gl (three.js, static/js/viz-gl.js),
// a p5 fallback for a browser without WebGL 2, and the live controls (parameters) it offers. Both
// engines and their libraries load on demand, only when a mode of theirs is shown.
//
// The sound, where it comes from and what is heard in it, is static/js/viz-audio.js
// (window.SonicAudio); the controls always say which source is active. Nothing asks for a
// permission by itself: the reader presses "Follow the music" (a loopback input the browser
// already lists, else the microphone) or chooses a source in the settings. This tab or the screen
// is shared only when the reader picks it there, and it is said as analysis (ADR 0009).
//
// Fullscreen: SonicVisualizer.open() lays the picture over the page below the player (z 35,
// under the queue and panels at 40 and the bar at 50), with no chrome; it closes the queue and
// makes the page under it inert. Moving the pointer or pressing a key shows a small cluster for a
// few seconds; the modes, the live controls and the sources wait behind settings, a sheet whose
// height is bounded by the video and the bar, so it never covers the playing video. Cinema moves
// the video to fill the screen above the bar, the picture around it and its colour glowing at the
// video's edge, never over it (YouTube's terms forbid covering the player). Escape closes the
// topmost layer; the arrow keys change the mode; C toggles cinema; F asks the browser for real
// fullscreen; focus returns to the opener. Reduced motion: a calm mode, slowed, that never
// changes by itself.
//
// The reader's own video (files, a camera, a shared screen) is blended into the full screen's
// WebGL picture, and an opt-in overlay lays the picture over the player: static/js/viz-video.js
// (data/visualizer.json "video"); this file hands its layer() to the picture as s.video. Neither
// is ever in the URL: a link carries the picture, never a video or the overlay.
//
// The URL is the state (everything shareable): ?viz=<mode>, viz.<param>=<value> for every live
// control away from its default, viz.video=cinema; the player adds play=<track>&t=<seconds>
// (static/js/player.js). "Copy link" copies exactly that.
(function () {
  'use strict';
  /** An interface string whose key is composed from data (scripts/i18n.py derives the keys). */
  function composed(prefix, id) { var key = prefix + id; return window.Sonic.t(key); }
  var Sonic = window.Sonic;
  var body = document.body;
  var html = document.documentElement;
  var CONF = readConf();
  // A mode's own parameters ({name, min, max, step, default} among its "params", data/visualizer.json)
  // join the vocabulary under their name: the defaults, ranges, sliders, URL keys, saved values and
  // a WebGL mode's uniforms then treat them exactly as the vocabulary's.
  CONF.modes.forEach(function (m) {
    m.params = (m.params || []).map(function (p) {
      if (typeof p === 'string') return p;
      CONF.params[p.name] = { min: p.min, max: p.max, step: p.step, default: p.default, own: m.id };
      return p.name;
    });
  });
  // Photosensitivity (data/visualizer.json "safety"): the modes over WCAG 2.3.1's three flashes a
  // second are withheld - offered nowhere, and a link or saved choice naming one opens its safe
  // mode - and react is capped. The smoke test lifts both (window.__vizSafetyOff, set before the
  // page loads) to keep measuring the withheld modes; nothing a reader can do sets it.
  var SAFETY = /** @type {any} */ (window).__vizSafetyOff ? {} : CONF.safety || {};
  /** @type {Record<string, string>} */
  var WITHHELD = SAFETY.withheld || {};
  var MODES = CONF.modes.map(function (m) { return m.id; }).filter(function (id) { return !WITHHELD[id]; });
  /** @type {Record<string, {id: string, engine: string, group: string, params: string[], fallback?: string, pack?: string, needs?: string[], defaults?: Record<string, number>}>} */
  var BY = {};
  CONF.modes.forEach(function (m) { if (!WITHHELD[m.id]) BY[m.id] = m; });
  var PARAMS = CONF.params;
  // Every <name>_max of "safety" caps that parameter (react, density, a mode's own) for every way
  // in: sliders, the HUD's keys and randomise, sets and URL keys all clamp to PARAMS's range.
  Object.keys(SAFETY).forEach(function (key) {
    var k = key.slice(0, -4);
    if (key.slice(-4) === '_max' && PARAMS[k] && SAFETY[key] != null) PARAMS[k].max = Math.min(PARAMS[k].max, SAFETY[key]);
  });
  var CALM = CONF.calm;
  var STORE = 'sonic.visualizer';
  // A projector's output window (static/js/viz-projector.js): the picture alone.
  var OUTPUT = new URL(location.href).searchParams.get('viz.output') === '1';
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!MODES.length) return;

  function readConf() {
    var node = document.getElementById('viz-conf');
    try {
      return JSON.parse(node ? node.textContent || '' : '');
    } catch (e) {
      return { modes: [], params: {}, aliases: {}, calm: '', background: [], keys: {}, overlays: [] }; // untested: every built page embeds a valid #viz-conf (test_visualizer.py)
    }
  }
  /** A mode's id, an old id (?viz=tunnel) mapped to its successor, or null. A withheld mode, or
   *  an old id whose successor is withheld (?viz=warp, starlane), opens its safe mode. */
  function resolve(id) {
    if (!id) return null;
    var a = CONF.aliases[id] || id;
    var m = WITHHELD[a] || a;
    return BY[m] ? m : null;
  }

  // `device` is the audio input the reader chose last (SonicAudio's 'device'), '' for none: a
  // loopback device among them starts again by itself on a later visit (SonicAudio.resume).
  // `hud` is whether the operator's HUD shows (`hudOut` the same in a projector's output window,
  // which shares this origin's storage but never the operator's HUD); `overlays` the audience's
  // panels shown, `stash` the ones the overlays key hid.
  /** @returns {{mode: string, cycle: boolean, bg: boolean, cinema: boolean, device: string, params: Record<string, Record<string, number>>, hud: boolean, hudOut: boolean, overlays: string[], stash: string[]}} */
  function prefs() {
    try {
      var p = JSON.parse(localStorage.getItem(STORE) || '{}');
      return { mode: resolve(p.mode) || MODES[0], cycle: p.cycle !== false, bg: p.bg !== false,
        cinema: p.cinema === true, device: typeof p.device === 'string' ? p.device : '',
        params: p.params && typeof p.params === 'object' ? p.params : {},
        hud: p.hud === true, hudOut: p.hudOut === true, overlays: overlayList(p.overlays), stash: overlayList(p.stash) };
    } catch (e) {
      return { mode: MODES[0], cycle: true, bg: true, cinema: false, device: '', params: {}, hud: false, hudOut: false, overlays: [], stash: [] };
    }
  }
  /** The overlays of a list (an array or 'a,b'), known ids only, in the registry's order. */
  function overlayList(v) {
    var asked = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
    return (CONF.overlays || []).map(function (o) { return o.id; }).filter(function (id) { return asked.indexOf(id) >= 0; });
  }
  function savePrefs(p) {
    try { localStorage.setItem(STORE, JSON.stringify(p)); } catch (e) { /* private window */ }
  }

  /** Every parameter at the mode's default. */
  function defaults(mode) {
    var own = (BY[mode] && BY[mode].defaults) || {};
    /** @type {Record<string, number>} */
    var out = {};
    Object.keys(PARAMS).forEach(function (k) { out[k] = k in own ? own[k] : PARAMS[k].default; });
    return out;
  }
  function clampParam(k, v) {
    var d = PARAMS[k];
    if (!d || typeof v !== 'number' || !isFinite(v)) return null;
    return Math.min(d.max, Math.max(d.min, v));
  }
  /**
   * The mode's defaults, then the reader's saved values, then any overrides. A shared link passes
   * shared: its picture is the sender's (the defaults and the link's own controls), never mixed
   * with the reader's saved values (an independent review, 2026-11-22).
   */
  function paramsFor(mode, overrides, shared) {
    var out = defaults(mode);
    var saved = shared ? {} : prefs().params[mode] || {};
    [saved, overrides || {}].forEach(function (src) {
      Object.keys(src).forEach(function (k) {
        var v = clampParam(k, Number(src[k]));
        if (v !== null && BY[mode].params.indexOf(k) >= 0) out[k] = v;
      });
    });
    return out;
  }

  // ---- The sound (static/js/viz-audio.js). ------------------------------------------------------

  var SA = window.SonicAudio;
  var A = SA.features;
  var analyse = SA.analyse;
  function playing() { return html.getAttribute('data-player-state') === 'playing'; }

  // ---- Engines and sketches. ---------------------------------------------------------------------

  /** @type {Record<string, Promise<unknown> | null>} */
  var loaders = {};
  function load(attr) {
    if (!loaders[attr]) {
      var src = body.getAttribute(attr);
      var p = src ? Sonic.script(src) : Promise.reject(new Error('no ' + attr));
      p.catch(function () { loaders[attr] = null; });
      loaders[attr] = p;
    }
    return loaders[attr];
  }
  function loadEngine(engine) {
    return engine === 'gl'
      ? load('data-three').then(function () { return load('data-viz-gl'); })
      : load('data-p5').then(function () { return load('data-viz-2d'); });
  }
  // A mode's family file (its "pack": static/js/viz-<pack>.js, its URL in #viz-packs, rendered by
  // templates/partials/visualizer.html) loads after its engine, once, and only when one of its
  // modes is shown. A family that fails to load is drawn by each mode's p5 fallback.
  var PACKS = readPacks();
  /** @type {Record<string, Promise<unknown> | null>} */
  var packLoaders = {};
  /** @type {Record<string, boolean>} */
  var packFailed = {};
  /** @type {Record<string, boolean>} */
  var packReady = {};
  function readPacks() {
    var node = document.getElementById('viz-packs');
    try {
      return /** @type {Record<string, string>} */ (JSON.parse(node ? node.textContent || '{}' : '{}'));
    } catch (e) {
      return {}; // untested: every built page embeds a valid #viz-packs (test_visualizer.py)
    }
  }
  function loadMode(id) {
    var m = BY[id];
    var engine = loadEngine(m.engine);
    if (!m.pack) return engine;
    return engine.then(function () {
      var pack = m.pack;
      if (!packLoaders[pack]) {
        var p = PACKS[pack] ? Sonic.script(PACKS[pack]) : Promise.reject(new Error('no pack ' + pack));
        // A family that failed stays failed for this page: its modes draw their fallbacks.
        p.catch(function () { packFailed[pack] = true; });
        packLoaders[pack] = p;
      }
      return packLoaders[pack];
    });
  }
  // WebGL 2 is asked once, before three.js is downloaded for nothing.
  var glState = /** @type {boolean | null} */ (null);
  // Whether float or half-float targets can be rendered to: a mode declaring "needs": ["float"]
  // (signed simulation state: a fluid's velocity and pressure, particle positions) draws its p5
  // fallback without them, never a clamped, broken picture (the sim family's review, 2026-11-29).
  var floatState = false;
  function glOk() {
    if (glState === null) {
      try {
        var c = document.createElement('canvas');
        var g = /** @type {WebGL2RenderingContext | null} */ (c.getContext('webgl2'));
        glState = !!g;
        floatState = !!g && !!(g.getExtension('EXT_color_buffer_float') || g.getExtension('EXT_color_buffer_half_float'));
        var lose = g && g.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
      } catch (e) { glState = false; }
    }
    return glState;
  }
  /**
   * The mode that actually draws: a gl mode's p5 fallback where WebGL 2, its family or a capability
   * it declares ("needs" in data/visualizer.json) is missing.
   */
  function effective(mode) {
    var m = BY[mode];
    // glOk() first: it sets floatState, which read before it was false on the first call, so a
    // link or a saved choice opening on a mode that needs float drew its fallback (a review,
    // 2026-12-01).
    var gl = glOk();
    var lacks = (m.needs || []).some(function (n) { return n === 'float' && !floatState; });
    var broken = !gl || lacks || (!!m.pack && packFailed[m.pack]);
    // A fallback that is withheld (data/visualizer.json "safety") draws its safe mode instead.
    return m.engine === 'gl' && broken && m.fallback ? WITHHELD[m.fallback] || m.fallback : mode;
  }

  /**
   * A picture in an element. The returned handle changes the mode and its parameters and removes
   * the sketch. opt.modes: the modes the cycle walks (all by default); opt.slow: time runs at that
   * fraction (reduced motion); opt.onMode: told when the cycle changes the mode by itself;
   * opt.params: the first mode's parameters (a shared link's), else the reader's; opt.video: the
   * frame's video to blend (static/js/viz-video.js, read by a WebGL mode's blend pass as s.video).
   * @param {HTMLElement} el
   * @param {{mode: string, cycle: boolean, fps: number, density: number, modes?: string[], slow?: number, params?: Record<string, number>, onMode?: (m: string) => void, video?: () => SonicVizVideoLayer | null}} opt
   */
  function sketch(el, opt) {
    var ring = opt.modes && opt.modes.length ? opt.modes : MODES;
    var st = { mode: opt.mode, cycle: opt.cycle, started: performance.now(), visible: true, frames: 0,
      params: opt.params || paramsFor(opt.mode) };
    // The grammar's signals for this picture, with its own envelopes (static/js/viz-map.js).
    var mapper = window.SonicVizMap.create();
    // Its own reader of the analysis: its own step and its own beats.
    var who = SA.reader();
    /** @type {SonicVizScratch} */
    var scratch = { t: 0, params: st.params, m: mapper.map };
    /** @type {{engine: string, set: (id: string) => void, remove: () => void, resize: () => void, memory?: () => {textures: number, geometries: number, scale: number}} | null} */
    var runner = null;
    var pending = /** @type {object | null} */ (null);
    var gone = false;
    var cycling = false;
    // A change of mode fades in from black rather than cutting, whatever the engine.
    var veil = document.createElement('div');
    veil.className = 'pointer-events-none absolute inset-0 bg-black';
    veil.style.opacity = '0';
    veil.setAttribute('aria-hidden', 'true');
    el.appendChild(veil);
    function flash() {
      veil.style.transition = 'none';
      veil.style.opacity = '1';
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          veil.style.transition = 'opacity 600ms ease-out';
          veil.style.opacity = '0';
        });
      });
    }
    // A picture draws only while it is on screen.
    var seen = 'IntersectionObserver' in window ? new IntersectionObserver(function (entries) {
      st.visible = entries[entries.length - 1].isIntersecting;
    }) : null;
    if (seen) seen.observe(el);
    var size = el.clientWidth + 'x' + el.clientHeight;
    // Its size in CSS pixels, read on a resize only (the flash meter's grid follows it).
    var dims = [el.clientWidth || 1, el.clientHeight || 1];
    var sized = 'ResizeObserver' in window ? new ResizeObserver(function () {
      var now = el.clientWidth + 'x' + el.clientHeight;
      if (now === size) return;
      size = now;
      dims = [el.clientWidth || 1, el.clientHeight || 1];
      scratch = { t: scratch.t, params: st.params, m: mapper.map };
      if (runner) runner.resize();
    }) : null;
    if (sized) sized.observe(el);

    /** @type {Record<string, number>} */
    var held = {};
    /** One frame's bookkeeping, shared by both engines: null when nothing should be drawn. */
    function step() {
      if (gone || document.hidden || !st.visible) return null;
      var a = analyse(who);
      var age = (performance.now() - st.started) / 1000;
      if (st.cycle && age > 40 && !cycling) {
        cycling = true;
        var next = ring[(ring.indexOf(st.mode) + 1) % ring.length];
        // Not from inside the engine's own frame: the new mode may need the other engine.
        setTimeout(function () {
          cycling = false;
          if (gone) return;
          handle.mode(next);
          if (opt.onMode) opt.onMode(next);
        }, 0);
      }
      scratch.t = age * (opt.slow || 1);
      scratch.m = mapper.frame(a, st.params);
      scratch.video = opt.video ? opt.video() : null;
      // The flash governor holds back the react control the modes read, so every mode's own
      // reaction to the music (its waveform, its bars, its terrain) falls with the depth; react
      // 0 is each mode's calm picture. The controls themselves stay as the reader set them.
      var depth = mapper.depth();
      if (depth < 1) {
        for (var k in held) if (!(k in st.params)) delete held[k];
        Object.assign(held, st.params);
        held.react = st.params.react * depth;
        // And the pace: what still moves at react 0 (a cloud's turn, a tunnel's travel) moves
        // at half the speed, so bright structures sweep a field less often.
        if (typeof st.params.speed === 'number') {
          held.speed = st.params.speed * (0.5 + 0.5 * depth);
        }
      }
      scratch.params = depth < 1 ? held : st.params;
      st.frames += 1;
      el.setAttribute('data-visualizer-frame', String(st.frames));
      return mapper.picture(a);
    }

    // The flash meter's eye on a p5 picture (static/js/viz-map.js eye()): at the start of the
    // next frame (its last frame still on the canvas) the canvas is uploaded whole into a WebGL 2
    // context of the eye's own, which shrinks it to the meter's grid in linear light and reads it
    // back without stalling. The context is made on the first p5 frame (a GPU mode never needs
    // it) and given back with the stage: a page holds few WebGL contexts. Where there is no
    // WebGL 2 (a GPU mode's p5 fallback stands in, a blocklisted GPU), the eye's pass cannot be
    // built, or the eye cannot see (its context lost, a canvas past its texture limits), the
    // canvas is read whole on the CPU instead, at its own pixels, each made linear before a cell
    // is averaged (meter.feedImage): shrunk 4-8x by a 2D drawImage first, it was averaged in
    // encoded bytes and undercounted sparse light (a review, 2026-12-01).
    var glEye = /** @type {{gl: WebGL2RenderingContext, eye: any} | null | undefined} */ (undefined);
    function eyeOf() {
      if (glEye !== undefined) return glEye;
      var c = document.createElement('canvas');
      var gl = /** @type {WebGL2RenderingContext | null} */ (
        c.getContext('webgl2', { alpha: false, antialias: false, depth: false }));
      var e = gl && window.SonicVizMap.eye(gl);
      glEye = gl && e ? { gl: gl, eye: e } : null;
      // A lost context takes the eye's objects with it: the CPU reads from then on.
      c.addEventListener('webglcontextlost', function () { glEye = null; });
      return glEye;
    }
    var whole = document.createElement('canvas'), cpuAt = 0;
    var wg = /** @type {CanvasRenderingContext2D} */ (
      whole.getContext('2d', { willReadFrequently: true }));
    /** @param {HTMLCanvasElement} src */
    function look2d(src) {
      var t0 = performance.now();
      mapper.meter.layout(dims[0], dims[1]);
      var ge = eyeOf();
      if (ge && ge.eye.look(mapper.meter, function (/** @type {WebGL2RenderingContext} */ gg,
        /** @type {WebGLTexture} */ tex) {
        gg.bindTexture(gg.TEXTURE_2D, tex);
        gg.texSubImage2D(gg.TEXTURE_2D, 0, 0, 0, gg.RGBA, gg.UNSIGNED_BYTE, src);
      }, src.width, src.height)) return;
      if (ge) { ge.eye.drop(); glEye = null; }
      var W = src.width, H = src.height;
      if (whole.width !== W || whole.height !== H) { whole.width = W; whole.height = H; }
      wg.globalCompositeOperation = 'copy';
      wg.drawImage(src, 0, 0);
      // A canvas that cannot be read (tainted, too large) feeds nothing: the meter goes blind
      // and the governor cuts the picture, rather than the frame loop stopping on a throw.
      var px;
      try { px = wg.getImageData(0, 0, W, H).data; } catch (e) { return; }
      // The read comes after the governor has run on this frame: the frame's own length is its
      // lateness, so a slow frame is not read as blind.
      if (cpuAt) mapper.meter.late(t0 / 1000, cpuAt);
      cpuAt = t0 / 1000;
      mapper.meter.feedImage(px, cpuAt, W, H);
      mapper.meter.cost(performance.now() - t0);
    }

    // The flash governor's output gain on a p5 picture (static/js/viz-map.js): black over the
    // frame drawn. A mode that draws on its last frame (trails, feedback) would darken it again
    // every frame, so the next frame first takes the dimming back off (the canvas added to itself,
    // 1/gain over all); flux went black under a gain of 0.41 without it.
    var dimmed = 1, lift = /** @type {HTMLCanvasElement | null} */ (null);
    /** @param {any} p @param {number} gain */
    function dim(p, gain) {
      dimmed = gain;
      if (gain >= 0.999) return;
      var g = p.drawingContext;
      g.save();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;
      g.fillStyle = 'rgba(0,0,0,' + (1 - gain).toFixed(4) + ')';
      g.fillRect(0, 0, p.canvas.width, p.canvas.height);
      g.restore();
    }
    /** @param {any} p */
    function undim(p) {
      if (dimmed >= 0.999) return;
      var c = p.canvas;
      if (!lift || lift.width !== c.width || lift.height !== c.height) {
        lift = document.createElement('canvas');
        lift.width = c.width;
        lift.height = c.height;
      }
      var lg = /** @type {CanvasRenderingContext2D} */ (lift.getContext('2d'));
      lg.globalCompositeOperation = 'copy';
      lg.drawImage(c, 0, 0);
      var g = p.drawingContext;
      g.save();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'lighter';
      for (var more = 1 / dimmed - 1; more > 1e-3; more -= 1) {
        g.globalAlpha = Math.min(1, more);
        g.drawImage(lift, 0, 0);
      }
      g.restore();
      dimmed = 1;
    }

    function p5Runner(id) {
      var cur = id;
      var P5 = window.p5;
      var inst = new P5(function (p) {
        p.setup = function () {
          var c = p.createCanvas(el.clientWidth || 1, el.clientHeight || 1);
          c.elt.setAttribute('aria-hidden', 'true');
          c.elt.classList.add('block', 'h-full', 'w-full');
          p.pixelDensity(opt.density);
          p.colorMode(p.HSB, 360, 100, 100, 1);
          p.frameRate(opt.fps);
          p.background(0);
        };
        p.draw = function () {
          var a = step();
          var draw = window.SonicViz2D && window.SonicViz2D[cur];
          if (a && draw) {
            look2d(p.canvas);
            undim(p);
            draw(p, a, scratch);
            dim(p, scratch.m.gain);
          }
        };
      }, el);
      return {
        engine: 'p5',
        set: function (next) { cur = next; if (inst.background) inst.background(0); },
        remove: function () { inst.remove(); },
        resize: function () {
          if (!inst.resizeCanvas) return;
          inst.resizeCanvas(el.clientWidth || 1, el.clientHeight || 1);
          inst.background(0);
        },
      };
    }

    function glRunner(id) {
      var h = window.SonicVizGL && window.SonicVizGL.mount(el, { density: opt.density, fps: opt.fps });
      if (!h) return null;
      h.set(id);
      var raf = 0;
      var last = 0;
      var gap = 1000 / opt.fps - 2;
      function loop(now) {
        raf = requestAnimationFrame(loop);
        if (now - last < gap) return;
        last = now;
        var a = step();
        if (a) {
          mapper.meter.layout(dims[0], dims[1]);
          h.look(mapper.meter);
          h.frame(a, scratch);
        }
      }
      raf = requestAnimationFrame(loop);
      return {
        engine: 'gl',
        memory: function () { return h.memory(); },
        set: function (next) { h.set(next); },
        remove: function () { cancelAnimationFrame(raf); h.remove(); },
        resize: function () { h.resize(); },
      };
    }

    function mount() {
      var id = effective(st.mode);
      var pack = BY[id].pack;
      var engine = BY[id].engine;
      el.setAttribute('data-visualizer-engine', engine);
      el.toggleAttribute('data-visualizer-fallback', id !== st.mode);
      // The same engine draws on at once, unless the mode's family is still to load: then the last
      // picture goes on until it has (a mode change never shows an empty screen while it loads).
      if (runner && runner.engine === engine && (!pack || packReady[pack])) {
        pending = null;
        runner.set(id);
        return;
      }
      if (runner && runner.engine !== engine) { runner.remove(); runner = null; }
      var token = {};
      pending = token;
      loadMode(id).then(function () {
        if (gone || pending !== token) return;
        pending = null;
        if (pack) packReady[pack] = true;
        if (runner) { runner.set(id); return; }
        var made = engine === 'gl' ? glRunner(id) : p5Runner(id);
        if (!made) { glState = false; mount(); return; } // a context the probe allowed was refused
        runner = made;
        el.appendChild(veil); // above the new canvas
      }).catch(function () {
        if (gone || pending !== token) return;
        // A family that failed draws its fallback (effective()); otherwise WebGL itself failed.
        if (engine === 'gl' && !(pack && packFailed[pack])) glState = false;
        if (engine === 'gl' && effective(st.mode) !== id) { mount(); return; }
        el.setAttribute('data-visualizer-error', engine);
      });
    }

    var handle = {
      /**
       * Show a mode: with the reader's parameters, or `opt.params` (a cue's, a shared link's);
       * `opt.still` changes it without the veil's flash (a transition that has darkened already).
       * @param {string} m @param {{params?: Record<string, number>, still?: boolean}=} opt
       */
      mode: function (m, opt) {
        var id = resolve(m);
        if (!id) return;
        st.mode = id;
        st.started = performance.now();
        st.params = opt && opt.params ? Object.assign({}, opt.params) : paramsFor(id);
        scratch = { t: 0, params: st.params, m: mapper.map };
        // The new picture is metered afresh (the switch is no flash of the music's), and the
        // governor holds it only for its own flashes.
        mapper.restart();
        el.setAttribute('data-visualizer-mode', id);
        if (!(opt && opt.still)) flash();
        mount();
      },
      /** The veil to an opacity over ms milliseconds (a transition through black). */
      fade: function (to, ms) {
        veil.style.transition = 'opacity ' + Math.max(0, ms) + 'ms linear';
        veil.style.opacity = String(to);
      },
      el: el,
      get: function () { return st.mode; },
      shown: function () { return effective(st.mode); },
      cycle: function (on) { st.cycle = on; st.started = performance.now(); },
      params: function () { return st.params; },
      map: function () { return mapper.map; },
      /** The flash meter's reading and the governor's depth; reset forgets the peaks. */
      flashes: function (/** @type {boolean | undefined} */ reset) {
        var r = Object.assign({ depth: mapper.depth(), blind: mapper.blind(),
          waryBlind: mapper.waryBlind() }, mapper.meter.reading);
        if (reset) mapper.meter.reset();
        return r;
      },
      /** The flash meter itself (a test feeds it a flashing picture). */
      meter: function () { return mapper.meter; },
      /** The canvas of a p5 picture's own eye (WebGL 2), null where it reads on the CPU. */
      eye: function () { return glEye ? /** @type {HTMLCanvasElement} */ (glEye.gl.canvas) : null; },
      /** The WebGL renderer's GPU holdings, or null for a p5 picture. */
      memory: function () { return runner && runner.memory ? runner.memory() : null; },
      /** @param {string} k @param {number} v */
      param: function (k, v) { var c = clampParam(k, v); if (c !== null) st.params[k] = c; },
      canvas: function () { return /** @type {HTMLCanvasElement | null} */ (el.querySelector('canvas')); },
      remove: function () {
        gone = true;
        if (seen) seen.disconnect();
        if (sized) sized.disconnect();
        if (runner) runner.remove();
        runner = null;
        if (glEye) {
          glEye.eye.drop();
          var lose = glEye.gl.getExtension('WEBGL_lose_context');
          if (lose) lose.loseContext();
          glEye = null;
        }
        veil.remove();
      },
    };
    el.setAttribute('data-visualizer-mode', st.mode);
    mount();
    return handle;
  }

  // ---- Fullscreen. ------------------------------------------------------------------------------

  var full = null;
  var hideTimer = 0;
  var opener = null;
  var cinema = false;

  function shell() { return document.getElementById('visualizer-full'); }
  function settings() { return document.getElementById('visualizer-settings'); }
  function isOpen() { var s = shell(); return !!s && !s.hidden; }
  // The names are composed from data/visualizer.json (scripts/i18n.py derives viz.mode.<id>).
  function label(mode) { var key = 'viz.mode.' + mode; return Sonic.t(key); }

  function showControls() {
    var s = shell();
    if (!s) return;
    s.setAttribute('data-controls', 'shown');
    clearTimeout(hideTimer);
    // They stay while the settings are open, while focus is on one of them, and while the pointer
    // rests on one: a reader holding the pointer on a button for a few seconds saw it fade and stop
    // taking clicks (a slow CI runner's click met the same, 2026-11-25). Focus holds them only when
    // the keyboard put it there (:focus-visible): a button clicked with the mouse keeps focus, and
    // held the toolbar on screen for good once the pointer had gone back to the picture.
    var fade = function () {
      var panel = settings();
      var f = document.activeElement;
      var keyed = !!f && f !== s && s.contains(f) && f.matches(':focus-visible');
      var busy = (panel && !panel.hidden) || keyed || !!s.querySelector('[data-viz-cluster]:hover');
      if (busy) hideTimer = window.setTimeout(fade, 2600);
      else s.setAttribute('data-controls', 'hidden');
    };
    hideTimer = window.setTimeout(fade, 2600);
  }

  // The visualiser's keys in the URL; every other component's keys (the player's play and t, the
  // explorer's filters) are kept. A slider moving writes at most four times a second.
  var urlTimer = 0;
  function setUrl() {
    clearTimeout(urlTimer);
    urlTimer = 0;
    var u = new URL(location.href);
    Array.from(u.searchParams.keys()).forEach(function (k) {
      // viz.output and viz.session mark a projector's output window (static/js/viz-projector.js):
      // they stay, so that a reload of it still follows its controller.
      if ((k === 'viz' || k.indexOf('viz.') === 0) && k !== 'viz.output' && k !== 'viz.session') u.searchParams.delete(k);
    });
    if (full && isOpen()) {
      var m = full.get();
      u.searchParams.set('viz', m);
      var p = full.params();
      var d = defaults(m);
      BY[m].params.forEach(function (k) {
        if (Math.abs(p[k] - d[k]) > 1e-9) u.searchParams.set('viz.' + k, String(+p[k].toFixed(3)));
      });
      if (cinema) u.searchParams.set('viz.video', 'cinema');
      if (overlays.length) u.searchParams.set('viz.overlay', overlays.join(','));
      if (show) u.searchParams.set('viz.set', show.set.id);
    }
    var next = u.pathname + u.search + u.hash;
    if (next !== location.pathname + location.search + location.hash) {
      history.replaceState(history.state, '', next);
    }
    stateListeners.forEach(function (fn) { fn(); });
  }
  // Told whenever the picture's state changes (its mode, live controls, opening and closing):
  // the projector's output follows it.
  /** @type {(() => void)[]} */
  var stateListeners = [];
  function setUrlSoon() { if (!urlTimer) urlTimer = window.setTimeout(setUrl, 250); }

  /** Say something to assistive technology (and, when it matters, in the player's toast). */
  function say(text, toast) {
    var s = shell();
    var live = s && s.querySelector('[data-viz-live]');
    if (live) live.textContent = text;
    var bar = document.getElementById('player');
    if (toast && window.SonicPlayer && window.SonicPlayer.notify && bar && !bar.hidden) {
      window.SonicPlayer.notify(text);
    }
  }

  /** The page under the picture is out of reach while it is open; the player stays usable. */
  function setInert(on) {
    ['shell', 'main-content'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.toggleAttribute('inert', on);
    });
    var nav = document.querySelector('body > nav, nav[aria-label]');
    if (nav) nav.toggleAttribute('inert', on);
  }

  // Cinema: the video panel fills the screen above the bar (styles/app.css), the picture around
  // it, and the picture's colour glows at the video's edge, pulsing with the kick.
  var glowRaf = 0;
  var glowAt = 0;
  function applyCinema() {
    var on = isOpen() && cinema;
    if (on) html.setAttribute('data-viz-video', 'cinema'); else html.removeAttribute('data-viz-video');
    var s = shell();
    if (s) {
      var b = s.querySelector('[data-viz-cinema]');
      if (b) b.setAttribute('aria-pressed', String(cinema));
      var sw = /** @type {HTMLInputElement | null} */ (s.querySelector('[data-viz-cinema-switch]'));
      if (sw) sw.checked = cinema;
    }
    cancelAnimationFrame(glowRaf);
    var panelEl = document.getElementById('player-panel');
    if (on) glowRaf = requestAnimationFrame(glow);
    else if (panelEl) { panelEl.style.removeProperty('--viz-glow'); panelEl.style.removeProperty('--viz-kick'); }
    if (window.SonicPlayer && window.SonicPlayer.placeToast) window.SonicPlayer.placeToast();
    requestAnimationFrame(function () { requestAnimationFrame(layoutSettings); });
  }
  function glow(now) {
    glowRaf = requestAnimationFrame(glow);
    var target = document.getElementById('player-panel');
    if (!target) return;
    // The kick's pulse is light, as the picture's own kick light is: the flash governor's share
    // (none under reduced motion or while it cuts) and its output gain hold both alike, and with
    // no picture to govern it there is no pulse (fail closed; plan issue I0001).
    var m = full ? full.map() : null;
    target.style.setProperty('--viz-kick', (m ? A.kick * m.flashGain * m.gain : 0).toFixed(2));
    if (now - glowAt < 125 || !full) return;
    glowAt = now;
    // The picture's palette, as every mode builds it (static/js/viz-map.js: the key's hue turned
    // by the hue control, its saturation and lightness): nothing is read back from the picture,
    // which for a WebGL frame stalls the GPU and for a 2D one copies the whole canvas back
    // (a review, 2026-11-23).
    var m = full.map();
    target.style.setProperty('--viz-glow', 'hsl(' + Math.round(m.hue * 360) + ' ' + Math.round(45 + 45 * m.sat) + '% '
      + Math.round(48 + 22 * m.light) + '% / 0.55)');
  }
  function setCinema(on, quiet) {
    cinema = on;
    var p = prefs();
    p.cinema = on;
    savePrefs(p);
    applyCinema();
    setUrl();
    if (!quiet) say(on ? Sonic.t('viz.cinema_on') : Sonic.t('viz.cinema_off'), false);
  }

  /** @param {string=} mode @param {{params?: Record<string, number>, cinema?: boolean}=} shared */
  function open(mode, shared) {
    var s = shell();
    if (!s) return;
    var p = prefs();
    var explicit = resolve(mode || '');
    // Reduced motion: a calm mode, slowed, that never changes by itself; a shared link's mode too
    // gives way to it (the reader can still choose any mode in the settings).
    var m = reduced && shared ? CALM : explicit || (reduced ? CALM : p.mode);
    if (!isOpen()) opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // The queue would lie over the controls; the video panel stays where it is.
    if (window.SonicPlayer && window.SonicPlayer.queue) window.SonicPlayer.queue(false);
    s.hidden = false;
    html.setAttribute('data-visualizer', 'open');
    setInert(true);
    cinema = shared && typeof shared.cinema === 'boolean' ? shared.cinema : p.cinema;
    var stage = /** @type {HTMLElement} */ (s.querySelector('[data-visualizer-stage]'));
    if (full) full.mode(m);
    else {
      full = sketch(stage, {
        mode: m, cycle: p.cycle && !reduced, fps: reduced ? 24 : 60, slow: reduced ? 0.3 : 1,
        density: Math.min(1.5, window.devicePixelRatio || 1),
        params: shared && shared.params ? paramsFor(m, shared.params, true) : undefined,
        onMode: function (next) { setUrl(); syncControls(); announceMode(next); },
        // The reader's own video, blended into the full screen's picture only.
        video: function () { return window.SonicVizVideo ? window.SonicVizVideo.layer(true) : null; },
      });
    }
    applyCinema();
    if (hudOn) setHud(true);
    if (overlays.length) setOverlays(overlays, true);
    syncControls();
    setUrl();
    s.focus();
    showControls();
    syncBackground();
  }

  function announceMode(mode) { say(Sonic.t('viz.status_mode', { name: label(mode) }), false); }

  function close() {
    var s = shell();
    if (!s || s.hidden) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
    stopShow(true);
    // A transition under way goes with the picture: a fade's timers, a blend's incoming source.
    stopFade();
    dropIncoming();
    transitioning = false;
    held.forEach(function (h) { h.remove(); });
    held = [];
    // A picture that fails to tear down still closes: the page is never left inert under it.
    var gone = full;
    full = null;
    try { if (gone) gone.remove(); } catch (e) { console.error('visualizer: close', e); }
    var panel = settings();
    if (panel) panel.hidden = true;
    html.removeAttribute('data-viz-settings');
    s.hidden = true;
    html.removeAttribute('data-visualizer');
    setInert(false);
    applyCinema();
    setUrl();
    syncBackground();
    // Focus returns to what opened it; opened from the queue (which it closed), to the queue's
    // button; otherwise to the nav's opener.
    var back = opener && document.contains(opener) ? opener : null;
    if (back && back.closest('#player-queue')) back = document.querySelector('[data-player-queue]');
    if (!back || back.offsetParent === null) back = document.querySelector('nav [data-visualizer-open]');
    opener = null;
    if (back instanceof HTMLElement) back.focus();
  }

  function choose(m) {
    var id = resolve(m);
    if (!full || !id) return;
    full.mode(id);
    var p = prefs();
    p.mode = id;
    savePrefs(p);
    setUrl();
    syncControls();
    announceMode(id);
  }
  function step(by) {
    if (full) choose(MODES[(MODES.indexOf(full.get()) + by + MODES.length) % MODES.length]);
  }

  // The settings sheet ends above the video when they share a column, and above the bar: it
  // never covers the playing video (measured, as the toast is: the video's box depends on the
  // screen, cinema and what is open).
  function layoutSettings() {
    var panel = settings();
    if (!panel || panel.hidden) return;
    panel.style.maxHeight = '';
    var box = panel.getBoundingClientRect();
    var limit = window.innerHeight;
    var bar = document.getElementById('player');
    if (bar && !bar.hidden) limit = Math.min(limit, bar.getBoundingClientRect().top);
    var video = document.getElementById('player-panel');
    if (video && !video.hidden) {
      var v = (video.firstElementChild || video).getBoundingClientRect();
      if (v.width && v.left < box.right && v.right > box.left && v.bottom > box.top) limit = Math.min(limit, v.top);
    }
    panel.style.maxHeight = Math.max(96, limit - box.top - 8) + 'px';
  }

  function toggleSettings(show) {
    var s = shell();
    var panel = settings();
    if (!s || !panel) return;
    var on = show === undefined ? panel.hidden : show;
    panel.hidden = !on;
    if (on) html.setAttribute('data-viz-settings', 'open'); else html.removeAttribute('data-viz-settings');
    // A toast showing keeps off the sheet (static/js/player.js placeToast), and comes back when it closes.
    if (window.SonicPlayer && window.SonicPlayer.placeToast) requestAnimationFrame(window.SonicPlayer.placeToast);
    var btn = s.querySelector('[data-viz-settings]');
    if (btn) btn.setAttribute('aria-expanded', String(on));
    if (on) {
      refreshDevices();
      // Cinema makes room for the sheet beside the video on a wide screen (styles/app.css).
      layoutSettings();
      requestAnimationFrame(function () { requestAnimationFrame(layoutSettings); });
      var checked = /** @type {HTMLElement | null} */ (panel.querySelector('[data-viz-mode][aria-checked="true"]'));
      if (checked) checked.focus();
    } else if (btn instanceof HTMLElement) btn.focus();
    showControls();
  }

  // The controls reflect the state; the strings are interface keys (data/i18n).
  function syncControls() {
    var s = shell();
    if (!s) return;
    var mode = full ? full.get() : prefs().mode;
    var name = s.querySelector('[data-viz-name]');
    if (name) {
      name.setAttribute('data-i18n', 'viz.mode.' + mode);
      var text = label(mode);
      if (text !== 'viz.mode.' + mode) name.textContent = text;
    }
    s.querySelectorAll('[data-viz-mode]').forEach(function (b) {
      b.setAttribute('aria-checked', String(b.getAttribute('data-viz-mode') === mode));
    });
    // The radio pattern: one tab stop per group, the checked radio (the first when none is).
    s.querySelectorAll('[role=radiogroup]').forEach(function (g) {
      var radios = shownRadios(g);
      var on = radios.filter(function (r) { return r.getAttribute('aria-checked') === 'true'; })[0] || radios[0];
      radios.forEach(function (r) { r.setAttribute('tabindex', r === on ? '0' : '-1'); });
    });
    s.querySelectorAll('[data-viz-source]').forEach(function (b) {
      var kind = b.getAttribute('data-viz-source');
      if (kind === 'connect') /** @type {HTMLElement} */ (b).hidden = SA.source() !== 'clock';
      else b.setAttribute('aria-checked', String(kind === SA.source()));
      if (kind === 'system') /** @type {HTMLElement} */ (b).hidden = !SA.canShare();
    });
    var heard = SA.device();
    s.querySelectorAll('[data-viz-device]').forEach(function (b) {
      b.setAttribute('aria-checked', String(SA.source() === 'device' && !!heard && b.getAttribute('data-viz-device') === heard.id));
    });
    // The live controls of this mode, in its order; the others wait hidden.
    var box = s.querySelector('[data-viz-params]');
    var values = full ? full.params() : paramsFor(mode);
    if (box) {
      s.querySelectorAll('[data-viz-param-row]').forEach(function (row) {
        /** @type {HTMLElement} */ (row).hidden = BY[mode].params.indexOf(row.getAttribute('data-viz-param-row')) < 0;
      });
      BY[mode].params.forEach(function (k) {
        var row = box.querySelector('[data-viz-param-row="' + k + '"]');
        if (!row) return;
        if (box.lastElementChild !== row) box.appendChild(row);
        var input = /** @type {HTMLInputElement} */ (row.querySelector('input'));
        if (document.activeElement !== input) input.value = String(values[k]);
        var out = row.querySelector('output');
        if (out) out.textContent = String(+values[k].toFixed(2));
      });
    }
    // Projecting: an output window on a second screen, or bare on this one (viz-projector.js).
    var proj = s.querySelector('[data-viz-project]');
    if (proj) proj.setAttribute('aria-pressed', String(html.hasAttribute('data-viz-projecting') || html.hasAttribute('data-viz-bare')));
    var fb = /** @type {HTMLElement | null} */ (s.querySelector('[data-viz-fallback]'));
    if (fb) fb.hidden = !full || full.shown() === mode;
    var cyc = /** @type {HTMLInputElement | null} */ (s.querySelector('[data-viz-cycle]'));
    if (cyc) cyc.checked = prefs().cycle && !reduced;
    var bgSwitch = /** @type {HTMLInputElement | null} */ (s.querySelector('[data-viz-bg]'));
    if (bgSwitch) { bgSwitch.checked = prefs().bg && !reduced; bgSwitch.disabled = reduced; }
    var status = s.querySelector('[data-viz-status]');
    if (status) {
      // The status names the source and the input heard. data-i18n (with data-i18n-vars) lets
      // i18n.js translate it again when the bundle arrives or the language changes.
      var src = SA.source();
      var called = heard ? deviceLabel(heard.id) || heard.label : '';
      var vars = { device: called };
      var pick = src === 'tab' ? ['viz.status_tab', Sonic.t('viz.status_tab')]
        : src === 'system' ? ['viz.status_system', Sonic.t('viz.status_system')]
          : src === 'device' ? ['viz.status_device', Sonic.t('viz.status_device', vars)]
            : src === 'mic' && called ? ['viz.status_mic_named', Sonic.t('viz.status_mic_named', vars)]
              : src === 'mic' ? ['viz.status_mic', Sonic.t('viz.status_mic')] : ['viz.status_clock', Sonic.t('viz.status_clock')];
      var key = pick[0];
      var said = pick[1];
      status.setAttribute('data-i18n', key);
      status.setAttribute('data-i18n-vars', JSON.stringify(vars));
      if (said !== key) status.textContent = said;
    }
    syncTempo();
  }
  // The audio inputs, as the browser last listed them (SonicAudio.devices: empty until the reader
  // has allowed one), rendered as chips; refreshed when the sheet opens, the source changes or a
  // device comes or goes. Reading the list never asks for anything.
  /** @type {SonicAudioDevice[]} */
  var inputs = [];
  var PHONE = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  /** A radio group's radios that are shown (a hidden one, such as "the whole computer" where it
   *  cannot be shared, takes no stop and the arrows pass it). @param {Element} g */
  function shownRadios(g) {
    return Array.prototype.filter.call(g.querySelectorAll('[role=radio]'), function (r) { return !r.hidden; });
  }
  function deviceLabel(id) {
    var d = inputs.filter(function (x) { return x.id === id; })[0];
    return d ? d.label : '';
  }
  function refreshDevices() {
    return SA.devices().then(function (list) {
      inputs = list;
      renderDevices();
      syncControls();
    });
  }
  function renderDevices() {
    var s = shell();
    var box = /** @type {HTMLElement | null} */ (s && s.querySelector('[data-viz-devices-box]'));
    var group = s && s.querySelector('[data-viz-devices]');
    var chip = /** @type {HTMLTemplateElement | null} */ (s && s.querySelector('template[data-viz-device-chip]'));
    var hint = /** @type {HTMLElement | null} */ (s && s.querySelector('[data-viz-loopback-hint]'));
    if (!box || !group || !chip || !hint) return;
    var loopback = inputs.some(function (d) { return d.loopback; });
    // A lone plain microphone is already "Listen with the microphone": the group shows when it
    // offers more (a loopback, or a choice of inputs). A phone cannot install a loopback, so the
    // hint to install one is for computers only.
    box.hidden = !(loopback || inputs.length > 1);
    hint.hidden = loopback || PHONE;
    var focused = document.activeElement && group.contains(document.activeElement)
      ? document.activeElement.getAttribute('data-viz-device') : null;
    group.textContent = '';
    inputs.forEach(function (d) {
      var b = /** @type {HTMLElement} */ (/** @type {DocumentFragment} */ (chip.content.cloneNode(true)).firstElementChild);
      b.setAttribute('data-viz-device', d.id);
      /** @type {HTMLElement} */ (b.querySelector('[data-viz-device-label]')).textContent = d.label;
      /** @type {HTMLElement} */ (b.querySelector('[data-viz-device-badge]')).hidden = !d.loopback;
      group.appendChild(b);
      if (d.id === focused) b.focus();
    });
  }
  function syncTempo() {
    var s = shell();
    var el = /** @type {HTMLElement | null} */ (s && s.querySelector('[data-viz-tempo]'));
    if (!el) return;
    el.hidden = !(SA.listening() && A.bpm);
    if (!el.hidden) el.textContent = Sonic.t('viz.tempo', { bpm: String(A.bpm) });
  }
  setInterval(function () { if (isOpen()) syncTempo(); }, 1000);
  function announce() {
    syncControls();
    var s = shell();
    var status = s && s.querySelector('[data-viz-status]');
    if (status && isOpen()) say(status.textContent, false);
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
    else if (html.requestFullscreen) html.requestFullscreen().catch(function () {});
  }

  function share() {
    setUrl();
    var url = window.SonicPlayer && window.SonicPlayer.link ? window.SonicPlayer.link() : location.href;
    var done = function (ok) { say(ok ? Sonic.t('viz.copied') : Sonic.t('viz.copy_failed'), true); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { done(true); }, function () { done(false); });
    } else done(false);
  }

  /** @param {HTMLInputElement} input */
  function setParam(input) {
    if (!full) return;
    var k = input.getAttribute('data-viz-param');
    var mode = full.get();
    full.param(k, Number(input.value));
    var v = full.params()[k];
    var out = shell().querySelector('[data-viz-param-value="' + k + '"]');
    if (out) out.textContent = String(+v.toFixed(2));
    var p = prefs();
    p.params[mode] = p.params[mode] || {};
    p.params[mode][k] = v;
    savePrefs(p);
    setUrlSoon();
  }
  function resetParams() {
    if (!full) return;
    var mode = full.get();
    var p = prefs();
    delete p.params[mode];
    savePrefs(p);
    var d = defaults(mode);
    BY[mode].params.forEach(function (k) { full.param(k, d[k]); });
    syncControls();
    setUrl();
  }

  /** @param {string} id the device to remember, '' for none */
  function rememberDevice(id) {
    var p = prefs();
    if (p.device === id) return;
    p.device = id;
    savePrefs(p);
  }
  /** A source that could not start is said beside the buttons that asked. @param {boolean} toast */
  function refused(toast) {
    var s = shell();
    var status = s && s.querySelector('[data-viz-status]');
    if (status) {
      status.setAttribute('data-i18n', 'viz.denied');
      status.removeAttribute('data-i18n-vars');
      status.textContent = Sonic.t('viz.denied');
    }
    say(Sonic.t('viz.denied'), toast);
  }

  function wire() {
    var s = shell();
    if (!s || s.getAttribute('data-wired')) return;
    s.setAttribute('data-wired', '1');
    // A mode's own parameter gets a slider as the vocabulary's do (the first row is the pattern).
    var box = s.querySelector('[data-viz-params]');
    var proto = box && box.querySelector('[data-viz-param-row]');
    Object.keys(PARAMS).forEach(function (k) {
      if (!box || !proto || box.querySelector('[data-viz-param-row="' + k + '"]')) return;
      var d = PARAMS[k];
      var row = /** @type {HTMLElement} */ (proto.cloneNode(true));
      row.setAttribute('data-viz-param-row', k);
      var lab = /** @type {HTMLElement} */ (row.querySelector('label'));
      lab.setAttribute('for', 'viz-param-' + k);
      lab.setAttribute('data-i18n', 'viz.param.' + k);
      lab.textContent = composed('viz.param.', k);
      var out = /** @type {HTMLElement} */ (row.querySelector('output'));
      out.id = 'viz-param-' + k + '-value';
      out.setAttribute('for', 'viz-param-' + k);
      out.setAttribute('data-viz-param-value', k);
      var input = /** @type {HTMLInputElement} */ (row.querySelector('input'));
      input.id = 'viz-param-' + k;
      input.setAttribute('aria-describedby', out.id);
      input.setAttribute('data-viz-param', k);
      input.min = String(d.min); input.max = String(d.max); input.step = String(d.step); input.value = String(d.default);
      box.appendChild(row);
    });
    s.addEventListener('pointermove', showControls);
    s.addEventListener('focusin', showControls);
    s.addEventListener('click', function (e) {
      var t = /** @type {HTMLElement} */ (e.target);
      var btn = /** @type {HTMLElement | null} */ (t.closest('button'));
      if (!btn) { showControls(); return; }
      var mode = btn.getAttribute('data-viz-mode');
      var source = btn.getAttribute('data-viz-source');
      var device = btn.getAttribute('data-viz-device');
      // A source the reader picks replaces the remembered device: only a device chosen again is
      // remembered (and, a loopback, started again on a later visit).
      if (source) rememberDevice('');
      if (mode) choose(mode);
      else if (source === 'clock') SA.stop();
      else if (device) {
        SA.listen('device', device).then(function () { rememberDevice(device); }, function () { refused(false); });
      } else if (source === 'connect') {
        // The line-in or the microphone, never a shared tab (ADR 0009); a refusal is a toast.
        SA.devices().then(function (list) {
          var best = SA.bestSource(list);
          return SA.listen(best.kind, best.id);
        }).catch(function () { refused(true); });
      } else if (source === 'tab' || source === 'system' || source === 'mic') {
        // A refusal is said beside the buttons that asked, not in a toast over them.
        SA.listen(source).catch(function () { refused(false); });
      } else if (btn.hasAttribute('data-viz-settings')) { toggleSettings(); return; }
      else if (btn.hasAttribute('data-viz-cinema')) setCinema(!cinema, false);
      else if (btn.hasAttribute('data-viz-share')) share();
      else if (btn.hasAttribute('data-viz-reset')) resetParams();
      else if (btn.hasAttribute('data-viz-fullscreen')) toggleFullscreen();
      else if (btn.hasAttribute('data-viz-close')) { close(); return; }
      syncControls();
      showControls();
    });
    s.addEventListener('input', function (e) {
      var t = /** @type {HTMLInputElement} */ (e.target);
      if (t.hasAttribute('data-viz-param')) setParam(t);
    });
    s.addEventListener('change', function (e) {
      var t = /** @type {HTMLInputElement} */ (e.target);
      var q = prefs();
      if (t.hasAttribute('data-viz-param')) { setParam(t); setUrl(); }
      else if (t.hasAttribute('data-viz-cinema-switch')) setCinema(t.checked, false);
      else if (t.hasAttribute('data-viz-cycle')) {
        q.cycle = t.checked;
        savePrefs(q);
        if (full) full.cycle(q.cycle && !reduced);
      } else if (t.hasAttribute('data-viz-bg')) {
        q.bg = t.checked;
        savePrefs(q);
        syncBackground();
      }
    });
  }

  // ---- The keyboard: one table (data/visualizer.json "keys", the overlays' keys derived). --------
  // Every key the picture takes is declared there with its action; this is its only dispatch. A
  // binding is the key's value as the browser names it ('h', 'ArrowRight'), or '#<code>' for a
  // physical key whatever the layout ('#Digit1': a Czech keyboard types ě there); 'Shift+' asks
  // for Shift and its absence forbids it. Other components act through SonicVisualizer.action().

  /** @typedef {{action: string, keys: string[], when: string, output: boolean, arg?: string, bindings: {shift: boolean, key?: string, code?: string}[]}} VizKey */
  /** @type {VizKey[]} */
  var KEYS = keyTable();
  function keyTable() {
    /** @type {{action: string, keys: string[], when?: string, output?: boolean, arg?: string}[]} */
    var list = Object.keys(CONF.keys || {}).map(function (action) { return Object.assign({ action: action }, CONF.keys[action]); });
    (CONF.overlays || []).forEach(function (o) { list.push({ action: 'overlay.' + o.id, keys: [o.key] }); });
    return list.map(function (k) {
      return { action: k.action, keys: k.keys, when: k.when || 'open', output: !!k.output, arg: k.arg,
        bindings: k.keys.map(function (b) {
          var shift = b.indexOf('Shift+') === 0;
          var rest = shift ? b.slice(6) : b;
          return rest.charAt(0) === '#' ? { shift: shift, code: rest.slice(1) } : { shift: shift, key: rest.toLowerCase() };
        }) };
    });
  }
  /** The table's entry a key event names, with the binding's place, or null. @param {KeyboardEvent} e */
  function matchKey(e) {
    var key = (e.key || '').toLowerCase();
    for (var i = 0; i < KEYS.length; i++) {
      var bs = KEYS[i].bindings;
      for (var j = 0; j < bs.length; j++) {
        if (bs[j].shift !== e.shiftKey) continue;
        if (bs[j].code ? bs[j].code === e.code : bs[j].key === key) return { entry: KEYS[i], at: j };
      }
    }
    return null;
  }
  /** A binding as its keycap reads ('Shift+#Digit1' -> '⇧ 1'), from data/visualizer.json "keycaps". */
  function keycap(b) {
    var caps = CONF.keycaps || {};
    return b.split('+').map(function (part) {
      if (caps[part]) return caps[part];
      if (/^#Digit\d$/.test(part)) return part.slice(6);
      if (/^#Key[A-Z]$/.test(part)) return part.slice(4);
      return part.length === 1 ? part.toUpperCase() : part;
    }).join(' ');
  }
  /** @type {Record<string, (arg?: number) => void>} */
  var ACTIONS = {};
  /**
   * The table's entry for a key event, done if its action applies here and now: true when taken.
   * @param {{entry: VizKey, at: number}} hit
   */
  function dispatch(hit) {
    var en = hit.entry;
    if (html.hasAttribute('data-viz-output') && !en.output) return false;
    if (en.when === 'hud' && !hudOn) return false;
    if (en.when === 'set' && !show) return false;
    var name = en.action.indexOf('overlay.') === 0 ? 'overlay' : en.action;
    var fn = ACTIONS[name];
    if (!fn) return false;
    fn(name === 'overlay' ? /** @type {any} */ (en.action.slice(8)) : en.arg === 'position' ? hit.at : undefined);
    return true;
  }

  // While it is open, one handler on the document, ahead of the player's: Escape (the table's
  // close) shuts the topmost layer only (the queue, then the settings, then the HUD when focus is
  // in it, then the picture), and every other key of the table works wherever focus is, except
  // in a field or on a slider. A key typed there is never taken.
  document.addEventListener('keydown', function (e) {
    if (!isOpen()) return;
    var t = /** @type {HTMLElement} */ (e.target);
    var field = t && t.closest && t.closest('input:not([type=checkbox]), textarea, select, [contenteditable="true"]');
    var queue = document.getElementById('player-queue');
    var hit = e.metaKey || e.ctrlKey || e.altKey ? null : matchKey(e);
    if (hit && hit.entry.action === 'close') {
      if (queue && !queue.hidden) return;
      // A projector's output window has nothing to close: Escape leaves its fullscreen only.
      if (html.hasAttribute('data-viz-output')) return;
      e.preventDefault();
      e.stopPropagation();
      var panel = settings();
      var hudPanel = document.getElementById('visualizer-hud');
      if (panel && !panel.hidden) toggleSettings(false);
      else if (hudOn && hudPanel && hudPanel.contains(t)) { setHud(false); shell().focus(); }
      else close();
      return;
    }
    if (field || !hit) return;
    if (t && t.closest && t.closest('#player, #player-queue')) return;
    // On a radio the arrows move within its own group and check what they reach (the ARIA radio
    // pattern); they never change the picture from the Sound group.
    var radio = t && t.closest && /** @type {HTMLElement | null} */ (t.closest('#visualizer-full [role=radio]'));
    if (radio && /^Arrow(Left|Right|Up|Down)$/.test(e.key)) {
      e.preventDefault();
      var group = /** @type {HTMLElement} */ (radio.closest('[role=radiogroup]'));
      var radios = shownRadios(group);
      var by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
      var next = /** @type {HTMLElement} */ (radios[(radios.indexOf(radio) + by + radios.length) % radios.length]);
      next.focus();
      // A source or a device (and "don't listen" too) changes only on a click, Space or Enter: the
      // arrows move to it, no further, so passing over "don't listen" never stops the music.
      var sound = next.hasAttribute('data-viz-device') || next.hasAttribute('data-viz-source');
      if (!sound) next.click();
      showControls();
      return;
    }
    // A held key acts once (rule project.viz-flash-safe): its repeat (about ten a second) switched
    // the mode and snapped the black veil over it at that rate, a flash of its own (a review,
    // 2026-12-01); a held R would throw the palette, a held overlay key blink its panel. Only the
    // parameters' selection and nudges repeat: one step each, a gradual change.
    if (e.repeat && !/^param_(up|down|next|prev)$/.test(hit.entry.action)) { e.preventDefault(); return; }
    if (!dispatch(hit)) return;
    e.preventDefault();
    // The secret keys (the HUD, the audience's overlays) never bring the cluster up.
    var quiet = /^(hud|overlays|overlay\.)/.test(hit.entry.action) || hit.entry.when === 'hud';
    if (!quiet) showControls();
  }, true);

  // ---- Navigation: the actions of the table. ---------------------------------------------------

  /** The modes of a group, in the registry's order. */
  function groupModes(g) { return MODES.filter(function (m) { return BY[m].group === g; }); }
  function groupStep(by) {
    if (!full) return;
    var gs = CONF.groups.filter(function (g) { return groupModes(g).length; });
    var at = gs.indexOf(BY[full.get()].group);
    choose(groupModes(gs[(at + by + gs.length) % gs.length])[0]);
  }
  ACTIONS.mode_next = function () { step(1); };
  ACTIONS.mode_prev = function () { step(-1); };
  ACTIONS.mode_nth = function (n) {
    var list = full ? groupModes(BY[full.get()].group) : [];
    if (list[n || 0]) choose(list[n || 0]);
  };
  ACTIONS.group_next = function () { groupStep(1); };
  ACTIONS.group_prev = function () { groupStep(-1); };
  ACTIONS.cinema = function () { setCinema(!cinema, false); };
  ACTIONS.fullscreen = toggleFullscreen;

  // ---- Parameters: select, nudge, reset, randomise (the HUD shows them). -----------------------

  var selected = '';
  /** The selected parameter of the mode shown (its first when none or another mode's). */
  function selectedParam() {
    var list = full ? BY[full.get()].params : [];
    return list.indexOf(selected) >= 0 ? selected : list[0] || '';
  }
  /** A parameter to a value: clamped, shown, saved for the mode, in the URL. */
  function putParam(k, v) {
    var s = shell();
    var input = /** @type {HTMLInputElement | null} */ (s && s.querySelector('[data-viz-param="' + k + '"]'));
    if (!full || !input) return;
    input.value = String(v);
    setParam(input);
    setUrl();
  }
  function snap(k, v) {
    var d = PARAMS[k];
    var x = Math.round((v - d.min) / d.step) * d.step + d.min;
    return +Math.min(d.max, Math.max(d.min, x)).toFixed(6);
  }
  function nudge(by) {
    var k = selectedParam();
    if (!k || !full) return;
    var d = PARAMS[k];
    // A twentieth of the range, at least one step: a slider of 0.01 steps takes 20 presses, not 100.
    var size = Math.max(d.step, Math.round((d.max - d.min) / 20 / d.step) * d.step);
    putParam(k, snap(k, full.params()[k] + by * size));
  }
  function selectParam(by) {
    var list = full ? BY[full.get()].params : [];
    if (!list.length) return;
    selected = list[(list.indexOf(selectedParam()) + by + list.length) % list.length];
    stateListeners.forEach(function (fn) { fn(); });
  }
  /** One parameter back to the mode's default. */
  function resetParam(k) {
    if (!full || !k) return;
    putParam(k, defaults(full.get())[k]);
  }
  /** Every parameter of the mode shown within its range, the reaction to the music kept. */
  function randomise() {
    if (!full) return;
    BY[full.get()].params.forEach(function (k) {
      if (k === 'react') return;
      var d = PARAMS[k];
      putParam(k, snap(k, d.min + Math.random() * (d.max - d.min)));
    });
  }
  ACTIONS.param_next = function () { selectParam(1); };
  ACTIONS.param_prev = function () { selectParam(-1); };
  ACTIONS.param_up = function () { nudge(1); };
  ACTIONS.param_down = function () { nudge(-1); };
  ACTIONS.param_reset = function () { resetParam(selectedParam()); };
  ACTIONS.params_reset = function () { resetParams(); };
  ACTIONS.randomise = randomise;

  // ---- The HUD: the operator's hidden controls (static/js/viz-hud.js, loaded when first shown). --
  // Hidden by default everywhere; the table's key (H), ?viz.hud=1 or the remembered choice shows
  // it. A projector's output window remembers its own (hudOut): it never shows the operator's.

  var hudOn = false;
  function setHud(on) {
    hudOn = !!on;
    var p = prefs();
    if (OUTPUT) p.hudOut = hudOn; else p.hud = hudOn;
    savePrefs(p);
    html.toggleAttribute('data-viz-hud-state', hudOn);
    var panel = document.getElementById('visualizer-hud');
    if (!hudOn) {
      if (panel) panel.hidden = true;
      return;
    }
    load('data-viz-hud-js').then(function () {
      if (hudOn && window.SonicVizHud && panel) { panel.hidden = false; window.SonicVizHud.show(); }
    }, function () { /* untested: the HUD's file failed to load; the picture goes on without it */ });
  }
  ACTIONS.hud = function () { setHud(!hudOn); say(hudOn ? Sonic.t('viz.hud_on') : Sonic.t('viz.hud_off'), false); };

  // ---- The audience's overlays (static/js/viz-overlay.js, loaded when first shown). -----------

  /** @type {string[]} */
  var overlays = [];
  function setOverlays(list, quiet) {
    overlays = overlayList(list);
    var p = prefs();
    p.overlays = overlays;
    savePrefs(p);
    if (overlays.length) {
      load('data-viz-overlay-js').then(function () {
        if (window.SonicVizOverlay) window.SonicVizOverlay.sync();
      }, function () { /* untested: the overlays' file failed to load; the picture goes on without them */ });
    } else if (window.SonicVizOverlay) window.SonicVizOverlay.sync();
    if (!quiet) setUrl();
  }
  ACTIONS.overlay = function (id) {
    var on = overlays.indexOf(/** @type {any} */ (id)) < 0;
    setOverlays(on ? overlays.concat([/** @type {any} */ (id)]) : overlays.filter(function (o) { return o !== /** @type {any} */ (id); }));
  };
  // The overlays key hides every panel shown and brings the same back.
  ACTIONS.overlays = function () {
    var p = prefs();
    if (overlays.length) { p.stash = overlays; savePrefs(p); setOverlays([]); }
    else setOverlays(p.stash.length ? p.stash : [(CONF.overlays || [])[0].id]);
  };

  // ---- The show: sets of cues chained on the music (data/visualizer-sets.json). ----------------
  // A cue holds its mode and parameters for its length: bars counted on the analysis' bar clock,
  // seconds, or until a new section (or a drop: a new section clearly louder than the cue so
  // far), at most `bars` bars when given; then the next cue comes in through its transition. A set
  // never runs under reduced motion (the picture never changes by itself there).

  var SETS = readSets();
  function readSets() {
    var node = document.getElementById('viz-sets');
    try {
      return /** @type {VizSet[]} */ (JSON.parse(node ? node.textContent || '' : '').sets);
    } catch (e) {
      return []; // untested: every built page embeds a valid #viz-sets (test_viz_docs.py)
    }
  }
  /** @type {{set: VizSet, index: number, clock: VizCueClock | null, raf: number, busy: boolean} | null} */
  var show = null;
  /** A bar's length in seconds: four beats of the tempo heard, 120 bpm without one. */
  function barSeconds() { return A.bpm ? 240 / A.bpm : 2; }
  /** A cue's clock, started on this frame of the analysis. @param {VizCueFrame} a @returns {VizCueClock} */
  function cueClock(a) { return { bars: 0, lastBar: a.bar, section: a.section, loud: a.loudness, t0: a.t }; }
  /**
   * One frame of a cue's clock: true once the cue's length is over. Pure, so a test can drive it.
   * @param {VizCueClock} c @param {VizCueLength} len @param {VizCueFrame} a
   */
  function advanceCue(c, len, a) {
    if (a.bar < c.lastBar - 0.5) c.bars += 1;
    c.lastBar = a.bar;
    var fresh = a.section !== c.section;
    var louder = a.loudness > c.loud + 0.06;
    c.section = a.section;
    // The cue's own loudness over its last seconds: a drop is a new section clearly above it.
    c.loud += (a.loudness - c.loud) * Math.min(1, Math.max(0, a.dt) / 8);
    if (len.bars && c.bars >= len.bars) return true;
    if (len.seconds && a.t - c.t0 >= len.seconds) return true;
    if (len.until === 'section' && fresh) return true;
    return len.until === 'drop' && fresh && louder;
  }
  function showLoop() {
    if (!show) return;
    show.raf = requestAnimationFrame(showLoop);
    if (show.busy || !show.clock || !full) return;
    if (advanceCue(show.clock, show.set.cues[show.index].length, A)) nextCue();
  }
  function nextCue() {
    if (!show) return;
    var n = show.index + 1;
    if (n >= show.set.cues.length) {
      // A set that does not loop ends on its last cue, which stays.
      if (!show.set.loop) { stopShow(); return; }
      n = 0;
    }
    enterCue(n, false);
  }
  function enterCue(i, first) {
    var cue = show.set.cues[i];
    // A cue naming a withheld mode (data/visualizer.json "safety") plays its safe mode; its
    // parameters are clamped to the reader's caps like every other way in (paramsFor).
    var mode = resolve(cue.mode) || CALM;
    var tr = cue.transition || { kind: 'fade', bars: 1 };
    var kind = first ? 'cut-free' : tr.kind;
    var ms = first ? 0 : (tr.bars || 1) * barSeconds() * 1000;
    show.index = i;
    show.clock = null;
    show.busy = true;
    var token = show;
    showCue = { set: show.set.id, index: i, kind: kind, ms: Math.round(ms), n: ++cueCount };
    stateListeners.forEach(function (fn) { fn(); });
    transition(kind, mode, paramsFor(mode, cue.params || {}, true), ms, function () {
      if (show !== token) return;
      show.busy = false;
      show.clock = cueClock(A);
      say(Sonic.t('viz.status_cue', { name: label(mode), at: String(i + 1), total: String(show.set.cues.length) }), false);
      setUrl();
      syncControls();
    });
  }
  /** The cue the show is on, for a projector's output: its set, place, transition and number. */
  var showCue = /** @type {{set: string, index: number, kind: string, ms: number, n: number} | null} */ (null);
  var cueCount = 0;
  /** Play a set from its first cue (or cue `from`); false where it cannot (unknown, reduced motion). */
  function startShow(id, from) {
    var set = SETS.filter(function (x) { return x.id === id; })[0];
    if (!set) return false;
    if (reduced) { say(Sonic.t('viz.set_reduced'), true); return false; }
    stopShow(true);
    if (!isOpen()) open(set.cues[0].mode);
    if (!full) return false; // untested: the shell is part of every page (templates/partials/visualizer.html)
    full.cycle(false);
    show = { set: set, index: -1, clock: null, raf: 0, busy: false };
    enterCue(Math.max(0, Math.min(set.cues.length - 1, from || 0)), true);
    show.raf = requestAnimationFrame(showLoop);
    return true;
  }
  /** The set stops where it is: the cue's mode stays, the reader's walk comes back. */
  function stopShow(quiet) {
    if (!show) return;
    stopFade();
    cancelAnimationFrame(show.raf);
    show = null;
    showCue = null;
    if (full) full.cycle(prefs().cycle && !reduced);
    if (!quiet) { say(Sonic.t('viz.set_stopped'), false); setUrl(); syncControls(); }
  }
  var chosenSet = '';
  ACTIONS.set_toggle = function () {
    if (show) stopShow(false);
    else startShow(chosenSet || (SETS[0] && SETS[0].id) || '');
  };
  ACTIONS.cue_next = function () { if (show && !show.busy) nextCue(); };

  // ---- Transitions and blending. -------------------------------------------------------------
  // How one picture gives way to the next (data/visualizer.json "show.transitions"): via black (the
  // veil darkens over half the time, the mode changes unseen, the veil lifts), via the veil (the
  // short fade from black every mode change has), or via a blend: two sources drawn at once,
  // composited by the browser (each on its own layer, the incoming one's opacity rising; the "mix"
  // op). A blend source is {el, ready(), remove()}: a picture is one (pictureSource); another kind
  // (a video, feature/viz-video) registers its factory with SonicVisualizer.blendSource(kind, make).
  // Every change is gradual or darkening: nothing a transition does brightens in a step (WCAG 2.3.1).

  /** @type {Record<string, (spec: any) => VizBlendSource>} */
  var SOURCES = {};
  SOURCES.picture = function (spec) {
    var layer = document.createElement('div');
    layer.className = 'absolute inset-0';
    layer.setAttribute('aria-hidden', 'true');
    var h = sketch(layer, { mode: spec.mode, cycle: false, fps: reduced ? 24 : 60, slow: reduced ? 0.3 : 1,
      density: Math.min(1.5, window.devicePixelRatio || 1), params: spec.params,
      onMode: function (next) { setUrl(); syncControls(); announceMode(next); } });
    return { el: layer, handle: h, ready: function () { return Number(layer.getAttribute('data-visualizer-frame') || 0) > 1; },
      remove: function () { h.remove(); layer.remove(); } };
  };
  var blending = /** @type {{from: string, to: string, amount: number} | null} */ (null);
  var incoming = /** @type {VizBlendSource | null} */ (null);
  /** The running blend's incoming source removed, its timers left to find it gone. */
  function dropIncoming() {
    if (!incoming) return;
    var gone = incoming;
    incoming = null;
    blending = null;
    gone.remove();
  }
  /** @type {VizBlendSource[]} */
  var held = [];
  /**
   * Blend from the picture shown to a source over ms: the source's layer lies over the stage, its
   * opacity rising once it draws; then it becomes the stage. done() after.
   * @param {VizBlendSource} src @param {number} ms @param {() => void} done
   */
  function blendTo(src, ms, done) {
    // One blend at a time: a new one removes a running one's incoming source (its sketch and
    // context), which would otherwise stay over everything until a reload (a review, 2026-12-02).
    dropIncoming();
    var stage = /** @type {HTMLElement} */ (shell().querySelector('[data-visualizer-stage]'));
    src.el.style.opacity = '0';
    stage.insertAdjacentElement('afterend', src.el);
    blending = { from: full.get(), to: src.handle ? src.handle.get() : src.kind || '', amount: 0 };
    incoming = src;
    var began = performance.now();
    var wait = function () {
      // The incoming picture fades in once it draws (an engine still loading shows nothing yet),
      // or after a second and a half whatever it does.
      if (incoming !== src) return;
      if (!src.ready() && performance.now() - began < 1500) { requestAnimationFrame(wait); return; }
      src.el.style.transition = 'opacity ' + ms + 'ms linear';
      src.el.style.opacity = '1';
      var t0 = performance.now();
      var track = function () {
        if (!blending) return;
        blending.amount = Math.min(1, (performance.now() - t0) / Math.max(1, ms));
        if (blending.amount < 1) requestAnimationFrame(track);
      };
      requestAnimationFrame(track);
      setTimeout(function () {
        if (incoming !== src) return;
        blending = null;
        incoming = null;
        // A source that is no picture (a video) stays over the picture at the blend's amount
        // until it is removed or the picture closes.
        if (!src.handle) { held.push(src); done(); return; }
        var old = full;
        full = src.handle;
        stage.removeAttribute('data-visualizer-stage');
        src.el.setAttribute('data-visualizer-stage', '');
        src.el.style.transition = '';
        src.el.style.opacity = '';
        if (old) old.remove();
        stage.remove();
        done();
      }, ms + 30);
    };
    requestAnimationFrame(wait);
  }
  /**
   * The next picture in by a transition kind over ms (data/visualizer.json "show.transitions").
   * @param {string} kind @param {string} mode @param {Record<string, number>} params @param {number} ms @param {() => void=} done
   */
  function transition(kind, mode, params, ms, done) {
    var end = function () { transitioning = false; setUrl(); syncControls(); if (done) done(); };
    if (!full) return;
    // One transition at a time: a fade still under way stops where it is (a blend's own start
    // removes a running blend).
    stopFade();
    transitioning = true;
    var via = ((CONF.show || {}).transitions || {})[kind];
    via = via ? via.via : 'veil';
    if (via === 'blend' && ms > 0) {
      blendTo(SOURCES.picture({ mode: mode, params: params }), ms, end);
    } else if (via === 'black' && ms > 0) {
      full.fade(1, ms / 2);
      fadeTimers.push(window.setTimeout(function () {
        full.mode(mode, { params: params, still: true });
        setUrl();
        full.fade(0, ms / 2);
        fadeTimers.push(window.setTimeout(function () { fadeTimers = []; end(); }, ms / 2));
      }, ms / 2));
    } else {
      full.mode(mode, { params: params });
      end();
    }
  }
  var transitioning = false;
  /** The timers of a fade through black under way: cleared when the set stops or the picture
   *  closes, so a stopped fade never cuts to its mode later (a review, 2026-12-02). */
  /** @type {number[]} */
  var fadeTimers = [];
  /** A fade through black stopped where it is: its timers cleared, the veil lifted again. */
  function stopFade() {
    if (!fadeTimers.length) return;
    fadeTimers.forEach(function (t) { clearTimeout(t); });
    fadeTimers = [];
    transitioning = false;
    if (full) full.fade(0, 300);
  }

  // Any [data-visualizer-open] button opens the picture (the nav, the queue's tools, the hero).
  document.addEventListener('click', function (e) {
    var t = /** @type {HTMLElement} */ (e.target);
    var button = t.closest && t.closest('[data-visualizer-open]');
    if (!button) return;
    e.preventDefault();
    open(button.getAttribute('data-visualizer-open') || undefined);
  });

  // The router is about to push the next page's entry: the picture closes now, so the entry being
  // left keeps no viz keys and Back never reopens it (an independent review, 2026-11-22).
  Sonic.on('sonic:leaving', function () {
    if (!isOpen()) return;
    var keep = opener;
    close();
    opener = keep && document.contains(keep) ? keep : null;
  });
  // A navigation (the player's title, Back) changes the page under it: the picture closes first.
  Sonic.on('sonic:navigated', function () {
    if (!isOpen()) return;
    var keep = opener;
    close();
    opener = keep && document.contains(keep) ? keep : null;
  });
  window.addEventListener('resize', function () { if (isOpen()) layoutSettings(); });

  // ---- Behind every page while the player plays (the owner, 2026-11-16). --------------------
  // #visualizer-bg lies behind the page's content (styles/app.css blends it into the theme: as
  // darker tints on light, as light on dark) and draws a calm mode only while the player plays,
  // the switch in the settings is on, motion is welcome, the full screen is closed and the tab
  // is visible; it fades out otherwise and its sketch is removed once the fade is over.

  var bgHandle = null;
  var bgTimer = 0;
  function bgWanted() {
    return !reduced && !OUTPUT && prefs().bg && playing() && !isOpen() && !document.hidden;
  }
  function syncBackground() {
    var layer = document.getElementById('visualizer-bg');
    if (!layer) return;
    var want = bgWanted();
    html.toggleAttribute('data-visualizer-bg', want);
    clearTimeout(bgTimer);
    if (want && !bgHandle) {
      bgHandle = sketch(layer, { mode: CONF.background[0], cycle: true, modes: CONF.background, fps: 30, density: 1 });
    } else if (!want && bgHandle) {
      bgTimer = window.setTimeout(function () {
        if (bgHandle && !bgWanted()) { bgHandle.remove(); bgHandle = null; }
      }, 900);
    }
  }
  new MutationObserver(function () {
    syncBackground();
    if (isOpen()) layoutSettings();
  }).observe(html, { attributes: true, attributeFilter: ['data-player-state', 'data-player-panel-state', 'data-player-video-state'] });
  document.addEventListener('visibilitychange', syncBackground);

  // ---- Embedded pictures (the landing hero): a page module, so the router mounts it. ----------
  // [data-visualizer-modes] limits the modes it walks; [data-visualizer-media] the screens it is
  // drawn on (the libraries are large: the hero asks for wide screens only). It starts once the
  // page is idle.

  Sonic.module('visualizer', function mount() {
    var handles = [];
    var idle = /** @type {any} */ (window).requestIdleCallback || function (fn) { return setTimeout(fn, 1200); };
    var cancelled = false;
    if (reduced || OUTPUT) return null;
    idle(function () {
      if (cancelled) return;
      document.querySelectorAll('#main [data-visualizer]').forEach(function (node) {
        var el = /** @type {HTMLElement} */ (node);
        var media = el.getAttribute('data-visualizer-media');
        if (media && !window.matchMedia(media).matches) return;
        var modes = (el.getAttribute('data-visualizer-modes') || '').split(/\s+/).map(resolve).filter(Boolean);
        var mode = resolve(el.getAttribute('data-visualizer')) || modes[0] || prefs().mode;
        handles.push(sketch(el, { mode: mode, cycle: el.hasAttribute('data-visualizer-cycle'), modes: modes, fps: 30, density: 1 }));
      });
    });
    return function unmount() {
      cancelled = true;
      handles.forEach(function (h) { h.remove(); });
    };
  });

  SA.onChange(announce);
  // A newly allowed input names every device: the list follows the source and the hardware.
  SA.onChange(refreshDevices);
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', refreshDevices);
  // A loopback device chosen on an earlier visit starts again, without asking (SonicAudio.resume);
  // never in a projector's output window, which hears its controller only (it shares this
  // origin's remembered input).
  if (!OUTPUT) SA.resume(prefs().device);
  wire();
  syncBackground();
  // The HUD and the overlays as remembered, or as the URL asks (viz.hud=1|0, viz.overlay=a,b); both
  // show with the picture.
  (function () {
    var q = new URL(location.href).searchParams;
    var p = prefs();
    hudOn = q.has('viz.hud') ? q.get('viz.hud') === '1' : OUTPUT ? p.hudOut : p.hud;
    overlays = q.has('viz.overlay') ? overlayList(q.get('viz.overlay')) : p.overlays;
  })();
  // A shared link: ?viz=<mode>, its live controls and cinema; ?viz.set=<id> plays a set.
  (function () {
    var q = new URL(location.href).searchParams;
    var set = q.get('viz.set');
    if (set && !OUTPUT && SETS.some(function (x) { return x.id === set; })) {
      chosenSet = set;
      if (startShow(set)) return;
    }
    var asked = resolve(q.get('viz'));
    if (!asked) return;
    /** @type {Record<string, number>} */
    var params = {};
    Object.keys(PARAMS).forEach(function (k) {
      if (q.has('viz.' + k)) params[k] = Number(q.get('viz.' + k));
    });
    open(asked, { params: params, cinema: q.get('viz.video') === 'cinema' });
  })();

  window.SonicVisualizer = {
    modes: function () { return MODES.slice(); },
    open: function (mode) { open(mode); },
    close: close,
    mode: function () { return full ? full.get() : null; },
    shown: function () { return full ? full.shown() : null; },
    engine: function () {
      var st = document.querySelector('[data-visualizer-stage]');
      return full && st ? st.getAttribute('data-visualizer-engine') : null;
    },
    set: choose,
    params: function () { return full ? Object.assign({}, full.params()) : null; },
    map: function () { return full ? JSON.parse(JSON.stringify(full.map())) : null; },
    /** The full screen's flash meter (WCAG 2.3.1) and governor; reset forgets the peaks. */
    flashes: function (/** @type {boolean | undefined} */ reset) {
      return full ? JSON.parse(JSON.stringify(full.flashes(reset))) : null;
    },
    /** The full screen's flash meter (null while closed): a test feeds it to hold the picture. */
    meter: function () { return full ? full.meter() : null; },
    /** The full screen's p5 eye canvas (null for a WebGL picture or a CPU read). */
    eye: function () { return full ? full.eye() : null; },
    memory: function () { return full ? full.memory() : null; },
    param: function (k, v) {
      var s = shell();
      var input = /** @type {HTMLInputElement | null} */ (s && s.querySelector('[data-viz-param="' + k + '"]'));
      if (!full || !input) return;
      input.value = String(v);
      setParam(input);
      setUrl();
    },
    cinema: function (on) { if (typeof on === 'boolean') setCinema(on, true); return cinema && isOpen(); },
    analysis: SA.snapshot,
    source: SA.source,
    listen: SA.listen,
    devices: function () { return inputs.slice(); },
    stop: SA.stop,
    background: function () { return !!bgHandle && html.hasAttribute('data-visualizer-bg'); },
    /** Whether the open picture walks the modes by itself (a projector's output follows its
     *  controller's walk instead). */
    cycle: function (on) { if (full) full.cycle(!!on && !reduced); },
    /** The picture's state: the mode shown or chosen, its live controls, the reader's walk and
     *  remembered input. */
    state: function () {
      var p = prefs();
      var mode = full ? full.get() : p.mode;
      return { mode: mode, params: Object.assign({}, full ? full.params() : paramsFor(mode)),
        cycle: p.cycle && !reduced, device: p.device, overlays: overlays.slice(),
        cue: showCue ? Object.assign({}, showCue) : null };
    },
    /** The registry as this page reads it: own parameters joined to the vocabulary, the key
     *  table with the overlays' keys, the sets. */
    registry: function () { return { conf: CONF, keys: KEYS, sets: SETS }; },
    /** A binding as its keycap reads (data/visualizer.json "keycaps"). */
    keycap: keycap,
    /** Register what an action of the key table does (another component's: the projector's P).
     *  @param {string} name @param {(arg?: number) => void} fn */
    action: function (name, fn) { ACTIONS[name] = fn; },
    /** Do an action of the key table, as its key would (HUD buttons, tests). */
    act: function (name, arg) { if (ACTIONS[name]) ACTIONS[name](arg); },
    /** The HUD: shown or not; set with a boolean. */
    hud: function (on) { if (typeof on === 'boolean') setHud(on); return hudOn; },
    /** The audience's overlays shown; set with a list. */
    overlays: function (list) { if (list) setOverlays(list); return overlays.slice(); },
    /** The parameter the keys nudge, and its choice. */
    selected: function (k) { if (k && full && BY[full.get()].params.indexOf(k) >= 0) { selected = k; stateListeners.forEach(function (fn) { fn(); }); } return selectedParam(); },
    resetParam: resetParam,
    randomise: randomise,
    /** The show: play a set, stop it, the next cue now, where it is; advance() is a cue's clock. */
    show: {
      start: function (id, from) { chosenSet = id; return startShow(id, from); },
      stop: function () { stopShow(false); },
      next: function () { ACTIONS.cue_next(); },
      choose: function (id) { chosenSet = id; },
      chosen: function () { return chosenSet || (SETS[0] ? SETS[0].id : ''); },
      state: function () {
        return show ? { set: show.set.id, index: show.index, cues: show.set.cues.length, busy: show.busy,
          bars: show.clock ? show.clock.bars : 0, length: show.set.cues[show.index].length } : null;
      },
      clock: cueClock,
      advance: advanceCue,
    },
    /** A transition to a mode, as a cue's (a projector's output plays its controller's). */
    transition: function (kind, mode, params, ms) {
      var m = resolve(mode) || CALM;
      transition(kind, m, paramsFor(m, params || {}, true), ms);
    },
    /** Whether a transition is under way, and a blend's amount. */
    transitioning: function () { return transitioning; },
    blending: function () { return blending ? Object.assign({}, blending) : null; },
    /** A kind of blend source: make(spec) returns {el, ready(), remove()} (a picture is one; a
     *  video joins as another kind). Blend to one over ms. */
    blendSource: function (kind, make) { SOURCES[kind] = make; },
    blend: function (kind, spec, ms) {
      if (!full || !SOURCES[kind]) return false;
      transitioning = true;
      var src = SOURCES[kind](spec);
      src.kind = kind;
      blendTo(src, ms, function () { transitioning = false; setUrl(); syncControls(); });
      return true;
    },
    /** @param {() => void} fn told whenever the state changes */
    onState: function (fn) { stateListeners.push(fn); },
    /** Say something to assistive technology, and in the player's toast when it matters. */
    say: say,
    /** The controls reflect the state again (another component changed it). */
    notify: function () { syncControls(); },
  };
})();
