// The Connections card of a review (ADR 0008): the ledger the server rendered, enhanced. A page
// module (static/js/core.js) that mounts where a [data-constellation] card exists:
//
//   - filters by relation type and provenance, over the ledger and the map together (a filtered
//     row carries the `hidden` attribute, so "Play these" plays only what is shown);
//   - the map: this review's 1-hop island (the JSON the page prints; never the catalogue), drawn
//     by the chart layer (window.SonicChartKit.constellation, static/js/charts.js) with ECharts
//     loaded only when the map is first shown;
//   - selection: a mark, or "Show on map" beside a row (the keyboard path), selects a neighbour
//     and the inspector (a polite live region) says how it relates to this review. Selecting
//     never plays: play is only through the player's own attributes on the inspector's buttons;
//   - the frame: Maximise moves the map under <body> at the visualiser's layer, below the player
//     (its video stays uncovered); Escape or Restore puts it back and returns focus;
//   - the URL: c.v (map), c.e (types), c.p (provenance), c.s (selected), c.max, by replaceState
//     only; router.js own() ignores them, so an in-page link never reloads the page.
window.Sonic.module('constellation', function mount() {
  'use strict';
  var card = /** @type {HTMLElement | null} */ (document.querySelector('[data-constellation]'));
  if (!card) return null;
  var Sonic = window.Sonic;
  /** @param {string} sel @returns {HTMLElement} */
  var $ = function (sel) { return /** @type {HTMLElement} */ (card.querySelector(sel)); };
  /** @param {string} sel @returns {HTMLElement[]} */
  var $$ = function (sel) { return Array.prototype.slice.call(card.querySelectorAll(sel)); };
  var island = JSON.parse($('[data-constellation-island]').textContent || '{}');
  var rows = $$('[data-row]');
  var toggle = $('[data-constellation-toggle]');
  var pane = $('[data-constellation-pane]');
  var frame = $('[data-constellation-frame]');
  var holder = $('[data-constellation-map]');
  var inspector = $('[data-constellation-inspector]');
  var hint = $('[data-constellation-hint]');
  var maxButton = $('[data-constellation-max]');
  var empty = $('[data-constellation-empty]');
  var typeBoxes = /** @type {HTMLInputElement[]} */ ($$('[data-filter-type]'));
  var classBoxes = /** @type {HTMLInputElement[]} */ ($$('[data-filter-class]'));
  var TYPES = typeBoxes.map(function (b) { return b.dataset.filterType || ''; });
  var CLASSES = classBoxes.map(function (b) { return b.dataset.filterClass || ''; });
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var chart = /** @type {any} */ (null);
  var overlay = /** @type {HTMLElement | null} */ (null);
  var ro = /** @type {ResizeObserver | null} */ (null);
  var alive = true;
  // Keys derived from the graph's contract (scripts/i18n.py DYNAMIC: conn.group.*, conn.badge.*).
  var GROUP = 'conn.group.';
  var BADGE = 'conn.badge.';

  // --- State, from and to the URL. ------------------------------------------------------------
  /** A list key: absent means all; values this card does not know are ignored, and a value of
   *  only unknown ones counts as absent (the default), while an empty value means none. */
  function list(q, key, known) {
    if (!q.has(key)) return known.slice();
    var asked = (q.get(key) || '').split(',').filter(Boolean);
    var kept = asked.filter(function (k) { return known.indexOf(k) >= 0; });
    return asked.length && !kept.length ? known.slice() : kept;
  }
  function read() {
    var q = new URLSearchParams(location.search);
    var s = q.get('c.s') || '';
    var map = q.get('c.v') === 'map';
    return { map: map, e: list(q, 'c.e', TYPES), p: list(q, 'c.p', CLASSES),
      s: s !== island.focus && island.nodes[s] ? s : '', max: map && q.get('c.max') === '1' };
  }
  var state = read();
  function write() {
    var url = new URL(location.href);
    var q = url.searchParams;
    Array.from(q.keys()).forEach(function (k) { if (k === 'c' || k.indexOf('c.') === 0) q.delete(k); });
    if (state.map) q.set('c.v', 'map');
    if (state.e.length !== TYPES.length) q.set('c.e', state.e.join(','));
    if (state.p.length !== CLASSES.length) q.set('c.p', state.p.join(','));
    if (state.s) q.set('c.s', state.s);
    if (state.max) q.set('c.max', '1');
    history.replaceState(history.state, '', url.pathname + (q.toString() ? '?' + q.toString() : '') + url.hash);
  }

  // --- The model: which rows show. ------------------------------------------------------------
  /** @param {{type?: string, class?: string}} r */
  function shown(r) { return state.e.indexOf(r.type || '') >= 0 && state.p.indexOf(r.class || '') >= 0; }
  function visibleRows() {
    return island.rows.filter(function (r) { return shown(island.edges[r.edges[0]]); });
  }
  function apply() {
    var count = 0;
    rows.forEach(function (row) {
      var on = shown({ type: row.dataset.type, class: row.dataset.class });
      row.hidden = !on;
      if (on) count += 1;
    });
    $$('[data-group-box]').forEach(function (box) {
      box.hidden = !box.querySelector('[data-row]:not([hidden])');
    });
    empty.hidden = count > 0;
    typeBoxes.forEach(function (b) { b.checked = state.e.indexOf(b.dataset.filterType || '') >= 0; });
    classBoxes.forEach(function (b) { b.checked = state.p.indexOf(b.dataset.filterClass || '') >= 0; });
    if (state.s && !visibleRows().some(function (r) { return r.peer === state.s; })) state.s = '';
    card.dataset.rowsShown = String(count);
  }

  // --- The map. -------------------------------------------------------------------------------
  /** @param {{group: string, peer: string}} r */
  function what(r) {
    var n = island.nodes[r.peer];
    return Sonic.t(GROUP + r.group) + ': ' + n.artist + ' – ' + n.track;
  }
  function draw() {
    if (!chart) return;
    var drawn = visibleRows();
    chart.setOption(window.SonicChartKit.constellation({ island: island, rows: drawn, selected: state.s,
      p: window.SonicChartKit.theme(), reduced: reduced, roam: state.max, label: Sonic.t('conn.map'), what: what }), true);
    card.dataset.linksDrawn = String(drawn.length);
    card.dataset.mapState = 'drawn';
  }
  function ensure() {
    if (chart) return Promise.resolve();
    card.dataset.mapState = 'loading';
    return Sonic.script(document.body.getAttribute('data-echarts') || '').then(function () {
      if (!alive || chart) return;
      chart = window.echarts.init(holder, null, { renderer: 'canvas' });
      chart.on('click', function (/** @type {any} */ e) { if (e.data && e.data.peer) select(e.data.peer); });
      if (window.ResizeObserver) {
        ro = new ResizeObserver(function () { if (chart) chart.resize(); });
        ro.observe(holder);
      }
      draw();
    }).catch(function (/** @type {Error} */ error) {
      card.dataset.mapState = 'failed';
      console.error('constellation:', error.message);
    });
  }
  /** @param {boolean} open */
  function showMap(open) {
    state.map = open;
    pane.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.querySelector('[data-when-closed]').toggleAttribute('hidden', open);
    toggle.querySelector('[data-when-open]').toggleAttribute('hidden', !open);
    write();
    return open ? ensure() : Promise.resolve();
  }

  // --- Selection and the inspector. -----------------------------------------------------------
  var BUTTON = 'inline-flex items-center rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-900 hover:bg-gray-100 hover:text-primary-700 focus:outline-none focus:ring-4 focus:ring-gray-100 dark:border-gray-600 dark:bg-gray-800 dark:text-white dark:hover:bg-gray-700 dark:focus:ring-gray-700';
  /** @param {string} tag @param {string} cls @param {string} text */
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }
  /** The selected neighbour's relations to this review, from the island and the ledger's text. */
  function inspect() {
    Array.prototype.slice.call(inspector.children).forEach(function (c) { if (c !== hint) c.remove(); });
    hint.hidden = !!state.s;
    if (!state.s) return;
    var node = island.nodes[state.s];
    var label = node.artist + ' – ' + node.track;
    var box = el('div', 'space-y-3 rounded-lg border border-gray-200 p-4 dark:border-gray-700', '');
    box.setAttribute('data-inspected', state.s);
    box.appendChild(el('h3', 'text-base font-semibold text-gray-900 dark:text-white', label));
    var link = /** @type {HTMLAnchorElement | null} */ (null);
    visibleRows().filter(function (r) { return r.peer === state.s; }).forEach(function (r) {
      var row = /** @type {HTMLElement} */ (card.querySelector('[data-row][data-group="' + r.group + '"][data-peer="' + r.peer + '"]'));
      link = link || /** @type {HTMLAnchorElement | null} */ (row.querySelector('a[href]:not([aria-hidden])'));
      var e = island.edges[r.edges[0]];
      var part = el('div', 'space-y-1', '');
      var badges = el('p', 'flex flex-wrap gap-1.5', '');
      badges.appendChild(el('span', 'rounded bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-800 dark:bg-gray-700 dark:text-gray-300', Sonic.t(GROUP + r.group)));
      badges.appendChild(el('span', 'rounded bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-800 dark:bg-gray-700 dark:text-gray-300', Sonic.t(BADGE + e.class)));
      part.appendChild(badges);
      r.edges.forEach(function (id) {
        var said = row.querySelector('[data-reason="' + id + '"]');
        if (said) part.appendChild(el('p', 'text-sm text-gray-600 dark:text-gray-300', (said.textContent || '').trim()));
      });
      if (e.type === 'related') {
        var terms = (e.shared || []).map(function (/** @type {string} */ x) {
          return Sonic.term(x.split(':')[0], x.slice(x.indexOf(':') + 1));
        }).join(', ');
        part.appendChild(el('p', 'text-sm text-gray-600 dark:text-gray-300', Sonic.t('chart.alike', { pct: Math.round(e.score * 100) }) + ' · ' + terms));
      }
      box.appendChild(part);
    });
    var actions = el('div', 'flex flex-wrap gap-2', '');
    if (node.playable) {
      var play = el('button', BUTTON, Sonic.t('action.play'));
      play.setAttribute('type', 'button');
      play.setAttribute('data-play', node.source);
      var queue = el('button', BUTTON, Sonic.t('action.queue'));
      queue.setAttribute('type', 'button');
      queue.setAttribute('data-queue', node.source);
      queue.setAttribute('aria-pressed', 'false');
      actions.appendChild(play);
      actions.appendChild(queue);
    }
    if (link) {
      var open = /** @type {HTMLAnchorElement} */ (el('a', BUTTON, Sonic.t('conn.open')));
      open.href = link.href;
      actions.appendChild(open);
    }
    box.appendChild(actions);
    inspector.appendChild(box);
  }
  /** @param {string} peer */
  function select(peer) {
    state.s = peer;
    write();
    inspect();
    draw();
  }

  // --- The frame: maximise and restore. -------------------------------------------------------
  function label(open) {
    maxButton.setAttribute('aria-pressed', String(open));
    maxButton.querySelector('[data-when-closed]').toggleAttribute('hidden', open);
    maxButton.querySelector('[data-when-open]').toggleAttribute('hidden', !open);
  }
  function maximise() {
    if (overlay) return;
    overlay = el('div', 'fixed inset-0 z-[35] overflow-auto bg-white p-4 pb-28 sm:p-6 sm:pb-28 dark:bg-gray-900', '');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', Sonic.t('conn.map'));
    overlay.setAttribute('data-constellation-overlay', '');
    overlay.appendChild(frame);
    document.body.appendChild(overlay);
    holder.style.height = 'calc(100vh - 12rem)';
    var main = document.getElementById('main-content');
    if (main) main.inert = true;
    state.max = true;
    label(true);
    write();
    draw();
    maxButton.focus();
  }
  /** @param {boolean} focus @param {boolean} [leaving] the router is leaving: the URL is the next page's */
  function restore(focus, leaving) {
    if (!overlay) return;
    pane.appendChild(frame);
    overlay.remove();
    overlay = null;
    holder.style.height = '';
    var main = document.getElementById('main-content');
    if (main) main.inert = false;
    state.max = false;
    label(false);
    if (leaving) return;
    write();
    draw();
    if (focus) maxButton.focus();
  }
  function onKey(/** @type {KeyboardEvent} */ e) {
    // Another layer's Escape first: the player's queue and the track menu close themselves.
    if (e.key !== 'Escape' || !overlay || e.defaultPrevented
      || document.querySelector('#player-queue:not([hidden]), #track-menu:not([hidden])')) return;
    e.preventDefault();
    restore(true);
  }

  // --- Wiring. --------------------------------------------------------------------------------
  toggle.hidden = false;
  $('[data-constellation-filters]').hidden = false;
  $$('[data-constellation-show]').forEach(function (b) {
    b.hidden = false;
    b.addEventListener('click', function () {
      var peer = b.dataset.constellationShow || '';
      showMap(true).then(function () {
        select(peer);
        pane.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
      });
    });
  });
  toggle.addEventListener('click', function () { showMap(!state.map); });
  maxButton.addEventListener('click', function () { if (overlay) restore(true); else maximise(); });
  typeBoxes.concat(classBoxes).forEach(function (b) {
    b.addEventListener('change', function () {
      state.e = typeBoxes.filter(function (x) { return x.checked; }).map(function (x) { return x.dataset.filterType || ''; });
      state.p = classBoxes.filter(function (x) { return x.checked; }).map(function (x) { return x.dataset.filterClass || ''; });
      apply();
      write();
      inspect();
      draw();
    });
  });
  document.addEventListener('keydown', onKey);
  var stopTheme = Sonic.on('dark-mode', draw);
  var stopLocale = Sonic.on('sonic:locale', function () { draw(); inspect(); });

  apply();
  inspect();
  card.dataset.constellationState = 'ready';
  if (state.map) {
    showMap(true).then(function () { if (state.max) maximise(); });
  }

  return function unmount() {
    alive = false;
    restore(false, true);
    document.removeEventListener('keydown', onKey);
    stopTheme();
    stopLocale();
    if (ro) ro.disconnect();
    if (chart) chart.dispose();
    chart = null;
  };
});
