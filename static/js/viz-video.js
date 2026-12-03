// The reader's own video in the visualiser, and the opt-in overlay of the picture over the YouTube
// player (the owner's decision of 2026-11-29, "Both": .ai/repo/knowledge/curated/
// owner-answers-2026-11-29.md, player-and-background-playback.md). Everything is declared in
// data/visualizer.json "video" (embedded as #viz-conf): the inputs, the blends, their live
// controls, the overlay's blend and opacity, and the keys.
//
// Inputs. Nothing starts by itself: each asks only on a click (or a key, a gesture too).
//   file     clips picked from this computer (VJ loops): one <video>, muted, playing them one
//            after another, each looped while it is the only one; nothing is uploaded (blob: URLs).
//   camera   a camera (getUserMedia video), with a choice of cameras once the browser names them.
//   capture  a screen, window or tab the reader shares (getDisplayMedia video); a shared tab with
//            YouTube in it is the reader's choice. Ending the share ends the input.
// The video is never in the page: layer() hands the element to the full screen's picture, whose
// WebGL blend pass (static/js/viz-gl.js BLEND) composites it by the chosen blend, at the amount,
// swung by the music, never faster than the declared slew (no blend flashes; the video's own cuts
// are its content), and finished so that black stays black. A p5 picture is drawn without it (the
// status says so).
//
// A projector's output window (static/js/viz-projector.js) opens its own input: a MediaStream
// cannot cross a BroadcastChannel, so the controller's state message carries the input's kind,
// the clips' blob: URLs (same origin, alive while the controller is), the camera's id, the blend
// and its controls; the output plays the same clips, opens the same camera itself (the origin's
// permission holds), and asks for a capture at its own first click or key (a browser shares a
// screen only on a gesture in the window that asks).
//
// The overlay. Off by default. Only the reader switches it on: the switch in the settings or its
// key (Y), remembered in localStorage. A link never carries it: setUrl writes no key for it, and
// a picture opened from a link (?viz) shows no overlay until the reader switches it on in that
// page. While on and the picture open, #viz-player-overlay lies over the player's video with the part of
// the picture under it, blended by CSS (data: "overlay".blend, "overlay".opacity), letting the
// pointer through; it goes when the picture closes, and html[data-viz-player-overlay-state="on"] says it
// is there. This covers the playing YouTube video against YouTube's API terms: the owner's
// explicit decision, for this opt-in only; by default the playing video is never covered.
(function () {
  'use strict';
  var Sonic = window.Sonic;
  var V = window.SonicVisualizer;
  var html = document.documentElement;
  var CONF = readConf();
  if (!V || !CONF) return; // untested: every page embeds #viz-conf with its video section and loads the visualiser first
  var STORE = 'sonic.visualizer.video';
  var here = new URL(location.href).searchParams;
  var OUTPUT = here.get('viz.output') === '1';
  /** @type {Record<string, {id: string, op: string, key?: [number, number]}>} */
  var BLENDS = {};
  CONF.blends.forEach(function (b) { BLENDS[b.id] = b; });
  var BLEND_IDS = CONF.blends.map(function (b) { return b.id; });

  function readConf() {
    var node = document.getElementById('viz-conf');
    try {
      return JSON.parse(node ? node.textContent || '' : '').video || null;
    } catch (e) {
      return null; // untested: every built page embeds a valid #viz-conf (test_visualizer.py)
    }
  }

  // ---- What the reader chose: the blend, its controls, the overlay (remembered). ----------------

  function clampParam(k, v) {
    var d = CONF.params[k];
    return typeof v === 'number' && isFinite(v) ? Math.min(d.max, Math.max(d.min, v)) : d.default;
  }
  /** @returns {{blend: string, amount: number, music: number, overlay: boolean}} */
  function prefs() {
    var p = {};
    try { p = JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch (e) { p = {}; }
    return { blend: BLENDS[p.blend] ? p.blend : CONF.default, amount: clampParam('amount', p.amount),
      music: clampParam('music', p.music), overlay: p.overlay === true };
  }
  // An output window follows its controller and remembers nothing of its own.
  var cfg = prefs();
  function save() {
    if (OUTPUT) return;
    try { localStorage.setItem(STORE, JSON.stringify(cfg)); } catch (e) { /* private window */ }
  }

  // ---- The input: one muted video element, never in the page. ---------------------------------

  var live = { kind: '', files: /** @type {{name: string, url: string, own: boolean}[]} */ ([]), index: 0,
    stream: /** @type {MediaStream | null} */ (null), device: '', label: '', waiting: false, shown: false,
    /** The camera a projector's output waits to open at a gesture in its own window. */
    wants: { device: '', label: '' } };
  /** @type {HTMLVideoElement | null} */
  var video = null;
  function element() {
    if (video) return video;
    video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('aria-hidden', 'true');
    // The next clip when one ends (a lone clip loops instead).
    video.addEventListener('ended', function () { if (live.kind === 'file') next(); });
    // The source's first frame: from now on a moment without one (a loop rewinding) is no reason
    // to fade (layer).
    video.addEventListener('loadeddata', function () { live.shown = true; });
    return video;
  }
  function play() {
    element().play().catch(function () { /* a source replaced before it played */ });
  }
  function release() {
    if (live.stream) live.stream.getTracks().forEach(function (t) { t.stop(); });
    live.stream = null;
    live.files.forEach(function (f) { if (f.own) URL.revokeObjectURL(f.url); });
    live.files = [];
    live.index = 0;
    live.waiting = false;
    live.shown = false;
    if (video) {
      video.pause();
      video.srcObject = null;
      video.removeAttribute('src');
      video.load();
    }
  }
  function playFile(i) {
    var el = element();
    live.index = (i + live.files.length) % live.files.length;
    live.shown = false;
    el.srcObject = null;
    el.loop = live.files.length === 1;
    el.src = live.files[live.index].url;
    play();
  }
  // ---- A change of source fades through the picture alone. ------------------------------------

  // A cut from one clip (or camera, or screen) to another changes the whole field's light at once,
  // and a held V, at the key's repeat rate, would be a strobe (WCAG 2.3.1). So a new source waits
  // until the blend pass has faded the old one out (its amount down to 0 at the declared slew: by
  // time, static/js/viz-gl.js blendAmount), and then comes in from 0. A picture that draws no
  // blend now (a p5 picture, the picture closed or hidden) has nothing to fade: the source changes
  // at once. STALE ms without a drawn blend is such a picture (above a frame at 4 fps, 250 ms).
  var STALE = 500;
  /** @type {{fn: (() => void) | null, cancel: (() => void) | null, drawnAt: number, timer: number}} */
  var swap = { fn: null, cancel: null, drawnAt: -1e9, timer: 0 };
  /** The blend pass drew the layer at amount a (static/js/viz-gl.js). @param {number} a */
  function drawn(a) {
    swap.drawnAt = performance.now();
    // After the frame that drew it: emptied inside the frame, the element would be uploaded
    // with no video (a WebGL warning).
    if (swap.fn && a <= 1e-3) Promise.resolve().then(function () { if (swap.fn) swapNow(); });
  }
  function swapNow() {
    var fn = swap.fn;
    swap.fn = swap.cancel = null;
    clearTimeout(swap.timer);
    if (fn) fn();
  }
  /** Drops a waiting source (its stream stopped). */
  function swapDrop() {
    var cancel = swap.cancel;
    swap.fn = swap.cancel = null;
    clearTimeout(swap.timer);
    if (cancel) cancel();
  }
  /** Runs fn once the source drawn now has faded out. @param {() => void} fn @param {(() => void)=} cancel */
  function later(fn, cancel) {
    swapDrop();
    swap.fn = fn;
    swap.cancel = cancel || null;
    if (!live.kind || performance.now() - swap.drawnAt > STALE) { swapNow(); return; }
    sync();
    (function watch() {
      swap.timer = window.setTimeout(function () {
        // The picture stopped drawing the blend while it faded (closed, hidden, a p5 mode).
        if (performance.now() - swap.drawnAt > STALE) swapNow(); else watch();
      }, STALE);
    })();
  }

  /** The clips, as File objects (picked here) or blob: URLs (a controller's). */
  function useFiles(list) {
    later(function () {
      release();
      live.kind = 'file';
      live.files = list;
      playFile(0);
      changed();
    }, function () { list.forEach(function (f) { if (f.own) URL.revokeObjectURL(f.url); }); });
  }
  /** @param {MediaStream} stream @param {'camera' | 'capture'} kind */
  function useStream(stream, kind) {
    // Granted after the picture closed (the reader left while the browser asked): nothing of it
    // stays live.
    if (!V.mode()) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
    later(function () { attach(stream, kind); }, function () {
      stream.getTracks().forEach(function (t) { t.stop(); });
    });
  }
  /** @param {MediaStream} stream @param {'camera' | 'capture'} kind */
  function attach(stream, kind) {
    release();
    live.kind = kind;
    live.stream = stream;
    var track = stream.getVideoTracks()[0];
    live.device = kind === 'camera' && track && track.getSettings ? track.getSettings().deviceId || '' : '';
    live.label = kind === 'camera' && track ? track.label : '';
    // The reader ended the share (the browser's own "Stop sharing"), or the camera went.
    if (track) track.addEventListener('ended', function () { if (live.stream === stream) stop(); });
    var el = element();
    el.removeAttribute('src');
    el.loop = false;
    el.srcObject = stream;
    play();
    changed();
  }
  function denied() {
    say(Sonic.t('viz.video.denied'));
    sync();
  }

  /** The file picker (on the click or key that asked). */
  function pick() {
    var input = /** @type {HTMLInputElement | null} */ (document.querySelector('[data-viz-video-files]'));
    if (!input) return Promise.resolve(); // untested: the settings sheet is on every page
    input.value = '';
    input.click();
    return Promise.resolve();
  }
  /** @param {string} device its id here, or '' for the default @param {string=} label its name */
  function camera(device, label) {
    var md = navigator.mediaDevices;
    var want = device ? { deviceId: { exact: device } } : true;
    if (!md || !md.getUserMedia) return Promise.reject(new Error('no camera')); // untested: every browser the tests run has mediaDevices
    return md.getUserMedia({ video: want, audio: false }).catch(function (e) {
      // A camera's id is the asking document's own where the permission is not kept (a projector's
      // output asks with its controller's): the camera of that name, or the default one.
      if (!label || e.name !== 'OverconstrainedError') throw e;
      return md.getUserMedia({ video: true, audio: false }).then(function (s) {
        return md.enumerateDevices().catch(function (err) {
          // No list to find the name in: the camera just opened is not kept running.
          s.getTracks().forEach(function (t) { t.stop(); });
          throw err;
        }).then(function (list) {
          var named = list.filter(function (d) { return d.kind === 'videoinput' && d.label === label; })[0];
          var got = s.getVideoTracks()[0];
          if (!named || got.label === label) return s;
          // untested-begin: one fake camera in the tests' browser, so the default is the named one
          s.getTracks().forEach(function (t) { t.stop(); });
          return md.getUserMedia({ video: { deviceId: { exact: named.deviceId } }, audio: false });
          // untested-end
        });
      });
    }).then(function (s) {
      useStream(s, 'camera');
      refreshCameras();
    });
  }
  function capture() {
    var md = /** @type {any} */ (navigator.mediaDevices);
    live.waiting = false;
    if (!md || !md.getDisplayMedia) return Promise.reject(new Error('no capture'));
    return md.getDisplayMedia({ video: true, audio: false }).then(function (/** @type {MediaStream} */ s) {
      useStream(s, 'capture');
    });
  }
  /** @param {'file' | 'camera' | 'capture'} kind @param {string=} device */
  function start(kind, device) {
    var asked = kind === 'file' ? pick() : kind === 'camera' ? camera(device || '') : capture();
    return asked.catch(function (e) { denied(); throw e; });
  }
  function stop() {
    swapDrop();
    release();
    live.kind = '';
    live.device = '';
    live.label = '';
    changed();
  }
  function next() {
    // Once per fade: a press while the clip fades out changes nothing more.
    if (live.kind === 'file' && live.files.length > 1 && !swap.fn) {
      later(function () { playFile(live.index + 1); sync(); });
    }
    sync();
  }

  /**
   * The frame's video for the blend pass, or null (nothing chosen, or no frame yet). held: also
   * while a source loads, at amount 0 (the blend pass keeps its target and its last frame, rather
   * than handing the picture back to the screen between two clips).
   * @param {boolean=} held
   */
  function layer(held) {
    if (!live.kind || !video) return null;
    var loading = video.readyState < 2;
    if (loading && !held) return null;
    var b = BLENDS[cfg.blend];
    // A source waiting to come in fades this one out first.
    // A new source holds at 0 until its first frame; a playing one keeps its amount through a
    // moment without a frame (the blend pass keeps its last frame meanwhile).
    return { el: video, op: b.op, amount: swap.fn || (loading && !live.shown) ? 0 : cfg.amount, music: cfg.music, slew: CONF.slew,
      calm: CONF.calm, floor: CONF.floor, key: b.key || [0.3, 0.65], drawn: drawn };
  }

  // ---- The cameras (a choice once the browser names them; reading the list asks nothing). ------

  /** @type {{id: string, label: string}[]} */
  var cameras = [];
  function refreshCameras() {
    var md = navigator.mediaDevices;
    if (!md || !md.enumerateDevices) return Promise.resolve(); // untested: every browser the tests run lists devices
    return md.enumerateDevices().then(function (list) {
      cameras = list.filter(function (d) { return d.kind === 'videoinput' && d.label; })
        .map(function (d) { return { id: d.deviceId, label: d.label }; });
      renderCameras();
    });
  }
  function renderCameras() {
    var box = /** @type {HTMLElement | null} */ (document.querySelector('[data-viz-cameras-box]'));
    var group = document.querySelector('[data-viz-cameras]');
    var chip = /** @type {HTMLTemplateElement | null} */ (document.querySelector('template[data-viz-camera-chip]'));
    if (!box || !group || !chip) return; // untested: the settings sheet is on every page
    box.hidden = cameras.length < 2;
    group.textContent = '';
    cameras.forEach(function (d) {
      var b = /** @type {HTMLElement} */ (/** @type {DocumentFragment} */ (chip.content.cloneNode(true)).firstElementChild);
      b.setAttribute('data-viz-camera', d.id);
      b.textContent = d.label;
      group.appendChild(b);
    });
    sync();
  }

  // ---- The controls reflect the state. ----------------------------------------------------------

  function say(text) { if (V.say) V.say(text, false); }
  // The names are composed from data/visualizer.json (scripts/i18n.py derives viz.video.blend.<id>).
  function blendName(id) { var key = 'viz.video.blend.' + id; return Sonic.t(key); }
  function status() {
    if (live.waiting) return [live.kind === 'camera' ? 'viz.video.status_waiting_camera' : 'viz.video.status_waiting', {}];
    if (live.kind && CONF.engines.indexOf(V.engine() || 'gl') < 0) return ['viz.video.status_p5', {}];
    if (live.kind === 'file') {
      var f = live.files[live.index];
      return ['viz.video.status_file', { name: f ? f.name : '', index: String(live.index + 1), total: String(live.files.length) }];
    }
    if (live.kind === 'camera') return ['viz.video.status_camera', {}];
    if (live.kind === 'capture') return ['viz.video.status_capture', {}];
    return ['viz.video.status_none', {}];
  }
  function sync() {
    document.querySelectorAll('[data-viz-video-input]').forEach(function (b) {
      b.setAttribute('aria-checked', String(b.getAttribute('data-viz-video-input') === live.kind));
    });
    document.querySelectorAll('[data-viz-video-blend]').forEach(function (b) {
      b.setAttribute('aria-checked', String(b.getAttribute('data-viz-video-blend') === cfg.blend));
    });
    document.querySelectorAll('[data-viz-camera]').forEach(function (b) {
      b.setAttribute('aria-checked', String(live.kind === 'camera' && b.getAttribute('data-viz-camera') === live.device));
    });
    // The radio pattern: one tab stop per group (visualizer.js keeps it for the groups it knows;
    // these change here too).
    ['[data-viz-video-input]', '[data-viz-video-blend]', '[data-viz-camera]'].forEach(function (sel) {
      var radios = Array.prototype.slice.call(document.querySelectorAll(sel));
      var on = radios.filter(function (r) { return r.getAttribute('aria-checked') === 'true'; })[0] || radios[0];
      radios.forEach(function (r) { r.setAttribute('tabindex', r === on ? '0' : '-1'); });
    });
    Object.keys(CONF.params).forEach(function (k) {
      var input = /** @type {HTMLInputElement | null} */ (document.querySelector('[data-viz-video-param="' + k + '"]'));
      if (input && document.activeElement !== input) input.value = String(cfg[k]);
      var out = document.querySelector('[data-viz-video-value="' + k + '"]');
      if (out) out.textContent = String(+cfg[k].toFixed(2));
    });
    var sw = /** @type {HTMLInputElement | null} */ (document.querySelector('[data-viz-player-overlay-switch]'));
    if (sw) sw.checked = cfg.overlay && !linked;
    var st = document.querySelector('[data-viz-video-status]');
    if (st) {
      var s = status();
      var key = /** @type {string} */ (s[0]);
      st.setAttribute('data-i18n', key);
      st.setAttribute('data-i18n-vars', JSON.stringify(s[1]));
      st.textContent = Sonic.t(key, /** @type {Record<string, string>} */ (s[1]));
    }
    // A projector's output waiting for a gesture shows what it waits to start.
    var resume = /** @type {HTMLElement | null} */ (document.querySelector('[data-viz-video-resume]'));
    if (resume) {
      resume.hidden = !live.waiting;
      var rk = live.kind === 'camera' ? 'viz.video.resume_camera' : 'viz.video.resume_capture';
      resume.setAttribute('data-i18n', rk);
      resume.textContent = Sonic.t(rk);
    }
    html.setAttribute('data-viz-video-input-state', live.kind || 'none');
  }

  /** @type {(() => void)[]} */
  var listeners = [];
  function changed() {
    sync();
    overlaySync();
    listeners.forEach(function (fn) { fn(); });
  }

  function setBlend(id) {
    if (!BLENDS[id]) return;
    cfg.blend = id;
    save();
    changed();
  }
  function setParam(k, v) {
    cfg[k] = clampParam(k, v);
    save();
    changed();
  }

  // ---- The overlay over the YouTube player (opt-in). -------------------------------------------

  // A picture opened from a link (?viz) shows no overlay until the reader switches it on here.
  var linked = here.has('viz');
  var overlayRaf = 0;
  // The overlay fades in and out over FADE ms (its CSS transition, templates/partials/
  // visualizer.html): shown or hidden at once it changed the player's light in one frame.
  var FADE = 400;
  var fadeTimer = 0;
  function overlayWanted() {
    var panel = document.getElementById('player-panel');
    return !OUTPUT && cfg.overlay && !linked && !!V.mode() && !html.hasAttribute('data-viz-bare')
      && !!panel && !panel.hidden;
  }
  function overlaySync() {
    var box = document.getElementById('viz-player-overlay');
    if (!box) return; // untested: the overlay's layer is on every page
    var on = overlayWanted();
    if (on) html.setAttribute('data-viz-player-overlay-state', 'on'); else html.removeAttribute('data-viz-player-overlay-state');
    clearTimeout(fadeTimer);
    if (on) {
      if (box.hidden) {
        box.style.opacity = '0';
        box.hidden = false;
        void box.offsetWidth; // the transition starts from 0
      }
      box.style.opacity = String(CONF.overlay.opacity);
      if (!overlayRaf) overlayRaf = requestAnimationFrame(overlayFrame);
    } else if (!box.hidden) {
      box.style.opacity = '0';
      fadeTimer = window.setTimeout(function () {
        if (overlayWanted()) return; // untested: switched on again within the fade
        box.hidden = true;
        cancelAnimationFrame(overlayRaf);
        overlayRaf = 0;
      }, FADE);
    }
  }
  /** The part of the picture under the player's video, copied over it every frame. */
  function overlayFrame() {
    overlayRaf = requestAnimationFrame(overlayFrame);
    var box = /** @type {HTMLElement} */ (document.getElementById('viz-player-overlay'));
    var panel = /** @type {HTMLElement} */ (document.getElementById('player-panel'));
    var stage = document.querySelector('#visualizer-full [data-visualizer-stage]');
    var src = /** @type {HTMLCanvasElement | null} */ (stage && stage.querySelector('canvas'));
    // No longer wanted: it fades out, still drawn meanwhile.
    if (!overlayWanted() && html.hasAttribute('data-viz-player-overlay-state')) overlaySync();
    var r = (panel.firstElementChild || panel).getBoundingClientRect();
    box.style.transform = 'translate(' + r.left + 'px,' + r.top + 'px)';
    box.style.width = r.width + 'px';
    box.style.height = r.height + 'px';
    var c = /** @type {HTMLCanvasElement} */ (box.firstElementChild);
    var w = Math.max(1, Math.min(1280, Math.round(r.width))), h = Math.max(1, Math.round(r.height * w / Math.max(1, r.width)));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    if (!src || !src.width) return;
    var s = /** @type {HTMLElement} */ (stage).getBoundingClientRect();
    var kx = src.width / Math.max(1, s.width), ky = src.height / Math.max(1, s.height);
    var g = c.getContext('2d');
    g.drawImage(src, (r.left - s.left) * kx, (r.top - s.top) * ky, r.width * kx, r.height * ky, 0, 0, w, h);
  }
  /** The reader switches the overlay (the switch or the key). */
  function setOverlay(on) {
    linked = false;
    cfg.overlay = on;
    save();
    changed();
    say(on ? Sonic.t('viz.video.overlay_on') : Sonic.t('viz.video.overlay_off'));
  }
  // The picture opened or closed, the player's video shown or hidden: the overlay follows. A
  // picture closed leaves no overlay, and the next one opened by the reader may show it again.
  // A camera or a shared screen runs only while the picture is open: closed, or the page left,
  // their tracks stop (the browser's recording light goes out).
  V.onState(function () {
    if (!V.mode()) linked = false;
    if (!V.mode() && live.stream) stop();
    sync();
    overlaySync();
  });
  window.addEventListener('pagehide', function () { if (live.stream || swap.cancel) stop(); });
  new MutationObserver(overlaySync).observe(html, { attributes: true,
    attributeFilter: ['data-player-panel-state', 'data-viz-bare'] });

  // ---- The controls and the keys. ------------------------------------------------------------

  document.addEventListener('click', function (e) {
    var t = /** @type {HTMLElement} */ (e.target);
    var b = t.closest && /** @type {HTMLElement | null} */ (t.closest('[data-viz-video-input], [data-viz-video-blend], [data-viz-camera], [data-viz-video-resume]'));
    if (!b) return;
    if (b.hasAttribute('data-viz-video-resume')) { gesture(); return; }
    if (b.hasAttribute('data-viz-video-blend')) { setBlend(b.getAttribute('data-viz-video-blend')); return; }
    if (b.hasAttribute('data-viz-camera')) {
      var id = b.getAttribute('data-viz-camera') || '';
      // The camera already playing stays as it is (asked again, it would fade out and back in).
      if (live.kind === 'camera' && live.device === id) return;
      start('camera', id).catch(function () {});
      return;
    }
    var kind = b.getAttribute('data-viz-video-input');
    if (!kind) stop();
    else start(/** @type {'file' | 'camera' | 'capture'} */ (kind)).catch(function () {});
  });
  document.addEventListener('change', function (e) {
    var t = /** @type {HTMLInputElement} */ (e.target);
    if (t.hasAttribute('data-viz-video-files')) {
      var files = Array.prototype.slice.call(t.files || []);
      if (files.length) useFiles(files.map(function (f) { return { name: f.name, url: URL.createObjectURL(f), own: true }; }));
    } else if (t.hasAttribute('data-viz-video-param')) setParam(t.getAttribute('data-viz-video-param'), Number(t.value));
    else if (t.hasAttribute('data-viz-player-overlay-switch')) setOverlay(t.checked);
  });
  document.addEventListener('input', function (e) {
    var t = /** @type {HTMLInputElement} */ (e.target);
    if (t.hasAttribute('data-viz-video-param')) setParam(t.getAttribute('data-viz-video-param'), Number(t.value));
  });
  // The keys of data/visualizer.json "video".keys, while the picture is open (never in a field,
  // never with a modifier: Shift+N is the player's next track; the HUD's keys are its own).
  document.addEventListener('keydown', function (e) {
    if (OUTPUT || !V.mode() || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    var t = /** @type {HTMLElement} */ (e.target);
    if (t && t.closest && t.closest('input:not([type=checkbox]), textarea, select, [contenteditable="true"]')) return;
    var k = CONF.keys.filter(function (x) { return x.key === e.key.toLowerCase(); })[0];
    if (!k) return;
    e.preventDefault();
    // A held key acts once: at the key's repeat rate (about ten a second) the overlay, the blend
    // or the clip would change faster than a flash may (WCAG 2.3.1).
    if (e.repeat) return;
    if (k.action === 'overlay') setOverlay(!(cfg.overlay && !linked));
    else if (k.action === 'blend') {
      setBlend(BLEND_IDS[(BLEND_IDS.indexOf(cfg.blend) + 1) % BLEND_IDS.length]);
      say(Sonic.t('viz.video.blend_now', { name: blendName(cfg.blend) }));
    } else next();
  });
  Sonic.on('sonic:locale', sync);

  // ---- A projector's output follows its controller (static/js/viz-projector.js). --------------

  /** @returns {SonicVizVideoState} */
  function state() {
    return { kind: /** @type {SonicVizVideoState['kind']} */ (live.kind),
      files: live.files.map(function (f) { return f.url; }), device: live.device, label: live.label,
      blend: cfg.blend, amount: cfg.amount, music: cfg.music };
  }
  var followed = '';
  /** @param {SonicVizVideoState} v */
  function follow(v) {
    if (BLENDS[v.blend]) cfg.blend = v.blend;
    cfg.amount = clampParam('amount', v.amount);
    cfg.music = clampParam('music', v.music);
    // A source already on its way (fading the old one out) is not asked for again.
    var want = v.kind + ' ' + (v.kind === 'file' ? v.files.join() : v.kind === 'camera' ? v.label || v.device : '');
    if ((swap.fn || live.waiting) && want === followed) { sync(); return; }
    var same = v.kind === live.kind && (v.kind !== 'file' || v.files.join() === live.files.map(function (f) { return f.url; }).join())
      // A camera is the same by its name (its id is each document's own), else by its id.
      && (v.kind !== 'camera' || (v.label ? v.label === live.label : !v.device || v.device === live.device));
    if (!same || (v.kind === 'capture' && !live.stream && !live.waiting)) {
      followed = want;
      if (!v.kind) stop();
      else if (v.kind === 'file') useFiles(v.files.map(function (u, i) { return { name: String(i + 1), url: u, own: false }; }));
      // A camera or a screen is asked for only at a gesture in this window (gesture), never from
      // a message: the output shows what it waits to start.
      else {
        release();
        live.kind = v.kind;
        live.wants = { device: v.device, label: v.label };
        live.waiting = true;
        changed();
      }
    }
    sync();
  }
  /** A click or key in the output window: the camera or capture it follows is asked for now. */
  function gesture() {
    if (!live.waiting) return;
    live.waiting = false;
    sync();
    var asked = live.kind === 'camera' ? camera(live.wants.device, live.wants.label) : capture();
    asked.catch(function () { live.waiting = true; sync(); });
  }

  sync();
  window.SonicVizVideo = {
    layer: layer,
    kind: function () { return live.kind; },
    start: start,
    stop: stop,
    next: next,
    blend: function (id) { if (id) setBlend(id); return cfg.blend; },
    amount: function (v) { if (typeof v === 'number') setParam('amount', v); return cfg.amount; },
    music: function (v) { if (typeof v === 'number') setParam('music', v); return cfg.music; },
    overlay: function (on) { if (typeof on === 'boolean') setOverlay(on); return cfg.overlay && !linked; },
    overlaid: function () { return html.getAttribute('data-viz-player-overlay-state') === 'on'; },
    state: state,
    follow: follow,
    gesture: gesture,
    onChange: function (fn) { listeners.push(fn); },
  };
})();
