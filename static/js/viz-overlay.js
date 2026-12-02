// The audience's overlays: sci-fi panels of the analysis drawn over the picture (the owner,
// 2026-11-29: "overlays alpha blended scifi like panels pro bpm, ruzne analyzy, tajne
// zapinatelne/vypinatelne pres klavesove zkratky"). Distinct from the operator's HUD: these are
// part of the picture, on the projector too, and none is shown until its secret key asks.
//
// One renderer for every panel of data/visualizer.json "overlays": each entry names its place
// ('at'), its drawing ('draw', a function of DRAW below) and what it reads ('shows'); the panels
// shown are SonicVisualizer.overlays() (the keys, ?viz.overlay=a,b, remembered, followed by a
// projector's output). static/js/visualizer.js loads this file the first time one is shown.
//
// The look is one: a dark translucent plate (it only ever darkens the picture under it), thin
// strokes in the key's hue (the palette every mode builds, static/js/viz-map.js), numerals in a
// monospace face, no large bright area. On a projector a hairline vanishes, so no stroke is under
// two CSS pixels. Everything that follows the music - the beat's ring and lamps, the key's dots,
// the spectrum's bars, the onsets' meters, the sections' ticks, the scope's line - is scaled by
// one governed amplitude, amp(): the flash governor's gain (WCAG 2.3.1, viz-map.js flashGain)
// times the motion reduced motion allows. While the governor holds the picture dark, the panels
// over it fall still and dim with it; only the plates, their titles and numerals stay.
(function () {
  'use strict';
  /** An interface string whose key is composed from data (scripts/i18n.py derives the keys). */
  function composed(prefix, id) { var key = prefix + id; return window.Sonic.t(key); }
  var Sonic = window.Sonic;
  var V = window.SonicVisualizer;
  var SA = window.SonicAudio;
  if (!V || !SA) return; // untested: visualizer.js loads this file only where both exist
  var A = SA.features;
  var html = document.documentElement;
  var LIST = V.registry().conf.overlays || [];
  /** @type {HTMLCanvasElement | null} */
  var canvas = null;
  /** @type {CanvasRenderingContext2D | null} */
  var g = null;
  var raf = 0;
  var last = 0;
  var look = { hue: 0.58, gain: 1, motion: 1, at: 0 };
  /** The governed amplitude every music-following mark is scaled by (0..1). */
  function amp() { return Math.max(0, Math.min(1, look.gain * look.motion)); }
  /** The page times of the last sections' starts, and the section counter last seen. */
  var sections = /** @type {number[]} */ ([]);
  var seen = -1;
  /** @type {string[]} */
  var drawn = [];

  function ensure() {
    if (canvas && document.contains(canvas)) return canvas;
    var shell = document.getElementById('visualizer-full');
    canvas = document.createElement('canvas');
    canvas.className = 'pointer-events-none absolute inset-0 block h-full w-full';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.setAttribute('data-viz-overlay-canvas', '');
    // Above every layer of the picture (a blend's too), under the cluster and the HUD.
    shell.insertBefore(canvas, shell.querySelector('[data-viz-live]'));
    g = canvas.getContext('2d');
    return canvas;
  }
  /** Draw the panels asked for, or stop and clear. */
  function sync() {
    var on = V.overlays();
    var open = !!V.mode();
    html.toggleAttribute('data-viz-overlay-state', on.length > 0 && open);
    if (on.length && open) {
      ensure().hidden = false;
      if (!raf) raf = requestAnimationFrame(loop);
      return;
    }
    cancelAnimationFrame(raf);
    raf = 0;
    drawn = [];
    if (canvas) canvas.hidden = true;
  }
  function loop(now) {
    raf = requestAnimationFrame(loop);
    if (!V.mode()) { sync(); return; }
    // About 30 frames a second: enough for the meters, half the cost of the picture's rate.
    if (now - last < 30) return;
    last = now;
    draw(now);
  }

  function colour(alpha, light) { return 'hsla(' + Math.round(look.hue * 360) + ', 85%, ' + (light || 66) + '%, ' + alpha + ')'; }
  function draw(now) {
    var c = /** @type {HTMLCanvasElement} */ (canvas);
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var W = Math.max(1, Math.round(c.clientWidth * dpr)), H = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    var ctx = /** @type {CanvasRenderingContext2D} */ (g);
    ctx.clearRect(0, 0, W, H);
    // The key's hue and the governor's gain, four times a second (V.map copies the signals).
    if (now - look.at > 250) {
      var m = V.map();
      look.at = now;
      if (m) { look.hue = m.hue >= 0 ? m.hue : look.hue; look.gain = m.flashGain; look.motion = m.motion; }
    }
    if (A.section !== seen) { if (seen >= 0) sections.push(now); seen = A.section; if (sections.length > 32) sections.shift(); }
    // The unit: a hundredth of the shorter side; strokes never under two CSS pixels.
    var u = Math.min(W, H) / 100;
    var line = Math.max(2 * dpr, u * 0.28);
    // The player's bar lies over the bottom of the picture unless it is bare or an output.
    var bar = document.getElementById('player');
    var bottom = bar && !bar.hidden && !html.hasAttribute('data-viz-output') && !html.hasAttribute('data-viz-bare')
      ? Math.max(0, (window.innerHeight - bar.getBoundingClientRect().top) * dpr) : 0;
    var shown = V.overlays();
    drawn = [];
    LIST.forEach(function (o) {
      if (shown.indexOf(o.id) < 0 || !DRAW[o.draw]) return;
      var wide = o.draw === 'bands' || o.draw === 'timeline';
      var pw = Math.max(170 * dpr, u * (wide ? 44 : 26)), ph = Math.max(100 * dpr, u * 16);
      var b = place(o.at, W, H - bottom, pw, ph, u * 3);
      plate(ctx, b, line, u, composed('viz.overlay.', o.id));
      DRAW[o.draw](ctx, { x: b.x + u * 1.6, y: b.y + u * 4.2, w: b.w - u * 3.2, h: b.h - u * 5.6 }, line, u);
      drawn.push(o.id);
    });
  }
  /** A panel's box at its place: top-left, top, top-right, left, right, bottom-left, bottom, bottom-right. */
  function place(at, W, H, w, h, m) {
    var x = /left/.test(at) ? m : /right/.test(at) ? W - w - m : (W - w) / 2;
    var y = /^top/.test(at) ? m : /^bottom/.test(at) ? H - h - m : (H - h) / 2;
    return { x: x, y: y, w: w, h: h };
  }
  /** The plate: dark glass, bracketed corners, the panel's name. */
  function plate(ctx, b, line, u, title) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.strokeStyle = colour(0.35);
    ctx.lineWidth = line * 0.75;
    ctx.strokeRect(b.x, b.y, b.w, b.h);
    var k = u * 2.2;
    ctx.strokeStyle = colour(0.85);
    ctx.lineWidth = line;
    ctx.beginPath();
    [[b.x, b.y, 1, 1], [b.x + b.w, b.y, -1, 1], [b.x, b.y + b.h, 1, -1], [b.x + b.w, b.y + b.h, -1, -1]].forEach(function (p) {
      ctx.moveTo(p[0] + p[2] * k, p[1]); ctx.lineTo(p[0], p[1]); ctx.lineTo(p[0], p[1] + p[3] * k);
    });
    ctx.stroke();
    text(ctx, title.toUpperCase(), b.x + u * 1.6, b.y + u * 2.6, u * 2, 0.8, 'left');
  }
  function text(ctx, s, x, y, size, alpha, align) {
    ctx.font = '600 ' + Math.round(size) + 'px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = /** @type {CanvasTextAlign} */ (align || 'left');
    ctx.textBaseline = 'middle';
    ctx.fillStyle = colour(alpha, 78);
    ctx.fillText(s, x, y);
  }
  function meter(ctx, x, y, w, h, v, line) {
    ctx.strokeStyle = colour(0.45);
    ctx.lineWidth = line * 0.75;
    ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = colour(0.55);
    ctx.fillRect(x, y, w * Math.max(0, Math.min(1, v)), h);
  }

  // The drawings, one per kind of panel (data/visualizer.json "overlays" 'draw').
  /** @type {Record<string, (ctx: CanvasRenderingContext2D, b: {x: number, y: number, w: number, h: number}, line: number, u: number) => void>} */
  var DRAW = {
    // The tempo: the beat's phase round a ring, the bar's four beats, the bpm and its confidence.
    ring: function (ctx, b, line, u) {
      var r = Math.min(b.h, b.w * 0.4) * 0.46, cx = b.x + r + line, cy = b.y + b.h / 2;
      ctx.lineWidth = line;
      ctx.strokeStyle = colour(0.3);
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = colour(0.3 + 0.6 * amp());
      ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + A.phase * Math.PI * 2); ctx.stroke();
      var beat = Math.floor(A.bar * 4);
      for (var i = 0; i < 4; i++) {
        var on = i === beat ? 0.25 + 0.6 * amp() : 0.25;
        ctx.fillStyle = colour(on, 70);
        ctx.fillRect(cx + r + u * 2 + i * u * 3, cy + r * 0.55, u * 2, u * 1.2);
      }
      var tx = cx + r + u * 2;
      text(ctx, A.bpm ? String(A.bpm) : '---', tx, cy - r * 0.25, u * 5, 0.95);
      text(ctx, Sonic.t('viz.unit_bpm'), tx, cy + r * 0.2, u * 1.8, 0.7);
      meter(ctx, tx + u * 9, cy + r * 0.12, b.w - (tx - b.x) - u * 9, u * 1, SA.snapshot().tempoConf || 0, line);
    },
    // The key on the circle of fifths: each pitch class where the circle puts it, as large as it
    // sounds; the key's own place ringed, its name in the middle.
    fifths: function (ctx, b, line, u) {
      var r = Math.min(b.w, b.h) * 0.42, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      ctx.lineWidth = line * 0.75;
      ctx.strokeStyle = colour(0.3);
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      for (var pc = 0; pc < 12; pc++) {
        var at = ((pc * 7) % 12) / 12 * Math.PI * 2 - Math.PI / 2;
        var x = cx + Math.cos(at) * r, y = cy + Math.sin(at) * r;
        var c = (A.chroma[pc] || 0) * amp();
        ctx.fillStyle = colour(0.35 + 0.5 * c, 70);
        ctx.beginPath(); ctx.arc(x, y, u * (0.5 + 1.4 * c), 0, Math.PI * 2); ctx.fill();
        if (pc === A.key && A.keyStrength) {
          ctx.lineWidth = line; ctx.strokeStyle = colour(0.9);
          ctx.beginPath(); ctx.arc(x, y, u * 2.4, 0, Math.PI * 2); ctx.stroke();
        }
      }
      var note = { note: composed('viz.note.', A.key) };
      var name = !A.keyStrength ? '-' : A.minor ? Sonic.t('viz.key_minor', note) : Sonic.t('viz.key_major', note);
      text(ctx, name, cx, cy, u * 2.2, 0.95, 'center');
    },
    // The spectrum: the 48 bands as thin bars, as tall and as bright as the governor allows.
    bands: function (ctx, b, line) {
      var n = A.bands.length, w = b.w / n, k = amp();
      ctx.fillStyle = colour(0.25 + 0.35 * k, 62);
      for (var i = 0; i < n; i++) {
        var h = Math.max(line, b.h * Math.min(1, A.bands[i]) * k);
        ctx.fillRect(b.x + i * w + w * 0.2, b.y + b.h - h, Math.max(line * 0.75, w * 0.6), h);
      }
    },
    // The onsets: the kick's, snare's and hat's envelopes as three meters.
    onsets: function (ctx, b, line, u) {
      ['kick', 'snare', 'hat'].forEach(function (k, i) {
        var y = b.y + i * b.h / 3 + b.h / 6;
        text(ctx, composed('viz.onset.', k), b.x, y, u * 1.8, 0.8);
        meter(ctx, b.x + u * 9, y - u * 0.8, b.w - u * 9, u * 1.6, Math.min(1, A[k] * amp()), line);
      });
    },
    // The sections: the last two minutes as a line, each section's start a tick, the bar's place.
    timeline: function (ctx, b, line, u) {
      var now = performance.now(), span = 120000, y = b.y + b.h * 0.55;
      ctx.strokeStyle = colour(0.5);
      ctx.lineWidth = line * 0.75;
      ctx.beginPath(); ctx.moveTo(b.x, y); ctx.lineTo(b.x + b.w, y); ctx.stroke();
      ctx.strokeStyle = colour(0.3 + 0.6 * amp());
      ctx.lineWidth = line;
      sections.forEach(function (t) {
        var x = b.x + b.w * (1 - (now - t) / span);
        if (x < b.x) return;
        ctx.beginPath(); ctx.moveTo(x, y - u * 2); ctx.lineTo(x, y + u * 2); ctx.stroke();
      });
      meter(ctx, b.x, b.y + b.h - u * 1.2, b.w, u * 1, A.bar, line);
      text(ctx, Sonic.t('viz.overlay_section', { at: String(A.section + 1) }), b.x + b.w, b.y + u * 0.6, u * 1.8, 0.85, 'right');
    },
    // The loudness: a meter of the loudness, its value in LUFS and the dynamics in dB.
    meter: function (ctx, b, line, u) {
      var s = SA.snapshot();
      meter(ctx, b.x, b.y + b.h * 0.15, b.w, u * 2, A.loudness, line);
      text(ctx, (isFinite(s.lufs) ? s.lufs.toFixed(1) : '-') + ' ' + Sonic.t('viz.unit_lufs'), b.x, b.y + b.h * 0.6, u * 2.6, 0.95);
      text(ctx, (isFinite(s.dynamicsDb) ? s.dynamicsDb.toFixed(1) : '-') + ' ' + Sonic.t('viz.unit_db'), b.x, b.y + b.h * 0.9, u * 1.8, 0.75);
    },
    // The scope: the waveform as one line, its swing and brightness governed.
    scope: function (ctx, b, line) {
      var n = A.wave.length, k = amp();
      ctx.strokeStyle = colour(0.3 + 0.55 * k);
      ctx.lineWidth = line;
      ctx.beginPath();
      for (var i = 0; i < n; i++) {
        var x = b.x + b.w * i / (n - 1), y = b.y + b.h / 2 - A.wave[i] * b.h * 0.45 * k;
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.stroke();
    },
  };

  V.onState(sync);
  window.SonicVizOverlay = {
    sync: sync,
    /** The panels drawn on the last frame (a test reads them). */
    drawn: function () { return drawn.slice(); },
    /** The governed amplitude the music-following marks are scaled by. */
    amp: amp,
  };
  sync();
})();
