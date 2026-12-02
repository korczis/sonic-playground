// The operator's HUD: the visualiser's hidden controls (the owner, 2026-11-29: "hidden navigace /
// parametrizace kazdeho screen ... not visible in ui by default"). static/js/visualizer.js loads
// this file the first time the HUD is shown (the key table's "hud", H; ?viz.hud=1; the remembered
// choice) and hides it again; until then #visualizer-hud is `hidden`, out of the tab order and
// the accessibility tree.
//
// Everything here is rendered from data, nothing is listed by hand:
//   mode       the mode shown, its engine, family (group and family file) and fallback
//              (data/visualizer.json "modes");
//   params     every live parameter of the mode with its value and range, a slider each; the
//              selected one is the one the keys nudge (SonicVisualizer.selected);
//   analysis   the source, tempo and its confidence, beat phase, bar, key, section, level, the
//              kick, snare and hat envelopes (SonicAudio.snapshot), the frame rate, render scale
//              and, in a projector's output window, its session;
//   set        the sets of data/visualizer-sets.json, start/stop and the next cue, the cue playing;
//   overlays   the audience's panels (data/visualizer.json "overlays") on and off;
//   keys       the key table (SonicVisualizer.registry().keys) with each action's description.
// The readouts change many times a second: they are no live region (the key's action is said once
// by visualizer.js). In a projector's output window the parameters follow the controller, so they
// are shown, not edited, and the set is the controller's.
(function () {
  'use strict';
  /** An interface string whose key is composed from data (scripts/i18n.py derives the keys). */
  function composed(prefix, id) { var key = prefix + id; return window.Sonic.t(key); }
  var Sonic = window.Sonic;
  var V = window.SonicVisualizer;
  var SA = window.SonicAudio;
  var panel = document.getElementById('visualizer-hud');
  if (!V || !SA || !panel) return; // untested: visualizer.js loads this file only where both exist
  var html = document.documentElement;
  var R = V.registry();
  var CONF = R.conf;
  var OUTPUT = html.hasAttribute('data-viz-output');
  var $ = function (sel) { return /** @type {HTMLElement} */ (panel.querySelector(sel)); };
  var timer = 0;
  var drawn = '';
  var frames = { at: 0, n: 0, fps: 0 };

  /** A term and its value in a definition list (both rendered again when the language changes). */
  function pair(dl, term, value, name) {
    var dt = document.createElement('dt');
    dt.className = 'text-gray-400';
    dt.textContent = term;
    var dd = document.createElement('dd');
    dd.className = 'min-w-0 truncate text-gray-100';
    if (name) dd.setAttribute('data-viz-hud-value', name);
    dd.textContent = value;
    dl.appendChild(dt);
    dl.appendChild(dd);
  }
  function fixed(v, n) { return typeof v === 'number' && isFinite(v) ? v.toFixed(n) : '-'; }

  // ---- The mode. ---------------------------------------------------------------------------

  function renderMode() {
    var dl = $('[data-viz-hud-mode]');
    var id = V.mode() || '';
    var m = CONF.modes.filter(function (x) { return x.id === id; })[0];
    dl.textContent = '';
    if (!m) return; // untested: the HUD shows only while a picture is open
    pair(dl, Sonic.t('viz.hud_mode'), composed('viz.mode.', id), 'mode');
    pair(dl, Sonic.t('viz.hud_engine'), composed('viz.engine.', (V.engine() || m.engine)), 'engine');
    pair(dl, Sonic.t('viz.hud_family'), composed('viz.group.', m.group) + (m.pack ? ' / ' + m.pack : ''), 'family');
    var shown = V.shown();
    pair(dl, Sonic.t('viz.hud_fallback'), m.fallback ? composed('viz.mode.', m.fallback) + (shown !== id ? ' *' : '') : '-', 'fallback');
  }

  // ---- The parameters. -------------------------------------------------------------------------

  function renderParams() {
    var box = $('[data-viz-hud-params]');
    var id = V.mode() || '';
    var m = CONF.modes.filter(function (x) { return x.id === id; })[0];
    box.textContent = '';
    (m ? m.params : []).forEach(function (k) {
      var d = CONF.params[k];
      var row = document.createElement('div');
      row.setAttribute('data-viz-hud-param', k);
      row.className = 'rounded-lg px-2 py-1 data-[selected]:bg-white/10 data-[selected]:ring-1 data-[selected]:ring-primary-400';
      var head = document.createElement('div');
      head.className = 'flex items-baseline justify-between gap-2';
      var lab = document.createElement('label');
      lab.htmlFor = 'viz-hud-param-' + k;
      lab.setAttribute('data-i18n', 'viz.param.' + k);
      lab.textContent = composed('viz.param.', k);
      var out = document.createElement('output');
      out.id = 'viz-hud-param-' + k + '-value';
      out.className = 'font-mono tabular-nums text-gray-300';
      out.setAttribute('for', 'viz-hud-param-' + k);
      head.appendChild(lab);
      head.appendChild(out);
      var input = document.createElement('input');
      input.type = 'range';
      input.id = 'viz-hud-param-' + k;
      input.min = String(d.min);
      input.max = String(d.max);
      input.step = String(d.step);
      input.disabled = OUTPUT;
      input.setAttribute('aria-describedby', out.id);
      input.setAttribute('data-viz-hud-input', k);
      input.className = 'block h-8 w-full cursor-pointer accent-primary-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-400';
      row.appendChild(head);
      row.appendChild(input);
      box.appendChild(row);
    });
    syncParams();
  }
  function syncParams() {
    var p = V.params() || {};
    var sel = V.selected();
    panel.querySelectorAll('[data-viz-hud-param]').forEach(function (row) {
      var k = row.getAttribute('data-viz-hud-param');
      var d = CONF.params[k];
      row.toggleAttribute('data-selected', k === sel);
      var input = /** @type {HTMLInputElement} */ (row.querySelector('input'));
      if (document.activeElement !== input) input.value = String(p[k]);
      /** @type {HTMLElement} */ (row.querySelector('output')).textContent = fixed(p[k], 2) + ' [' + d.min + '-' + d.max + ']';
    });
  }

  // ---- The analysis. ---------------------------------------------------------------------------

  function keyName(a) {
    if (!a.keyStrength) return '-';
    var note = { note: composed('viz.note.', a.key) };
    return (a.minor ? Sonic.t('viz.key_minor', note) : Sonic.t('viz.key_major', note)) + ' ' + fixed(a.keyStrength, 2);
  }
  function renderReadouts() {
    var dl = $('[data-viz-hud-readouts]');
    var a = V.analysis();
    var stage = document.querySelector('[data-visualizer-stage]');
    var now = performance.now();
    var n = Number(stage && stage.getAttribute('data-visualizer-frame') || 0);
    // Frames counted over a second; a new picture (its count restarted) starts a new second.
    if (now - frames.at >= 1000 || n < frames.n) {
      if (frames.at && n >= frames.n) frames.fps = (n - frames.n) * 1000 / (now - frames.at);
      frames.at = now;
      frames.n = n;
    }
    var mem = V.memory();
    dl.textContent = '';
    pair(dl, Sonic.t('viz.hud_source'), composed('viz.hud_source_', a.source), 'source');
    pair(dl, Sonic.t('viz.hud_tempo'), a.bpm ? Sonic.t('viz.hud_bpm', { bpm: String(a.bpm), conf: fixed(a.tempoConf, 2) }) : '-', 'tempo');
    pair(dl, Sonic.t('viz.hud_phase'), fixed(a.phase, 2), 'phase');
    pair(dl, Sonic.t('viz.hud_bar'), String(Math.floor(a.bar * 4) + 1) + '/4', 'bar');
    pair(dl, Sonic.t('viz.hud_key'), keyName(a), 'key');
    pair(dl, Sonic.t('viz.hud_section'), String(a.section), 'section');
    pair(dl, Sonic.t('viz.hud_level'), fixed(a.level, 2), 'level');
    pair(dl, Sonic.t('viz.hud_onsets'), fixed(a.kick, 2) + ' ' + fixed(a.snare, 2) + ' ' + fixed(a.hat, 2), 'onsets');
    pair(dl, Sonic.t('viz.hud_fps'), Math.round(frames.fps) + ' / ' + fixed(mem ? mem.scale : 1, 2), 'fps');
    if (OUTPUT) pair(dl, Sonic.t('viz.hud_session'), new URL(location.href).searchParams.get('viz.session') || '-', 'session');
  }

  // ---- The set, the overlays, the keys. -------------------------------------------------------

  function syncSet() {
    var st = V.show.state();
    var sel = /** @type {HTMLSelectElement} */ ($('[data-viz-hud-set]'));
    if (document.activeElement !== sel) sel.value = st ? st.set : V.show.chosen();
    sel.disabled = OUTPUT;
    panel.querySelectorAll('[data-viz-hud-act="set_toggle"], [data-viz-hud-act="cue_next"]').forEach(function (b) {
      /** @type {HTMLButtonElement} */ (b).disabled = OUTPUT || (b.getAttribute('data-viz-hud-act') === 'cue_next' && !st);
    });
    var toggle = $('[data-viz-hud-act="set_toggle"]');
    toggle.setAttribute('aria-pressed', String(!!st));
    var cue = $('[data-viz-hud-cue]');
    var mode = V.mode() || '';
    cue.textContent = st ? Sonic.t('viz.hud_cue', { at: String(st.index + 1), total: String(st.cues), name: composed('viz.mode.', mode),
      bars: String(st.bars), length: st.length.bars ? String(st.length.bars) : st.length.until ? composed('viz.until.', st.length.until) : st.length.seconds + ' s' }) : '';
    var shown = V.overlays();
    panel.querySelectorAll('[data-viz-hud-overlay]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(shown.indexOf(b.getAttribute('data-viz-hud-overlay')) >= 0));
      /** @type {HTMLButtonElement} */ (b).disabled = OUTPUT;
    });
  }
  function renderKeys() {
    var dl = $('[data-viz-hud-keys]');
    dl.textContent = '';
    R.keys.forEach(function (k) {
      var caps = k.arg === 'position' ? V.keycap(k.keys[0]) + '-' + V.keycap(k.keys[k.keys.length - 1]) : k.keys.map(V.keycap).join(' / ');
      var over = k.action.indexOf('overlay.') === 0;
      var dt = document.createElement('dt');
      dt.className = 'font-mono text-primary-200';
      dt.textContent = caps;
      var dd = document.createElement('dd');
      dd.className = 'text-gray-200';
      dd.setAttribute('data-viz-hud-key', k.action);
      dd.textContent = over ? Sonic.t('viz.key.overlay', { name: composed('viz.overlay.', k.action.slice(8)) }) : composed('viz.key.', k.action);
      dl.appendChild(dt);
      dl.appendChild(dd);
    });
  }

  function render() {
    renderMode();
    renderParams();
    renderKeys();
    syncSet();
    renderReadouts();
    drawn = V.mode() || '';
  }
  function tick() {
    if (panel.hidden || !V.mode()) { clearInterval(timer); timer = 0; return; }
    renderReadouts();
  }

  panel.addEventListener('input', function (e) {
    var t = /** @type {HTMLInputElement} */ (e.target);
    var k = t.getAttribute('data-viz-hud-input');
    if (k) { V.selected(k); V.param(k, Number(t.value)); }
  });
  panel.addEventListener('focusin', function (e) {
    var k = /** @type {HTMLElement} */ (e.target).getAttribute('data-viz-hud-input');
    if (k) V.selected(k);
  });
  panel.addEventListener('change', function (e) {
    var t = /** @type {HTMLSelectElement} */ (e.target);
    if (t.hasAttribute('data-viz-hud-set')) V.show.choose(t.value);
  });
  panel.addEventListener('click', function (e) {
    var b = /** @type {HTMLElement} */ (e.target).closest('button');
    if (!b) return;
    var act = b.getAttribute('data-viz-hud-act');
    var over = b.getAttribute('data-viz-hud-overlay');
    if (act) V.act(act);
    else if (over) V.act('overlay', over);
    syncSet();
  });
  V.onState(function () {
    if (panel.hidden) return;
    if ((V.mode() || '') !== drawn) render();
    else { syncParams(); syncSet(); }
  });
  Sonic.on('sonic:locale', function () { if (!panel.hidden) render(); });

  window.SonicVizHud = {
    /** The HUD is shown: render it from the data and keep its readouts current. */
    show: function () {
      render();
      if (!timer) timer = window.setInterval(tick, 250);
    },
  };
})();
